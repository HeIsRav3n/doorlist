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
//! Pinned stack: tari_template_lib =0.41.0, tari_template_test_tooling
//! =0.54.0 (the proven mainnet-published pair, ootle-split).
//! Licence: MIT.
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
            assert!(
                organiser_bps + venue_bps == 10_000,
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
                .update_non_fungible_data(this_component, LOCKED)
                .build();

            // deny-all by default; the public methods are listed below.
            // Admin methods (cancel, settle) are owner-only through the
            // default OwnedBySigner owner rule.
            let access_rules = AccessRules::new()
                .add_method_rule("buy", AccessRule::AllowAll)
                .add_method_rule("claim_ticket", AccessRule::AllowAll)
                .add_method_rule("list_resale", AccessRule::AllowAll)
                .add_method_rule("buy_resale", AccessRule::AllowAll)
                .add_method_rule("check_in", AccessRule::AllowAll)
                .add_method_rule("refund", AccessRule::AllowAll)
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
            let epoch = Consensus::current_epoch();
            assert!(epoch >= self.sale_start_epoch, "Sale has not started");
            assert!(epoch <= self.sale_end_epoch, "Sale has ended");
            assert!(self.sold < self.capacity, "Event is sold out");
            assert!(payment.amount() >= self.price, "Insufficient payment");

            self.revenue.deposit(payment.take(self.price));

            let number = self.next_ticket;
            self.next_ticket += 1;
            self.sold += 1;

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
            emit_event(
                "doorlist.checked_in",
                metadata!["ticket" => ticket_id.to_string()],
            );
        }

        /// Refunds one ticket. The ticket NFT is burnt and the face
        /// value is paid from the revenue vault to the buyer's account,
        /// in the same atomic transaction. Allowed before the refund
        /// deadline, or at any time once the event is cancelled.
        /// A refunded ticket can never be checked in afterwards, and a
        /// checked-in ticket can never be refunded.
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
            ticket.burn();
            let refund = self.revenue.withdraw(self.price);
            ComponentManager::get(buyer).invoke("deposit", args![refund]);
            emit_event(
                "doorlist.refunded",
                metadata!["ticket" => ticket_number(&id).to_string()],
            );
        }

        // ----- admin (owner only) -----

        /// Cancels the event. No more sales or check-ins; refunds open
        /// to every holder regardless of the deadline.
        pub fn cancel(&mut self) {
            assert!(!self.settled, "Event already settled");
            self.cancelled = true;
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

        pub fn ticket_resource(&self) -> ResourceAddress {
            self.ticket_resource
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
