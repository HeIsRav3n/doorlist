//! Doorlist: private, mobile-first event tickets on Tari Ootle.
//!
//! One component per event. The organiser creates the event, buyers pay exact
//! price in TARI and receive a locked-mint ticket NFT, the door checks the
//! holder in with a proof of that NFT, and revenue settles to organiser and
//! venue by basis points (dust to the last share).
//!
//! Design decisions, all deliberate and documented:
//! * `buy` mints the ticket NFT straight into the buyer's hands (the ticket
//!   bucket is returned to the caller, who deposits it into their account).
//!   There is therefore no separate voucher to claim, so `claim_ticket` is
//!   the walletless-claim verification step: it proves the presenter holds
//!   the ticket NFT for this event and the ticket is live, so the app can
//!   issue its claim link. It does not mint or move anything.
//! * The 25% Tari-wallet discount is enforced in the Doorlist app server,
//!   NOT in this template. The on-chain price is the exact price quoted
//!   (already discounted when a wallet is linked); `buy` asserts exact
//!   payment and returns any overpayment as change.
//! * Resale at or below face value is enforceable ONLY through this
//!   component (`list_resale` / `buy_resale` escrow). A plain NFT transfer
//!   between wallets bypasses any cap; the app must say so honestly.
//! * A public `buy` call links the buyer's signer key to the purchase. Only
//!   the payment amount/recipient can be hidden (via Sapient stealth
//!   payment into the buy), not the act of calling `buy`.
//!
//! Expansion (2026-11-23): all four Ootle areas, on top of the tested core.
//! * NFTs: `mint_collectible` (proof-of-attendance, only after a real
//!   check-in) and `mint_soon_collectible` (limited edition Soon, once
//!   per ticket holder). Both are locked-mint resources, component only.
//! * DeFi: `withdraw_organiser_early` (owner only, capped at the
//!   organiser's bps share of revenue held, before settle) and
//!   `create_split_buy` / `pay_split_share` / `refund_split` (all-or-nothing
//!   group split buy held in escrow; tickets mint only when every share
//!   is paid, shares refund if the split expires).
//! * Gaming: XP (100 per real check-in, awarded inside `check_in` only,
//!   never minted freely) and a streak recorded at check-in, with
//!   `leaderboard`, `xp_for` and `streak_for` reads. Streaks are per
//!   ticket inside this one event component; cross-event streaks live
//!   in the app, which reads XP from every event component.
//! * Applications: `event_board` (public board read) and
//!   `ticket_transfer` (plain transfer; honest limit: it bypasses the
//!   resale cap, exactly like any direct wallet-to-wallet NFT move).
//!
//! Pinned stack: tari_template_lib =0.41.0, tari_template_test_tooling
//! =0.54.0 (the proven mainnet-published pair, ootle-split).
//! Licence: MIT.
use std::collections::BTreeMap;

use tari_template_lib::prelude::*;

/// Immutable data minted with each ticket.
#[derive(Debug, Clone, minicbor::Encode, minicbor::Decode, minicbor::CborLen)]
pub struct TicketMeta {
    #[n(0)]
    pub event: String,
    #[n(1)]
    pub number: u64,
    #[n(2)]
    pub face_value: Amount,
}

/// Mutable data on each ticket NFT. Readable by any wallet or explorer.
#[derive(Debug, Clone, PartialEq, Eq, minicbor::Encode, minicbor::Decode, minicbor::CborLen)]
pub struct TicketData {
    #[n(0)]
    pub checked_in: bool,
    #[n(1)]
    pub checked_in_epoch: u64,
}

/// One resale listing held in component escrow.
#[derive(Debug, Clone, minicbor::Encode, minicbor::Decode, minicbor::CborLen)]
pub struct ResaleListing {
    #[n(0)]
    pub seller: ComponentAddress,
    #[n(1)]
    pub ask_price: Amount,
    /// The transaction signer key that listed the ticket. Only this
    /// signer can delist it (H4): the seller address alone is
    /// caller-supplied and proves nothing.
    #[n(2)]
    pub seller_signer: RistrettoPublicKeyBytes,
}

/// Immutable data minted with each collectible.
#[derive(Debug, Clone, minicbor::Encode, minicbor::Decode, minicbor::CborLen)]
pub struct CollectibleMeta {
    #[n(0)]
    pub event: String,
    #[n(1)]
    pub ticket: u64,
    #[n(2)]
    pub kind: String,
}

/// Mutable data on each collectible NFT.
#[derive(Debug, Clone, minicbor::Encode, minicbor::Decode, minicbor::CborLen)]
pub struct CollectibleData {
    #[n(0)]
    pub ticket: u64,
}

/// One all-or-nothing group split buy held in escrow.
#[derive(Debug, Clone, minicbor::Encode, minicbor::Decode, minicbor::CborLen)]
pub struct SplitBuy {
    #[n(0)]
    pub shares: u64,
    #[n(1)]
    pub paid_shares: u64,
    #[n(2)]
    pub share_price: Amount,
    #[n(3)]
    pub expiry_epoch: u64,
    #[n(4)]
    pub payers: Vec<ComponentAddress>,
    #[n(5)]
    pub paid: BTreeMap<ComponentAddress, bool>,
    #[n(6)]
    pub completed: bool,
    #[n(7)]
    pub refunded: bool,
}

#[template]
mod doorlist {
    use std::collections::BTreeMap;

    use super::*;

    pub struct Doorlist {
        event_name: String,
        /// Face value, in the payment resource's smallest unit (µTARI).
        price: Amount,
        capacity: u64,
        sold: u64,
        next_ticket: u64,
        sale_start_epoch: u64,
        sale_end_epoch: u64,
        /// Epoch the event starts. The door opens at this epoch.
        event_epoch: u64,
        refund_deadline_epoch: u64,
        cancelled: bool,
        settled: bool,
        organiser: ComponentAddress,
        venue: ComponentAddress,
        organiser_bps: u32,
        venue_bps: u32,
        ticket_resource: ResourceAddress,
        revenue: Vault,
        /// Escrow vault holding ticket NFTs listed for resale.
        escrow: Vault,
        resale: BTreeMap<u64, ResaleListing>,
        /// Proof-of-attendance collectible resource (locked mint).
        collectible_resource: ResourceAddress,
        /// Limited edition Soon collectible resource (locked mint).
        soon_resource: ResourceAddress,
        /// Ticket number -> collectible already minted.
        collectible_minted: BTreeMap<u64, bool>,
        /// Ticket number -> Soon collectible already minted (once per holder).
        soon_minted: BTreeMap<u64, bool>,
        /// Ticket number -> XP earned. XP is only written inside
        /// `check_in`; there is no free award function.
        xp_by_ticket: BTreeMap<u64, u64>,
        /// Ticket number -> check-in streak recorded at check-in.
        streak_by_ticket: BTreeMap<u64, u64>,
        /// µTARI withdrawn early by the organiser (for the board read).
        early_withdrawn: u64,
        /// Escrow vault holding split-buy share payments (TARI).
        split_vault: Vault,
        /// Split id -> split-buy state.
        splits: BTreeMap<u64, SplitBuy>,
        /// Tickets refunded so far. Together with `sold` this is the
        /// outstanding refund liability for the H5 reserve:
        /// (sold - refunded) tickets could still be refunded.
        refunded: u64,
        /// Ticket number -> what its current holder actually paid
        /// (face value on a direct buy, ask price on a resale buy).
        /// A resale refund pays this back, not full face (M2).
        paid_by_ticket: BTreeMap<u64, Amount>,
    }

    impl Doorlist {
        /// Creates one event. The caller (signer) becomes the component
        /// owner and can run the admin methods (`cancel`, `settle`).
        /// Allocates the component address first so the ticket resource's
        /// mint rule can name the component itself.
        pub fn create_event(
            event_name: String,
            price: Amount,
            capacity: u64,
            sale_start_epoch: u64,
            sale_end_epoch: u64,
            event_epoch: u64,
            refund_deadline_epoch: u64,
            organiser: ComponentAddress,
            venue: ComponentAddress,
            organiser_bps: u32,
            venue_bps: u32,
        ) -> Component<Self> {
            assert!(!event_name.trim().is_empty(), "Event name must not be empty");
            assert!(event_name.len() <= 64, "Event name must be at most 64 bytes");
            assert!(price.is_positive(), "Price must be positive");
            assert!(capacity > 0, "Capacity must be at least 1");
            assert!(sale_start_epoch <= sale_end_epoch, "Sale window is backwards");
            assert!(sale_end_epoch <= event_epoch, "Sale must end by the event");
            assert!(refund_deadline_epoch <= event_epoch, "Refund deadline must be by the event");
            // Deep scan 2026-11-29 (H2): bound each share and use a
            // checked add. In the release WASM overflow checks are off,
            // so organiser_bps = u32::MAX with venue_bps = 10001 used to
            // wrap to exactly 10000 and pass, letting one side drain
            // the vault and bricking settle.
            assert!(
                organiser_bps <= 10_000 && venue_bps <= 10_000,
                "Each share must be at most 10000 bps"
            );
            assert!(
                organiser_bps.checked_add(venue_bps) == Some(10_000),
                "Organiser and venue shares must add to 10000 bps"
            );
            assert!(organiser_bps > 0, "Organiser share must be positive");

            let alloc = CallerContext::allocate_component_address(None);
            let this_component = rule!(component(alloc.get_address()));

            // Only this component can mint tickets, burn them (refunds),
            // or change their checked-in state. Nobody, not even the
            // organiser, can mint a free ticket or edit a ticket
            // outside buy/check_in/refund.
            let ticket_resource = ResourceBuilder::non_fungible()
                .with_token_symbol("DOOR")
                .add_metadata("event", event_name.clone())
                .mintable(this_component.clone(), LOCKED)
                .burnable(this_component.clone(), LOCKED)
                .update_non_fungible_data(this_component.clone(), LOCKED)
                .build();

            // Proof-of-attendance collectible: only this component can
            // mint it, and only after a real check-in (enforced in
            // `mint_collectible`). Same for the limited Soon edition.
            let collectible_resource = ResourceBuilder::non_fungible()
                .with_token_symbol("DOOR-POA")
                .add_metadata("event", event_name.clone())
                .mintable(this_component.clone(), LOCKED)
                .burnable(this_component.clone(), LOCKED)
                .update_non_fungible_data(this_component.clone(), LOCKED)
                .build();
            let soon_resource = ResourceBuilder::non_fungible()
                .with_token_symbol("SOON")
                .add_metadata("event", event_name.clone())
                .mintable(this_component.clone(), LOCKED)
                .burnable(this_component.clone(), LOCKED)
                .update_non_fungible_data(this_component.clone(), LOCKED)
                .build();

            // deny-all by default; the public methods are listed below.
            // Admin methods (cancel, settle, withdraw_organiser_early)
            // are owner-only through the default OwnedBySigner owner rule.
            let access_rules = AccessRules::new()
                .add_method_rule("buy", AccessRule::AllowAll)
                .add_method_rule("claim_ticket", AccessRule::AllowAll)
                .add_method_rule("list_resale", AccessRule::AllowAll)
                .add_method_rule("delist_resale", AccessRule::AllowAll)
                .add_method_rule("buy_resale", AccessRule::AllowAll)
                .add_method_rule("check_in", AccessRule::AllowAll)
                .add_method_rule("refund", AccessRule::AllowAll)
                .add_method_rule("mint_collectible", AccessRule::AllowAll)
                .add_method_rule("mint_soon_collectible", AccessRule::AllowAll)
                .add_method_rule("create_split_buy", AccessRule::AllowAll)
                .add_method_rule("pay_split_share", AccessRule::AllowAll)
                .add_method_rule("refund_split", AccessRule::AllowAll)
                .add_method_rule("record_checkin_streak", AccessRule::AllowAll)
                .add_method_rule("leaderboard", AccessRule::AllowAll)
                .add_method_rule("xp_for", AccessRule::AllowAll)
                .add_method_rule("streak_for", AccessRule::AllowAll)
                .add_method_rule("event_board", AccessRule::AllowAll)
                .add_method_rule("ticket_transfer", AccessRule::AllowAll)
                .add_method_rule("collectible_resources", AccessRule::AllowAll)
                .add_method_rule("is_valid", AccessRule::AllowAll)
                .add_method_rule("event_info", AccessRule::AllowAll)
                .add_method_rule("ticket_resource", AccessRule::AllowAll)
                .add_method_rule("stats", AccessRule::AllowAll);

            Component::new(Self {
                event_name,
                price,
                capacity,
                sold: 0,
                next_ticket: 1,
                sale_start_epoch,
                sale_end_epoch,
                event_epoch,
                refund_deadline_epoch,
                cancelled: false,
                settled: false,
                organiser,
                venue,
                organiser_bps,
                venue_bps,
                ticket_resource,
                revenue: Vault::new_empty(TARI_TOKEN),
                escrow: Vault::new_empty(ticket_resource),
                resale: BTreeMap::new(),
                collectible_resource,
                soon_resource,
                collectible_minted: BTreeMap::new(),
                soon_minted: BTreeMap::new(),
                xp_by_ticket: BTreeMap::new(),
                streak_by_ticket: BTreeMap::new(),
                early_withdrawn: 0,
                split_vault: Vault::new_empty(TARI_TOKEN),
                splits: BTreeMap::new(),
                refunded: 0,
                paid_by_ticket: BTreeMap::new(),
            })
            .with_address_allocation(alloc)
            .with_owner_rule(OwnerRule::OwnedBySigner)
            .with_access_rules(access_rules)
            .create()
        }

        // ----- buyers (anyone) -----

        /// Buys one ticket. Returns (ticket, change). Payment must be in
        /// TARI and at least the exact price; anything over the price is
        /// returned as change in the same transaction. Panics (and rolls
        /// the transaction back) on underpayment, a closed sale window,
        /// a cancelled event, or a sold-out event.
        pub fn buy(&mut self, mut payment: Bucket) -> (Bucket, Bucket) {
            assert!(
                payment.resource_address() == TARI_TOKEN,
                "Payment must be TARI"
            );
            assert!(!self.cancelled, "Event is cancelled");
            // Deep scan 2026-11-29 (M1): a settled event must not
            // sell new tickets — the revenue vault is empty and the
            // split is over.
            assert!(!self.settled, "Event already settled");
            let epoch = Consensus::current_epoch();
            assert!(epoch >= self.sale_start_epoch, "Sale has not started");
            assert!(epoch <= self.sale_end_epoch, "Sale has ended");
            assert!(self.sold < self.capacity, "Event is sold out");
            assert!(payment.amount() >= self.price, "Insufficient payment");

            self.revenue.deposit(payment.take(self.price));

            let number = self.next_ticket;
            self.next_ticket += 1;
            self.sold += 1;
            // M2: record what this holder paid, so a later refund
            // (possibly after a below-face resale) pays the right amount.
            self.paid_by_ticket.insert(number, self.price);

            let manager = ResourceManager::get(self.ticket_resource);
            let ticket = manager.mint_non_fungible(
                NonFungibleId::from_u64(number),
                &TicketMeta {
                    event: self.event_name.clone(),
                    number,
                    face_value: self.price,
                },
                &TicketData {
                    checked_in: false,
                    checked_in_epoch: 0,
                },
            );

            emit_event(
                "doorlist.bought",
                metadata![
                    "ticket" => number.to_string(),
                    "paid" => self.price.to_string()
                ],
            );
            (ticket, payment)
        }

        /// Walletless-claim verification. `buy` already puts the ticket
        /// NFT in the buyer's hands, so there is no voucher to claim;
        /// this proves the presenter holds the ticket NFT for this event
        /// and the ticket is live (not checked in, event not cancelled),
        /// so the app can issue its claim link. Returns true when the
        /// claim is good; panics otherwise.
        pub fn claim_ticket(&self, ticket_id: NonFungibleId, badge: Proof) -> bool {
            badge.assert_resource(self.ticket_resource);
            assert!(
                badge.get_non_fungibles().contains(&ticket_id),
                "Proof does not contain this ticket"
            );
            let data = self.read_ticket(&ticket_id);
            assert!(!data.checked_in, "Ticket already checked in");
            assert!(!self.cancelled, "Event is cancelled");
            emit_event(
                "doorlist.claimed",
                metadata!["ticket" => ticket_id.to_string()],
            );
            true
        }

        /// Lists a ticket for resale through Doorlist escrow, capped at
        /// face value. The ticket NFT moves into the component escrow
        /// vault until it is bought or delisted. Panics on an ask above
        /// face value, a used ticket, or a ticket already listed.
        /// Direct wallet-to-wallet transfers of the NFT are NOT capped;
        /// only resale through Doorlist is.
        pub fn list_resale(
            &mut self,
            ticket: Bucket,
            seller: ComponentAddress,
            ask_price: Amount,
        ) {
            assert!(
                ticket.resource_address() == self.ticket_resource,
                "Not a Doorlist ticket"
            );
            assert!(!self.cancelled, "Event is cancelled");
            let ids = ticket.get_non_fungible_ids();
            assert!(ids.len() == 1, "List exactly one ticket");
            let id = ids[0].clone();
            let number = ticket_number(&id);
            assert!(ask_price <= self.price, "Ask price is above face value");
            assert!(!self.resale.contains_key(&number), "Ticket already listed");
            let data = self.read_ticket(&id);
            assert!(!data.checked_in, "Ticket already checked in");
            self.escrow.deposit(ticket);
            self.resale.insert(
                number,
                ResaleListing {
                    seller,
                    ask_price,
                    // Deep scan 2026-11-29 (H4): bind the listing to
                    // the signer who listed it, so only that signer
                    // can delist it. The seller address is
                    // caller-supplied and proves nothing on its own.
                    seller_signer: CallerContext::transaction_signer_public_key(),
                },
            );
            emit_event(
                "doorlist.listed",
                metadata![
                    "ticket" => number.to_string(),
                    "ask" => ask_price.to_string()
                ],
            );
        }

        /// Returns a listed ticket from escrow to its seller. Only
        /// the signer who listed it can delist it: the listing
        /// records the transaction signer key at list time. Without
        /// this, a listed ticket sat in escrow forever (H4) — there
        /// was no way to take it back. Cancelling the event returns
        /// every listing the same way (see `cancel`).
        pub fn delist_resale(&mut self, ticket_id: NonFungibleId) {
            let number = ticket_number(&ticket_id);
            // The signer check runs before any state changes.
            let seller = {
                let listing = self
                    .resale
                    .get(&number)
                    .expect("Ticket is not listed for resale");
                assert!(
                    CallerContext::transaction_signer_public_key() == listing.seller_signer,
                    "Only the seller who listed this ticket can delist it"
                );
                listing.seller
            };
            self.resale.remove(&number);
            let ticket = self.escrow.withdraw_non_fungible(ticket_id);
            ComponentManager::get(seller).invoke("deposit", args![ticket]);
            emit_event(
                "doorlist.delist",
                metadata!["ticket" => number.to_string()],
            );
        }

        /// Buys a ticket listed for resale. The seller is paid the ask
        /// price from the payment bucket and the ticket NFT goes to the
        /// buyer. Returns (ticket, change). Panics if the ticket is not
        /// listed or the payment is short.
        pub fn buy_resale(
            &mut self,
            ticket_id: NonFungibleId,
            mut payment: Bucket,
        ) -> (Bucket, Bucket) {
            let number = ticket_number(&ticket_id);
            let listing = self
                .resale
                .remove(&number)
                .expect("Ticket is not listed for resale");
            assert!(listing.ask_price <= self.price, "Ask price is above face value");
            assert!(
                payment.resource_address() == TARI_TOKEN,
                "Payment must be TARI"
            );
            assert!(
                payment.amount() >= listing.ask_price,
                "Insufficient payment"
            );
            let seller_payment = payment.take(listing.ask_price);
            ComponentManager::get(listing.seller).invoke("deposit", args![seller_payment]);
            let ticket = self.escrow.withdraw_non_fungible(ticket_id);
            // M2: the new holder paid the ask price, not face value —
            // a later refund pays this back.
            self.paid_by_ticket.insert(number, listing.ask_price);
            emit_event(
                "doorlist.resold",
                metadata![
                    "ticket" => number.to_string(),
                    "paid" => listing.ask_price.to_string()
                ],
            );
            (ticket, payment)
        }

        /// Door check-in. The holder's proof must be a proof of this
        /// event's ticket NFT and must contain this ticket id; the
        /// template then marks the ticket used on the NFT itself.
        /// Double check-in panics. The door opens at the event epoch.
        pub fn check_in(&mut self, ticket_id: NonFungibleId, badge: Proof) {
            badge.assert_resource(self.ticket_resource);
            assert!(
                badge.get_non_fungibles().contains(&ticket_id),
                "Proof does not contain this ticket"
            );
            assert!(!self.cancelled, "Event is cancelled");
            let epoch = Consensus::current_epoch();
            assert!(epoch >= self.event_epoch, "Event has not started");
            let mut nft = ResourceManager::get(self.ticket_resource)
                .get_non_fungible(&ticket_id);
            let mut data = nft.get_mutable_data::<TicketData>();
            assert!(!data.checked_in, "Ticket already checked in");
            data.checked_in = true;
            data.checked_in_epoch = epoch;
            nft.set_mutable_data(&data);
            // Gaming: XP is awarded here, inside a real check-in, and
            // nowhere else. 100 XP per attended event, streak 1 for
            // this event component. There is no free award function.
            let number = ticket_number(&ticket_id);
            let xp = self.xp_by_ticket.get(&number).copied().unwrap_or(0) + 100;
            self.xp_by_ticket.insert(number, xp);
            let streak = self.streak_by_ticket.get(&number).copied().unwrap_or(0) + 1;
            self.streak_by_ticket.insert(number, streak);
            emit_event(
                "doorlist.checked_in",
                metadata![
                    "ticket" => ticket_id.to_string(),
                    "xp" => xp.to_string()
                ],
            );
        }

        // ----- NFTs: collectibles, only after a real check-in -----

        /// Mints the proof-of-attendance collectible for a ticket that
        /// has really been checked in. Proof must be of this event's
        /// ticket NFT and contain the ticket id. One per ticket.
        pub fn mint_collectible(
            &mut self,
            ticket_id: NonFungibleId,
            badge: Proof,
        ) -> Bucket {
            self.mint_collectible_inner(ticket_id, badge, false)
        }

        /// Mints the limited edition Soon collectible for a ticket that
        /// has really been checked in. One per ticket holder, so total
        /// supply can never exceed the event capacity.
        pub fn mint_soon_collectible(
            &mut self,
            ticket_id: NonFungibleId,
            badge: Proof,
        ) -> Bucket {
            self.mint_collectible_inner(ticket_id, badge, true)
        }

        fn mint_collectible_inner(
            &mut self,
            ticket_id: NonFungibleId,
            badge: Proof,
            soon: bool,
        ) -> Bucket {
            badge.assert_resource(self.ticket_resource);
            assert!(
                badge.get_non_fungibles().contains(&ticket_id),
                "Proof does not contain this ticket"
            );
            let number = ticket_number(&ticket_id);
            let data = self.read_ticket(&ticket_id);
            assert!(data.checked_in, "Ticket has not checked in yet");
            let minted = if soon {
                &mut self.soon_minted
            } else {
                &mut self.collectible_minted
            };
            assert!(
                !minted.get(&number).copied().unwrap_or(false),
                "Collectible already minted for this ticket"
            );
            minted.insert(number, true);
            let (resource, kind) = if soon {
                (self.soon_resource, "soon".to_string())
            } else {
                (self.collectible_resource, "attendance".to_string())
            };
            let manager = ResourceManager::get(resource);
            let nft = manager.mint_non_fungible(
                NonFungibleId::from_u64(number),
                &CollectibleMeta {
                    event: self.event_name.clone(),
                    ticket: number,
                    kind: kind.clone(),
                },
                &CollectibleData { ticket: number },
            );
            emit_event(
                "doorlist.collectible",
                metadata![
                    "ticket" => number.to_string(),
                    "kind" => kind
                ],
            );
            nft
        }

        // ----- DeFi: early withdraw and split-buy escrow -----

        /// Owner only. Withdraws part of the revenue early, before
        /// settle, capped at the organiser's bps share of the revenue
        /// currently held. The cap is recomputed from the live balance,
        /// so repeated withdrawals can never take more than the
        /// organiser's share in total. Cancelled or settled events
        /// cannot withdraw early.
        pub fn withdraw_organiser_early(&mut self, amount: Amount) {
            assert!(!self.settled, "Event already settled");
            assert!(!self.cancelled, "Event is cancelled");
            assert!(amount.is_positive(), "Amount must be positive");
            // L2: the lifetime total is a u64, so the amount must fit
            // one before it is added to it.
            assert!(
                amount <= Amount::from_u64(u64::MAX),
                "Amount too large"
            );
            let epoch = Consensus::current_epoch();
            // Deep scan 2026-11-29 (H5): refunds are still open until
            // the refund deadline, so no early withdrawal before it —
            // the organiser could otherwise drain the vault and leave
            // refunders with nothing.
            assert!(
                epoch > self.refund_deadline_epoch,
                "Refunds are still open"
            );
            // Deep scan 2026-11-29 (H1): the cap must be on LIFETIME
            // withdrawals, not on the live balance. The old cap
            // (balance * bps / 10000) could be re-taken as the balance
            // shrank, draining ~the whole vault. Lifetime revenue is
            // the live balance plus what was already withdrawn early
            // (refunds also draw on the balance, so this stays
            // conservative after a refund).
            let already = Amount::from_u64(self.early_withdrawn);
            let lifetime = self.revenue.balance().saturating_add(already);
            let entitlement = lifetime * self.organiser_bps as u64 / 10_000;
            let mut cap = entitlement.saturating_sub(already);
            // H5 reserve: never withdraw below the outstanding refund
            // liability. After the deadline the liability is zero
            // (refunds close then, and cancelled events cannot
            // withdraw), so the cap below only binds if the gate
            // above is ever relaxed — it is defense in depth, written
            // generally so the invariant holds either way:
            // (sold - refunded) tickets could still be refunded, at
            // face price at most.
            if epoch <= self.refund_deadline_epoch {
                let outstanding =
                    self.price * self.sold.saturating_sub(self.refunded);
                let reserve_cap = self.revenue.balance().saturating_sub(outstanding);
                if reserve_cap < cap {
                    cap = reserve_cap;
                }
            }
            assert!(amount <= cap, "Amount exceeds organiser share held");
            let pay = self.revenue.withdraw(amount);
            ComponentManager::get(self.organiser).invoke("deposit", args![pay]);
            self.early_withdrawn += amount.to_u128() as u64;
            emit_event(
                "doorlist.early_withdraw",
                metadata!["amount" => amount.to_string()],
            );
        }

        /// Creates an all-or-nothing group split buy for one ticket.
        /// `share_price * shares` must equal the ticket price exactly.
        /// `payers` is the full payer list, in order; the first payer
        /// is the split leader and receives the ticket when the split
        /// completes. Shares expire at `expiry_epoch`.
        pub fn create_split_buy(
            &mut self,
            split_id: u64,
            share_price: Amount,
            shares: u64,
            expiry_epoch: u64,
            payers: Vec<ComponentAddress>,
        ) {
            assert!(!self.cancelled, "Event is cancelled");
            // Deep scan 2026-11-29 (M1): a split created after settle
            // could never complete, so its escrow would sit dead
            // until expiry.
            assert!(!self.settled, "Event already settled");
            assert!(shares >= 2, "A split needs at least 2 shares");
            assert!(
                payers.len() as u64 == shares,
                "Payer list must match share count"
            );
            assert!(share_price.is_positive(), "Share price must be positive");
            assert!(
                share_price * shares == self.price,
                "Shares must add up to the ticket price"
            );
            assert!(
                expiry_epoch > Consensus::current_epoch(),
                "Split expiry must be in the future"
            );
            assert!(
                !self.splits.contains_key(&split_id),
                "Split id already exists"
            );
            let mut paid = BTreeMap::new();
            for payer in &payers {
                paid.insert(*payer, false);
            }
            // Deep scan 2026-11-29 (H3): duplicate payers collapse in
            // the map, so the split could never complete and refund
            // would panic on the second withdrawal of one share.
            assert!(
                paid.len() as u64 == shares,
                "Payer list must not contain duplicates"
            );
            self.splits.insert(
                split_id,
                SplitBuy {
                    shares,
                    paid_shares: 0,
                    share_price,
                    expiry_epoch,
                    payers,
                    paid,
                    completed: false,
                    refunded: false,
                },
            );
            emit_event(
                "doorlist.split_created",
                metadata!["split" => split_id.to_string()],
            );
        }

        /// Pays one share of a split buy. Returns any change. When the
        /// last share lands, the ticket is minted and sent to the split
        /// leader, and the full price moves from the split escrow into
        /// the revenue vault. Nothing mints before every share is paid.
        ///
        /// A split is a pre-sale commitment: it is created during the
        /// sale window and completes on its own expiry, even if that
        /// falls after the sale window closes. The sale window governs
        /// new buys, not the settlement of a split already underway.
        /// (Deep scan 2026-11-29, M3: this is the documented choice.)
        pub fn pay_split_share(
            &mut self,
            split_id: u64,
            mut payment: Bucket,
            payer: ComponentAddress,
        ) -> Bucket {
            assert!(
                payment.resource_address() == TARI_TOKEN,
                "Payment must be TARI"
            );
            // Deep scan 2026-11-29 (M1/M3): a settled or cancelled
            // event takes no more share payments — the ticket could
            // never mint, so the payment would sit in escrow until
            // the split expired.
            assert!(!self.cancelled, "Event is cancelled");
            assert!(!self.settled, "Event already settled");
            let split = self
                .splits
                .get_mut(&split_id)
                .expect("Split does not exist");
            assert!(!split.completed, "Split already completed");
            assert!(!split.refunded, "Split already refunded");
            assert!(
                Consensus::current_epoch() <= split.expiry_epoch,
                "Split has expired"
            );
            assert!(
                split.payers.contains(&payer),
                "Payer is not in this split"
            );
            assert!(
                !split.paid.get(&payer).copied().unwrap_or(false),
                "Payer already paid this split"
            );
            assert!(
                payment.amount() >= split.share_price,
                "Insufficient payment"
            );
            let share = payment.take(split.share_price);
            self.split_vault.deposit(share);
            split.paid.insert(payer, true);
            split.paid_shares += 1;

            if split.paid_shares == split.shares {
                assert!(self.sold < self.capacity, "Event is sold out");
                // Move the full price into revenue, then mint.
                let full = self.split_vault.withdraw(self.price);
                self.revenue.deposit(full);
                let number = self.next_ticket;
                self.next_ticket += 1;
                self.sold += 1;
                // M2: the leader paid face value through the split.
                self.paid_by_ticket.insert(number, self.price);
                let manager = ResourceManager::get(self.ticket_resource);
                let ticket = manager.mint_non_fungible(
                    NonFungibleId::from_u64(number),
                    &TicketMeta {
                        event: self.event_name.clone(),
                        number,
                        face_value: self.price,
                    },
                    &TicketData {
                        checked_in: false,
                        checked_in_epoch: 0,
                    },
                );
                let leader = split.payers[0];
                split.completed = true;
                ComponentManager::get(leader).invoke("deposit", args![ticket]);
                emit_event(
                    "doorlist.split_completed",
                    metadata![
                        "split" => split_id.to_string(),
                        "ticket" => number.to_string()
                    ],
                );
            }
            payment
        }

        /// Refunds a split buy after its expiry, when it never
        /// completed. Every payer who paid gets their share back from
        /// the split escrow, in one transaction. Cannot refund a
        /// completed split.
        pub fn refund_split(&mut self, split_id: u64) {
            let split = self
                .splits
                .get_mut(&split_id)
                .expect("Split does not exist");
            assert!(!split.completed, "Split already completed");
            assert!(!split.refunded, "Split already refunded");
            assert!(
                Consensus::current_epoch() > split.expiry_epoch,
                "Split has not expired yet"
            );
            let payers: Vec<ComponentAddress> = split
                .payers
                .iter()
                .copied()
                .filter(|p| split.paid.get(p).copied().unwrap_or(false))
                .collect();
            let share_price = split.share_price;
            split.refunded = true;
            for payer in payers {
                let refund = self.split_vault.withdraw(share_price);
                ComponentManager::get(payer).invoke("deposit", args![refund]);
            }
            emit_event(
                "doorlist.split_refunded",
                metadata!["split" => split_id.to_string()],
            );
        }

        // ----- Applications: board read and plain transfer -----

        /// Plain transfer of a ticket NFT to another account. No
        /// payment is taken and no price is checked. HONEST LIMIT:
        /// this bypasses the resale cap, exactly like any direct
        /// wallet-to-wallet NFT transfer. Only resale through
        /// `list_resale` / `buy_resale` is capped at face value.
        /// A checked-in ticket cannot be transferred.
        pub fn ticket_transfer(&mut self, ticket: Bucket, to: ComponentAddress) {
            assert!(
                ticket.resource_address() == self.ticket_resource,
                "Not a Doorlist ticket"
            );
            let ids = ticket.get_non_fungible_ids();
            assert!(ids.len() == 1, "Transfer exactly one ticket");
            let data = self.read_ticket(&ids[0]);
            assert!(!data.checked_in, "Ticket already checked in");
            ComponentManager::get(to).invoke("deposit", args![ticket]);
            emit_event(
                "doorlist.transferred",
                metadata!["ticket" => ticket_number(&ids[0]).to_string()],
            );
        }

        /// Refunds one ticket. The ticket NFT is burnt and what its
        /// holder actually paid is returned from the revenue vault to
        /// the buyer's account, in the same atomic transaction.
        /// Allowed before the refund deadline, or at any time once the
        /// event is cancelled. A refunded ticket can never be checked
        /// in afterwards, and a checked-in ticket can never be
        /// refunded. A refunded ticket frees its seat.
        pub fn refund(&mut self, ticket: Bucket, buyer: ComponentAddress) {
            assert!(
                ticket.resource_address() == self.ticket_resource,
                "Not a Doorlist ticket"
            );
            let ids = ticket.get_non_fungible_ids();
            assert!(ids.len() == 1, "Refund exactly one ticket");
            let id = ids[0].clone();
            let data = self.read_ticket(&id);
            assert!(!data.checked_in, "Ticket already checked in");
            assert!(
                self.cancelled || Consensus::current_epoch() <= self.refund_deadline_epoch,
                "Refund deadline has passed"
            );
            let number = ticket_number(&id);
            // Deep scan 2026-11-29 (M2): a ticket bought below face
            // on resale refunds at what its holder actually paid, not
            // full face — the old code paid face value out of the
            // revenue vault for a cheap resale ticket, draining the
            // organiser's share. A ticket with no recorded payment
            // (minted before this fix) refunds at face value.
            let last_paid = self
                .paid_by_ticket
                .get(&number)
                .copied()
                .unwrap_or(self.price);
            let refund_amount = if last_paid < self.price {
                last_paid
            } else {
                self.price
            };
            ticket.burn();
            let refund_bucket = self.revenue.withdraw(refund_amount);
            ComponentManager::get(buyer).invoke("deposit", args![refund_bucket]);
            self.paid_by_ticket.remove(&number);
            // A refunded ticket frees its seat, and counts against
            // the refund reserve (H5).
            self.sold = self.sold.saturating_sub(1);
            self.refunded += 1;
            emit_event(
                "doorlist.refunded",
                metadata![
                    "ticket" => number.to_string(),
                    "amount" => refund_amount.to_string()
                ],
            );
        }

        // ----- admin (owner only) -----

        /// Cancels the event. No more sales or check-ins; refunds open
        /// to every holder regardless of the deadline.
        pub fn cancel(&mut self) {
            assert!(!self.settled, "Event already settled");
            self.cancelled = true;
            // Deep scan 2026-11-29 (H4): a listed ticket must not stay
            // locked in escrow forever when the event is cancelled —
            // every listing is returned to its seller here.
            let listings: Vec<(u64, ComponentAddress)> = self
                .resale
                .iter()
                .map(|(number, listing)| (*number, listing.seller))
                .collect();
            for (number, seller) in listings {
                let ticket = self
                    .escrow
                    .withdraw_non_fungible(NonFungibleId::from_u64(number));
                ComponentManager::get(seller).invoke("deposit", args![ticket]);
            }
            self.resale.clear();
            emit_event("doorlist.cancelled", metadata!["event" => self.event_name.clone()]);
        }

        /// Settles revenue after the event: organiser and venue are paid
        /// by basis points, rounded down, dust to the last share (the
        /// venue). The revenue vault always ends empty. Owner only.
        pub fn settle(&mut self) -> (Amount, Amount) {
            assert!(!self.settled, "Event already settled");
            assert!(!self.cancelled, "Cancelled events refund, they do not settle");
            assert!(
                Consensus::current_epoch() >= self.event_epoch,
                "Event has not started"
            );
            let total = self.revenue.balance();
            let organiser_share = total * self.organiser_bps as u64 / 10_000;
            let venue_share = total
                .checked_sub(organiser_share)
                .expect("Settle arithmetic overflow");
            if organiser_share.is_positive() {
                let pay = self.revenue.withdraw(organiser_share);
                ComponentManager::get(self.organiser).invoke("deposit", args![pay]);
            }
            if venue_share.is_positive() {
                let pay = self.revenue.withdraw(venue_share);
                ComponentManager::get(self.venue).invoke("deposit", args![pay]);
            }
            self.settled = true;
            emit_event(
                "doorlist.settled",
                metadata![
                    "organiser" => organiser_share.to_string(),
                    "venue" => venue_share.to_string()
                ],
            );
            (organiser_share, venue_share)
        }

        // ----- read-only (anyone) -----

        /// Read-only liveness: the ticket exists, is not checked in,
        /// and the event is not cancelled. This does NOT prove the
        /// holder; only `check_in` / `claim_ticket` with a proof do.
        pub fn is_valid(&self, ticket_id: NonFungibleId) -> bool {
            !self.cancelled && !self.read_ticket(&ticket_id).checked_in
        }

        pub fn event_info(&self) -> (String, Amount, u64, u64, u64) {
            (
                self.event_name.clone(),
                self.price,
                self.capacity,
                self.sold,
                self.event_epoch,
            )
        }

        /// Public event board read: everything a board needs for one
        /// event, in one call. (name, price, capacity, sold,
        /// event epoch, cancelled, settled, revenue held, early
        /// withdrawn by the organiser)
        pub fn event_board(
            &self,
        ) -> (String, Amount, u64, u64, u64, bool, bool, Amount, u64) {
            (
                self.event_name.clone(),
                self.price,
                self.capacity,
                self.sold,
                self.event_epoch,
                self.cancelled,
                self.settled,
                self.revenue.balance(),
                self.early_withdrawn,
            )
        }

        /// Returns the check-in streak recorded for a ticket. The
        /// streak is written inside `check_in` only; this method only
        /// reads it back, after proving the caller holds the ticket.
        /// It awards no XP and changes no state.
        pub fn record_checkin_streak(
            &self,
            ticket_id: NonFungibleId,
            badge: Proof,
        ) -> u64 {
            badge.assert_resource(self.ticket_resource);
            assert!(
                badge.get_non_fungibles().contains(&ticket_id),
                "Proof does not contain this ticket"
            );
            let data = self.read_ticket(&ticket_id);
            assert!(data.checked_in, "Ticket has not checked in yet");
            self.streak_by_ticket
                .get(&ticket_number(&ticket_id))
                .copied()
                .unwrap_or(0)
        }

        /// XP earned by a ticket (100 per real check-in).
        pub fn xp_for(&self, ticket_id: NonFungibleId) -> u64 {
            self.xp_by_ticket
                .get(&ticket_number(&ticket_id))
                .copied()
                .unwrap_or(0)
        }

        /// Check-in streak recorded for a ticket.
        pub fn streak_for(&self, ticket_id: NonFungibleId) -> u64 {
            self.streak_by_ticket
                .get(&ticket_number(&ticket_id))
                .copied()
                .unwrap_or(0)
        }

        /// Top holders by XP: up to 5 (ticket number, XP), highest
        /// first, ties by lowest ticket number. XP only comes from
        /// real check-ins, so this board cannot be farmed.
        pub fn leaderboard(&self) -> Vec<(u64, u64)> {
            let mut rows: Vec<(u64, u64)> = self
                .xp_by_ticket
                .iter()
                .map(|(ticket, xp)| (*ticket, *xp))
                .collect();
            rows.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            rows.truncate(5);
            rows
        }

        pub fn ticket_resource(&self) -> ResourceAddress {
            self.ticket_resource
        }

        /// (proof-of-attendance collectible resource, Soon resource)
        pub fn collectible_resources(&self) -> (ResourceAddress, ResourceAddress) {
            (self.collectible_resource, self.soon_resource)
        }

        /// (tickets sold, capacity, revenue held)
        pub fn stats(&self) -> (u64, u64, Amount) {
            (self.sold, self.capacity, self.revenue.balance())
        }

        // ----- internal -----

        fn read_ticket(&self, ticket_id: &NonFungibleId) -> TicketData {
            ResourceManager::get(self.ticket_resource)
                .get_non_fungible(ticket_id)
                .get_mutable_data::<TicketData>()
        }
    }
}

/// Ticket numbers are minted as NonFungibleId::from_u64(number).
fn ticket_number(id: &NonFungibleId) -> u64 {
    // Canonical form is "u64_<number>".
    let s = id.to_canonical_string();
    s.strip_prefix("u64_")
        .and_then(|n| n.parse::<u64>().ok())
        .expect("Ticket id is not a Doorlist ticket number")
}
