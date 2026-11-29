//! Engine tests for the Doorlist template.
//!
//! Every transaction here runs the compiled WASM through the same engine
//! Ootle validators use (tari_template_test_tooling), so a passing test
//! means the engine accepted the transaction, not that a mock did.
//!
//! Fixture: one event, "Neon Rooftop", price 100 µTARI, capacity 2,
//! sale epochs 90..100, event epoch 100, refund deadline 100,
//! organiser 8000 bps / venue 2000 bps. The harness starts at epoch 100
//! unless a test moves it.
use tari_template_lib::types::constants::TARI_TOKEN;
use tari_template_lib::types::{Amount, ComponentAddress, NonFungibleAddress, NonFungibleId};
use tari_template_test_tooling::crypto::RistrettoSecretKey;
use tari_template_test_tooling::engine_types::virtual_substate::{VirtualSubstate, VirtualSubstateId};
use tari_template_test_tooling::support::assert_error::assert_reject_reason;
use tari_template_test_tooling::transaction::args;
use tari_template_test_tooling::TemplateTest;

const PRICE: u64 = 100;
const CAPACITY: u64 = 2;

struct Who {
    account: ComponentAddress,
    proof: NonFungibleAddress,
    key: RistrettoSecretKey,
}

struct Event {
    test: TemplateTest,
    event: ComponentAddress,
    creator: Who,
    venue: Who,
}

fn set_epoch(test: &mut TemplateTest, epoch: u64) {
    test.set_virtual_substate(
        VirtualSubstateId::CurrentEpoch,
        VirtualSubstate::CurrentEpoch(epoch),
    );
}

fn who(test: &mut TemplateTest) -> Who {
    let (account, proof, key) = test.create_funded_account();
    Who { account, proof, key }
}

fn event_fixture() -> Event {
    let mut test = TemplateTest::my_crate();
    set_epoch(&mut test, 100);
    let creator = who(&mut test);
    let venue = who(&mut test);
    let template = test.get_template_address("Doorlist");
    test.execute_expect_success(
        test.transaction()
            .call_function(
                template,
                "create_event",
                args![
                    "Neon Rooftop".to_string(),
                    Amount::from(PRICE),
                    CAPACITY,
                    90u64,
                    100u64,
                    100u64,
                    100u64,
                    creator.account,
                    venue.account,
                    8000u32,
                    2000u32
                ],
            )
            .build_and_seal(&creator.key),
        vec![creator.proof.clone()],
    );
    let event: ComponentAddress = test.expect_return::<ComponentAddress>(0);
    Event {
        test,
        event,
        creator,
        venue,
    }
}

/// Buys one ticket for `buyer`, paying `pay` µTARI. The ticket NFT and
/// any change are deposited back into the buyer's account.
fn buy(e: &mut Event, buyer: &Who, pay: u64) {
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(pay)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy", args![Workspace("pay")])
            .put_last_instruction_output_on_workspace("out")
            .call_method(buyer.account, "deposit", args![Workspace("out.0")])
            .call_method(buyer.account, "deposit", args![Workspace("out.1")])
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
}

fn balance(e: &Event, who: &Who) -> Amount {
    e.test
        .read_only_state_store()
        .get_vaults_for_account(who.account)
        .expect("account vaults")
        .get(&TARI_TOKEN)
        .expect("TARI vault")
        .balance()
}

fn ticket_id(number: u64) -> NonFungibleId {
    NonFungibleId::from_u64(number)
}

/// The ticket resource address for the fixture event.
fn ticket_resource(e: &mut Event, who: &Who) -> tari_template_lib::types::ResourceAddress {
    e.test.call_method(
        e.event,
        "ticket_resource",
        args![],
        vec![who.proof.clone()],
    )
}

/// Runs `check_in` for `buyer`'s ticket, creating a real proof from the
/// buyer's account vault first, exactly as a door scanner would.
fn check_in(e: &mut Event, buyer: &Who, number: u64) {
    let resource = ticket_resource(e, buyer);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .create_proof(buyer.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(e.event, "check_in", args![ticket_id(number), Workspace("proof")])
            })
            .drop_all_proofs_in_workspace()
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
}

#[test]
fn exact_payment_mints_ticket_and_returns_no_change() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    let before = balance(&e, &buyer);
    buy(&mut e, &buyer, PRICE);
    // Buyer paid exactly the price: balance down by exactly PRICE.
    assert_eq!(balance(&e, &buyer), before - Amount::from(PRICE));
    // Component state: 1 sold, revenue holds the price.
    let (sold, capacity, revenue): (u64, u64, Amount) = e
        .test
        .call_method(e.event, "stats", args![], vec![buyer.proof.clone()]);
    assert_eq!((sold, capacity, revenue), (1, CAPACITY, Amount::from(PRICE)));
    // The ticket is live: read-only liveness says valid.
    let valid: bool = e.test.call_method(
        e.event,
        "is_valid",
        args![ticket_id(1)],
        vec![buyer.proof.clone()],
    );
    assert!(valid, "fresh ticket must be valid");
}

#[test]
fn overpayment_returns_change() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    let before = balance(&e, &buyer);
    buy(&mut e, &buyer, PRICE + 50);
    // Only the price left the buyer's account; the 50 came back.
    assert_eq!(balance(&e, &buyer), before - Amount::from(PRICE));
}

#[test]
fn underpayment_panics() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(PRICE - 1)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy", args![Workspace("pay")])
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_reject_reason(reason, "Insufficient payment");
}

#[test]
fn sold_out_panics() {
    let mut e = event_fixture();
    let first = who(&mut e.test);
    let second = who(&mut e.test);
    let third = who(&mut e.test);
    buy(&mut e, &first, PRICE);
    buy(&mut e, &second, PRICE);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                third.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(PRICE)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy", args![Workspace("pay")])
            .build_and_seal(&third.key),
        vec![third.proof.clone()],
    );
    assert_reject_reason(reason, "sold out");
}

#[test]
fn bad_split_panics_on_create() {
    let mut test = TemplateTest::my_crate();
    set_epoch(&mut test, 100);
    let creator = who(&mut test);
    let venue = who(&mut test);
    let template = test.get_template_address("Doorlist");
    let reason = test.execute_expect_failure(
        test.transaction()
            .call_function(
                template,
                "create_event",
                args![
                    "Bad Split".to_string(),
                    Amount::from(PRICE),
                    CAPACITY,
                    90u64,
                    100u64,
                    100u64,
                    100u64,
                    creator.account,
                    venue.account,
                    8000u32,
                    1000u32
                ],
            )
            .build_and_seal(&creator.key),
        vec![creator.proof.clone()],
    );
    assert_reject_reason(reason, "10000 bps");
}

#[test]
fn check_in_marks_ticket_used_and_double_check_in_fails() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    buy(&mut e, &buyer, PRICE);

    check_in(&mut e, &buyer, 1);
    let valid: bool = e.test.call_method(
        e.event,
        "is_valid",
        args![ticket_id(1)],
        vec![buyer.proof.clone()],
    );
    assert!(!valid, "checked-in ticket must not be valid");

    // Second check-in of the same ticket must fail.
    let resource = ticket_resource(&mut e, &buyer);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .create_proof(buyer.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(e.event, "check_in", args![ticket_id(1), Workspace("proof")])
            })
            .drop_all_proofs_in_workspace()
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_reject_reason(reason, "already checked in");
}

#[test]
fn claim_ticket_proves_holder_and_live_ticket() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    buy(&mut e, &buyer, PRICE);
    let resource = ticket_resource(&mut e, &buyer);
    // Claim with a real proof from the buyer's vault: must succeed.
    e.test.execute_expect_success(
        e.test
            .transaction()
            .create_proof(buyer.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(
                    e.event,
                    "claim_ticket",
                    args![ticket_id(1), Workspace("proof")],
                )
            })
            .drop_all_proofs_in_workspace()
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    // A stranger holding a *different* ticket (ticket 2) cannot claim
    // ticket 1: their proof is for the ticket resource but does not
    // contain ticket 1.
    let stranger = who(&mut e.test);
    buy(&mut e, &stranger, PRICE);
    let resource = ticket_resource(&mut e, &stranger);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .create_proof(stranger.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(
                    e.event,
                    "claim_ticket",
                    args![ticket_id(1), Workspace("proof")],
                )
            })
            .drop_all_proofs_in_workspace()
            .build_and_seal(&stranger.key),
        vec![stranger.proof.clone()],
    );
    assert_reject_reason(reason, "does not contain this ticket");
}

#[test]
fn refund_burns_ticket_and_returns_face_value() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    let before = balance(&e, &buyer);
    // Buy and refund in one transaction: the ticket bucket goes straight
    // from buy into refund, the face value is paid back to the buyer.
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(PRICE)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy", args![Workspace("pay")])
            .put_last_instruction_output_on_workspace("out")
            .call_method(
                e.event,
                "refund",
                args![Workspace("out.0"), buyer.account],
            )
            .call_method(buyer.account, "deposit", args![Workspace("out.1")])
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    // Buyer is whole again, revenue is empty.
    assert_eq!(balance(&e, &buyer), before);
    let (_, _, revenue): (u64, u64, Amount) = e
        .test
        .call_method(e.event, "stats", args![], vec![buyer.proof.clone()]);
    assert_eq!(revenue, Amount::from(0u64));
}

#[test]
fn resale_over_face_value_is_rejected() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    // List the ticket for resale above face value: buy, then list in
    // one transaction using the ticket bucket straight from buy.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(PRICE)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy", args![Workspace("pay")])
            .put_last_instruction_output_on_workspace("out")
            .call_method(
                e.event,
                "list_resale",
                args![Workspace("out.0"), buyer.account, Amount::from(PRICE + 1)],
            )
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_reject_reason(reason, "above face value");
}

#[test]
fn resale_at_face_value_pays_seller_and_moves_ticket() {
    let mut e = event_fixture();
    let seller = who(&mut e.test);
    let buyer = who(&mut e.test);
    buy(&mut e, &seller, PRICE);
    // List at face value via a fresh buy of ticket 2 and resell that
    // one. The seller baseline is measured after both buys, so the
    // resale should return exactly the face value of ticket 2.
    buy(&mut e, &seller, PRICE);
    let seller_before = balance(&e, &seller);
    // Ticket 2 is in the seller's account now. Withdraw it and list it.
    let resource = ticket_resource(&mut e, &seller);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                seller.account,
                "withdraw_non_fungible",
                args![resource, ticket_id(2)],
            )
            .put_last_instruction_output_on_workspace("ticket")
            .call_method(
                e.event,
                "list_resale",
                args![Workspace("ticket"), seller.account, Amount::from(PRICE)],
            )
            .build_and_seal(&seller.key),
        vec![seller.proof.clone()],
    );
    // Buyer buys the resale at face value.
    let buyer_before = balance(&e, &buyer);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(PRICE)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(
                e.event,
                "buy_resale",
                args![ticket_id(2), Workspace("pay")],
            )
            .put_last_instruction_output_on_workspace("out")
            .call_method(buyer.account, "deposit", args![Workspace("out.0")])
            .call_method(buyer.account, "deposit", args![Workspace("out.1")])
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_eq!(balance(&e, &seller), seller_before + Amount::from(PRICE));
    assert_eq!(balance(&e, &buyer), buyer_before - Amount::from(PRICE));
    // The resold ticket is live for its new holder.
    let valid: bool = e.test.call_method(
        e.event,
        "is_valid",
        args![ticket_id(2)],
        vec![buyer.proof.clone()],
    );
    assert!(valid, "resold ticket must be valid");
}

/// Mints a collectible (attendance, or Soon when `soon`) for `buyer`'s
/// ticket and deposits it back into the buyer's account.
fn mint_collectible(e: &mut Event, buyer: &Who, number: u64, soon: bool) {
    let resource = ticket_resource(e, buyer);
    let method = if soon {
        "mint_soon_collectible"
    } else {
        "mint_collectible"
    };
    e.test.execute_expect_success(
        e.test
            .transaction()
            .create_proof(buyer.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(e.event, method, args![ticket_id(number), Workspace("proof")])
            })
            .put_last_instruction_output_on_workspace("nft")
            .call_method(buyer.account, "deposit", args![Workspace("nft")])
            .drop_all_proofs_in_workspace()
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
}

/// Runs `mint_collectible` expecting failure, for the pre-check-in case.
fn mint_collectible_fails(
    e: &mut Event,
    buyer: &Who,
    number: u64,
    soon: bool,
    expected: &str,
) {
    let resource = ticket_resource(e, buyer);
    let method = if soon {
        "mint_soon_collectible"
    } else {
        "mint_collectible"
    };
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .create_proof(buyer.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(e.event, method, args![ticket_id(number), Workspace("proof")])
            })
            .drop_all_proofs_in_workspace()
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_reject_reason(reason, expected);
}

#[test]
fn collectible_mints_only_after_real_check_in_and_only_once() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    buy(&mut e, &buyer, PRICE);
    // Before check-in: no collectible, attendance or Soon.
    mint_collectible_fails(&mut e, &buyer, 1, false, "not checked in");
    // Check in, then mint the attendance collectible.
    check_in(&mut e, &buyer, 1);
    mint_collectible(&mut e, &buyer, 1, false);
    // Second mint for the same ticket must fail.
    mint_collectible_fails(&mut e, &buyer, 1, false, "already minted");
}

#[test]
fn soon_collectible_is_once_per_ticket_holder() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    buy(&mut e, &buyer, PRICE);
    check_in(&mut e, &buyer, 1);
    mint_collectible(&mut e, &buyer, 1, true);
    mint_collectible_fails(&mut e, &buyer, 1, true, "already minted");
}

#[test]
fn withdraw_organiser_early_is_capped_at_organiser_share() {
    let mut e = event_fixture();
    let first = who(&mut e.test);
    let second = who(&mut e.test);
    buy(&mut e, &first, PRICE);
    buy(&mut e, &second, PRICE);
    // Deep scan 2026-11-29 (H5): early withdrawal opens only after
    // the refund deadline (epoch 100 here), so move past it first.
    set_epoch(&mut e.test, 101);
    // Revenue 200, organiser share 80% => cap 160.
    let org_before = balance(&e, &e.creator);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(50u64)],
            )
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
    assert_eq!(balance(&e, &e.creator), org_before + Amount::from(50u64));
    // A non-owner cannot withdraw early at all.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(10u64)],
            )
            .build_and_seal(&first.key),
        vec![first.proof.clone()],
    );
    assert_reject_reason(reason, "Access Denied");
    // Revenue is now 150, cap is 120: withdrawing 200 must fail.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(200u64)],
            )
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
    assert_reject_reason(reason, "exceeds organiser share");
}

fn create_split(e: &mut Event, creator: &Who, split_id: u64, payers: Vec<ComponentAddress>) {
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                e.event,
                "create_split_buy",
                args![split_id, Amount::from(50u64), 2u64, 200u64, payers],
            )
            .build_and_seal(&creator.key),
        vec![creator.proof.clone()],
    );
}

fn pay_share(e: &mut Event, payer: &Who, split_id: u64) {
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                payer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(50u64)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(
                e.event,
                "pay_split_share",
                args![split_id, Workspace("pay"), payer.account],
            )
            .put_last_instruction_output_on_workspace("change")
            .call_method(payer.account, "deposit", args![Workspace("change")])
            .build_and_seal(&payer.key),
        vec![payer.proof.clone()],
    );
}

#[test]
fn split_buy_mints_only_when_every_share_is_paid() {
    let mut e = event_fixture();
    let leader = who(&mut e.test);
    let friend = who(&mut e.test);
    create_split(
        &mut e,
        &leader,
        1,
        vec![leader.account, friend.account],
    );
    // One share paid: no ticket yet.
    pay_share(&mut e, &leader, 1);
    let (sold, _, _): (u64, u64, Amount) = e
        .test
        .call_method(e.event, "stats", args![], vec![leader.proof.clone()]);
    assert_eq!(sold, 0, "split must not mint before every share is paid");
    // Second share: ticket mints to the split leader.
    pay_share(&mut e, &friend, 1);
    let (sold, _, revenue): (u64, u64, Amount) = e
        .test
        .call_method(e.event, "stats", args![], vec![leader.proof.clone()]);
    assert_eq!((sold, revenue), (1, Amount::from(PRICE)));
    let valid: bool = e.test.call_method(
        e.event,
        "is_valid",
        args![ticket_id(1)],
        vec![leader.proof.clone()],
    );
    assert!(valid, "split ticket must be live for the leader");
}

#[test]
fn split_buy_refunds_all_shares_after_expiry() {
    let mut e = event_fixture();
    let leader = who(&mut e.test);
    let friend = who(&mut e.test);
    create_split(
        &mut e,
        &leader,
        7,
        vec![leader.account, friend.account],
    );
    pay_share(&mut e, &leader, 7);
    let before = balance(&e, &leader);
    // Move past the split expiry (200) and refund.
    set_epoch(&mut e.test, 201);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(e.event, "refund_split", args![7u64])
            .build_and_seal(&leader.key),
        vec![leader.proof.clone()],
    );
    assert_eq!(balance(&e, &leader), before + Amount::from(50u64));
    let (sold, _, _): (u64, u64, Amount) = e
        .test
        .call_method(e.event, "stats", args![], vec![leader.proof.clone()]);
    assert_eq!(sold, 0, "expired split must mint nothing");
}

#[test]
fn check_in_awards_xp_and_leaderboard_ranks_holders() {
    let mut e = event_fixture();
    let first = who(&mut e.test);
    let second = who(&mut e.test);
    buy(&mut e, &first, PRICE);
    buy(&mut e, &second, PRICE);
    check_in(&mut e, &first, 1);
    check_in(&mut e, &second, 2);
    let xp1: u64 = e.test.call_method(
        e.event,
        "xp_for",
        args![ticket_id(1)],
        vec![first.proof.clone()],
    );
    assert_eq!(xp1, 100, "one real check-in must award 100 XP");
    let streak1: u64 = e.test.call_method(
        e.event,
        "streak_for",
        args![ticket_id(1)],
        vec![first.proof.clone()],
    );
    assert_eq!(streak1, 1, "one real check-in must record a streak of 1");
    // The badge-proved streak read-back must succeed for a checked-in
    // ticket (it awards nothing, it only reads back the recorded streak).
    let resource = ticket_resource(&mut e, &first);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .create_proof(first.account, resource)
            .put_last_instruction_output_on_workspace("proof")
            .with_authorized_proof("proof", |b| {
                b.call_method(
                    e.event,
                    "record_checkin_streak",
                    args![ticket_id(1), Workspace("proof")],
                )
            })
            .drop_all_proofs_in_workspace()
            .build_and_seal(&first.key),
        vec![first.proof.clone()],
    );
    // Leaderboard: both holders on 100 XP, ticket order breaks ties.
    let board: Vec<(u64, u64)> = e.test.call_method(
        e.event,
        "leaderboard",
        args![],
        vec![first.proof.clone()],
    );
    assert_eq!(board, vec![(1u64, 100u64), (2u64, 100u64)]);
}

#[test]
fn event_board_reads_the_event_and_transfer_moves_the_ticket() {
    let mut e = event_fixture();
    let buyer = who(&mut e.test);
    let stranger = who(&mut e.test);
    buy(&mut e, &buyer, PRICE);
    // Board read: name, price, capacity, sold, event epoch, not
    // cancelled, not settled, revenue held, early withdrawn 0.
    let board: (String, Amount, u64, u64, u64, bool, bool, Amount, u64) = e
        .test
        .call_method(e.event, "event_board", args![], vec![buyer.proof.clone()]);
    assert_eq!(board.0, "Neon Rooftop");
    assert_eq!(board.1, Amount::from(PRICE));
    assert_eq!((board.2, board.3), (CAPACITY, 1));
    assert_eq!(board.4, 100u64);
    assert_eq!((board.5, board.6), (false, false));
    assert_eq!(board.7, Amount::from(PRICE));
    assert_eq!(board.8, 0u64);
    // Plain transfer: the ticket moves to the stranger's account.
    let resource = ticket_resource(&mut e, &buyer);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw_non_fungible",
                args![resource, ticket_id(1)],
            )
            .put_last_instruction_output_on_workspace("ticket")
            .call_method(
                e.event,
                "ticket_transfer",
                args![Workspace("ticket"), stranger.account],
            )
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    // The new holder can now check in with their own proof.
    check_in(&mut e, &stranger, 1);
}

#[test]
fn non_owner_cannot_settle_but_owner_settles_80_20() {
    let mut e = event_fixture();
    let first = who(&mut e.test);
    let second = who(&mut e.test);
    buy(&mut e, &first, PRICE);
    buy(&mut e, &second, PRICE);
    // Revenue is 200. Mallory (a buyer) must not be able to settle.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(e.event, "settle", args![])
            .build_and_seal(&first.key),
        vec![first.proof.clone()],
    );
    assert_reject_reason(reason, "Access Denied");
    // Owner settles: 160 to organiser, 40 to venue (dust to last).
    // settle is owner-only, so the transaction must be sealed by the
    // creator's key (the call_method helper seals with the harness key).
    let org_before = balance(&e, &e.creator);
    let venue_before = balance(&e, &e.venue);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(e.event, "settle", args![])
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
    let (org_share, venue_share): (Amount, Amount) = e.test.expect_return(0);
    assert_eq!(org_share, Amount::from(160u64));
    assert_eq!(venue_share, Amount::from(40u64));
    assert_eq!(balance(&e, &e.creator), org_before + Amount::from(160u64));
    assert_eq!(balance(&e, &e.venue), venue_before + Amount::from(40u64));
    // Revenue vault ends empty.
    let (_, _, revenue): (u64, u64, Amount) = e
        .test
        .call_method(e.event, "stats", args![], vec![e.creator.proof.clone()]);
    assert_eq!(revenue, Amount::from(0u64));
}

// Deep scan 2026-11-29: regression tests for H1, H2, H3.
#[test]
fn early_withdrawal_cap_is_lifetime_not_per_call() {
    let mut e = event_fixture();
    let first = who(&mut e.test);
    let second = who(&mut e.test);
    buy(&mut e, &first, PRICE);
    buy(&mut e, &second, PRICE);
    // Deep scan 2026-11-29 (H5): early withdrawal opens only after
    // the refund deadline (epoch 100 here), so move past it first.
    set_epoch(&mut e.test, 101);
    // Revenue 200, organiser share 80% => lifetime cap 160.
    let withdraw = |e: &mut Event, amount: u64| {
        e.test.execute_expect_success(
            e.test
                .transaction()
                .call_method(
                    e.event,
                    "withdraw_organiser_early",
                    args![Amount::from(amount)],
                )
                .build_and_seal(&e.creator.key),
            vec![e.creator.proof.clone()],
        );
    };
    withdraw(&mut e, 100);
    // Second withdrawal: only 60 of the lifetime 160 remains, even
    // though the live balance (100) times 80% would have allowed 80.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(61u64)],
            )
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
    assert_reject_reason(reason, "exceeds organiser share");
    withdraw(&mut e, 60);
    // Lifetime total is now exactly 160; nothing more may come out.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(1u64)],
            )
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
    assert_reject_reason(reason, "exceeds organiser share");
}

#[test]
fn create_event_rejects_wrapping_bps() {
    let mut test = TemplateTest::my_crate();
    set_epoch(&mut test, 100);
    let creator = who(&mut test);
    let venue = who(&mut test);
    let template = test.get_template_address("Doorlist");
    // u32::MAX + 10001 wraps to exactly 10000 in release builds.
    let reason = test.execute_expect_failure(
        test.transaction()
            .call_function(
                template,
                "create_event",
                args![
                    "Neon Rooftop".to_string(),
                    Amount::from(PRICE),
                    CAPACITY,
                    90u64,
                    100u64,
                    100u64,
                    100u64,
                    creator.account,
                    venue.account,
                    u32::MAX,
                    10001u32
                ],
            )
            .build_and_seal(&creator.key),
        vec![creator.proof.clone()],
    );
    assert_reject_reason(reason, "at most 10000 bps");
}

#[test]
fn create_split_buy_rejects_duplicate_payers() {
    let mut e = event_fixture();
    let leader = who(&mut e.test);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "create_split_buy",
                args![1u64, Amount::from(50u64), 2u64, 200u64, vec![leader.account, leader.account]],
            )
            .build_and_seal(&leader.key),
        vec![leader.proof.clone()],
    );
    assert_reject_reason(reason, "must not contain duplicates");
}

// Deep scan 2026-11-29: regression tests for H4, H5, M1, M2, M3.

/// Withdraws `number` from `seller`'s account and lists it for resale.
fn list_ticket(e: &mut Event, seller: &Who, number: u64, ask: u64) {
    let resource = ticket_resource(e, seller);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                seller.account,
                "withdraw_non_fungible",
                args![resource, ticket_id(number)],
            )
            .put_last_instruction_output_on_workspace("ticket")
            .call_method(
                e.event,
                "list_resale",
                args![Workspace("ticket"), seller.account, Amount::from(ask)],
            )
            .build_and_seal(&seller.key),
        vec![seller.proof.clone()],
    );
}

fn delist_ticket(e: &mut Event, caller: &Who, number: u64) {
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(e.event, "delist_resale", args![ticket_id(number)])
            .build_and_seal(&caller.key),
        vec![caller.proof.clone()],
    );
}

fn delist_ticket_fails(e: &mut Event, caller: &Who, number: u64, expected: &str) {
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(e.event, "delist_resale", args![ticket_id(number)])
            .build_and_seal(&caller.key),
        vec![caller.proof.clone()],
    );
    assert_reject_reason(reason, expected);
}

/// Refunds `number` held by `holder`, expecting success.
fn refund_ticket(e: &mut Event, holder: &Who, number: u64) {
    let resource = ticket_resource(e, holder);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                holder.account,
                "withdraw_non_fungible",
                args![resource, ticket_id(number)],
            )
            .put_last_instruction_output_on_workspace("ticket")
            .call_method(e.event, "refund", args![Workspace("ticket"), holder.account])
            .build_and_seal(&holder.key),
        vec![holder.proof.clone()],
    );
}

fn pay_share_fails(e: &mut Event, payer: &Who, split_id: u64, expected: &str) {
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                payer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(50u64)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(
                e.event,
                "pay_split_share",
                args![split_id, Workspace("pay"), payer.account],
            )
            .put_last_instruction_output_on_workspace("change")
            .call_method(payer.account, "deposit", args![Workspace("change")])
            .build_and_seal(&payer.key),
        vec![payer.proof.clone()],
    );
    assert_reject_reason(reason, expected);
}

fn settle_event(e: &mut Event) {
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(e.event, "settle", args![])
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
}

fn cancel_event(e: &mut Event) {
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(e.event, "cancel", args![])
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
}

#[test]
fn delist_resale_returns_ticket_to_seller() {
    let mut e = event_fixture();
    let seller = who(&mut e.test);
    buy(&mut e, &seller, PRICE);
    list_ticket(&mut e, &seller, 1, PRICE);
    delist_ticket(&mut e, &seller, 1);
    // The ticket is back in the seller's hands: it lists again.
    list_ticket(&mut e, &seller, 1, PRICE);
    delist_ticket(&mut e, &seller, 1);
    // Nothing is listed any more.
    delist_ticket_fails(&mut e, &seller, 1, "not listed");
}

#[test]
fn delist_resale_by_a_stranger_fails() {
    let mut e = event_fixture();
    let seller = who(&mut e.test);
    let stranger = who(&mut e.test);
    buy(&mut e, &seller, PRICE);
    list_ticket(&mut e, &seller, 1, PRICE);
    delist_ticket_fails(&mut e, &stranger, 1, "Only the seller");
    // The failed attempt changed nothing: the seller can still
    // delist it.
    delist_ticket(&mut e, &seller, 1);
}

#[test]
fn cancel_returns_listed_tickets_to_sellers() {
    let mut e = event_fixture();
    let seller = who(&mut e.test);
    buy(&mut e, &seller, PRICE);
    list_ticket(&mut e, &seller, 1, PRICE);
    cancel_event(&mut e);
    // The ticket is back in the seller's account: withdrawing it
    // succeeds (it would fail while the ticket sits in escrow).
    let resource = ticket_resource(&mut e, &seller);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                seller.account,
                "withdraw_non_fungible",
                args![resource, ticket_id(1)],
            )
            .put_last_instruction_output_on_workspace("ticket")
            .call_method(seller.account, "deposit", args![Workspace("ticket")])
            .build_and_seal(&seller.key),
        vec![seller.proof.clone()],
    );
    // And listing on a cancelled event is refused.
    let resource = ticket_resource(&mut e, &seller);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                seller.account,
                "withdraw_non_fungible",
                args![resource, ticket_id(1)],
            )
            .put_last_instruction_output_on_workspace("ticket")
            .call_method(
                e.event,
                "list_resale",
                args![Workspace("ticket"), seller.account, Amount::from(PRICE)],
            )
            .build_and_seal(&seller.key),
        vec![seller.proof.clone()],
    );
    assert_reject_reason(reason, "cancelled");
}

#[test]
fn early_withdrawal_blocked_while_refunds_are_open() {
    let mut e = event_fixture();
    let first = who(&mut e.test);
    buy(&mut e, &first, PRICE);
    // Epoch 100 is the refund deadline: refunds are still open, so
    // no early withdrawal.
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(1u64)],
            )
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
    assert_reject_reason(reason, "Refunds are still open");
    // Past the deadline the same withdrawal works.
    set_epoch(&mut e.test, 101);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                e.event,
                "withdraw_organiser_early",
                args![Amount::from(1u64)],
            )
            .build_and_seal(&e.creator.key),
        vec![e.creator.proof.clone()],
    );
}

#[test]
fn buy_after_settle_fails() {
    let mut e = event_fixture();
    // Settle with no sales: epoch 100 is the event epoch, so settle
    // is allowed.
    settle_event(&mut e);
    let buyer = who(&mut e.test);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(PRICE)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy", args![Workspace("pay")])
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_reject_reason(reason, "already settled");
}

#[test]
fn pay_split_share_after_settle_fails() {
    let mut e = event_fixture();
    let leader = who(&mut e.test);
    let friend = who(&mut e.test);
    create_split(&mut e, &leader, 1, vec![leader.account, friend.account]);
    settle_event(&mut e);
    pay_share_fails(&mut e, &leader, 1, "already settled");
}

#[test]
fn pay_split_share_after_cancel_fails() {
    let mut e = event_fixture();
    let leader = who(&mut e.test);
    let friend = who(&mut e.test);
    create_split(&mut e, &leader, 2, vec![leader.account, friend.account]);
    cancel_event(&mut e);
    pay_share_fails(&mut e, &leader, 2, "cancelled");
}

#[test]
fn create_split_buy_after_settle_fails() {
    let mut e = event_fixture();
    let leader = who(&mut e.test);
    let friend = who(&mut e.test);
    settle_event(&mut e);
    let reason = e.test.execute_expect_failure(
        e.test
            .transaction()
            .call_method(
                e.event,
                "create_split_buy",
                args![1u64, Amount::from(50u64), 2u64, 200u64, vec![leader.account, friend.account]],
            )
            .build_and_seal(&leader.key),
        vec![leader.proof.clone()],
    );
    assert_reject_reason(reason, "already settled");
}

#[test]
fn refund_pays_resale_price_and_frees_a_seat() {
    let mut e = event_fixture();
    let seller = who(&mut e.test);
    let buyer = who(&mut e.test);
    buy(&mut e, &seller, PRICE);
    list_ticket(&mut e, &seller, 1, 50);
    // Buyer takes the resale at 50, not face value.
    let buyer_before = balance(&e, &buyer);
    e.test.execute_expect_success(
        e.test
            .transaction()
            .call_method(
                buyer.account,
                "withdraw",
                args![TARI_TOKEN, Amount::from(50u64)],
            )
            .put_last_instruction_output_on_workspace("pay")
            .call_method(e.event, "buy_resale", args![ticket_id(1), Workspace("pay")])
            .put_last_instruction_output_on_workspace("out")
            .call_method(buyer.account, "deposit", args![Workspace("out.0")])
            .call_method(buyer.account, "deposit", args![Workspace("out.1")])
            .build_and_seal(&buyer.key),
        vec![buyer.proof.clone()],
    );
    assert_eq!(balance(&e, &buyer), buyer_before - Amount::from(50u64));
    // Refund: the buyer gets 50 back, not the 100 face value.
    let before_refund = balance(&e, &buyer);
    refund_ticket(&mut e, &buyer, 1);
    assert_eq!(
        balance(&e, &buyer),
        before_refund + Amount::from(50u64)
    );
    // The seat is free again: sold is back to 0 and two fresh buys fit.
    let (sold, _, _): (u64, u64, Amount) = e.test.call_method(
        e.event,
        "stats",
        args![],
        vec![buyer.proof.clone()],
    );
    assert_eq!(sold, 0);
    let third = who(&mut e.test);
    buy(&mut e, &third, PRICE);
    buy(&mut e, &buyer, PRICE);
    let (sold, _, _): (u64, u64, Amount) = e.test.call_method(
        e.event,
        "stats",
        args![],
        vec![buyer.proof.clone()],
    );
    assert_eq!(sold, 2);
}
