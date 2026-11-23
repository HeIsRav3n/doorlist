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
