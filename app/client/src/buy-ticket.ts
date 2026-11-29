// Which way a ticket purchase goes, and the guards that stop a
// wallet-connected buy from silently becoming an app record.
//
// Why this file exists: on 2026-11-25 a member tapped Buy ticket on
// the demo event and got an app-record ticket instead of a real
// on-chain ticket, with no warning first. Two causes:
//   1. The ticket card decided the buy path from profile.walletConnected
//      (the wallet LINKED to the account), while the Live tab's Connect
//      wallet only shared the wallet with the page and never linked it.
//      So a member with a live Sapient session still looked walletless
//      to the buy box, and the buy silently fell through to an app
//      record. The Live tab now links the wallet too (see App.tsx).
//   2. The buy box never asked. With an on-chain event in place and no
//      linked wallet, it issued an app ticket with no choice at all.
//      Now that case stops and asks first: connect the wallet and buy
//      on Tari, or buy an app ticket instead, in plain words.
//   3. Found while fixing 1 and 2: the template's buy asserts the
//      payment is at least the event's full price, fixed at 10 TARI
//      when the demo event was created on chain. The 25% wallet
//      discount (7.5 TARI) can never buy through the template: a 7.5
//      TARI payment is refused with "Insufficient payment". On-chain
//      buys therefore pay the full face price, and the card says so in
//      plain words instead of promising a discount Tari cannot honour.

/** Where a buy goes. "app-record-choice" is the stop-and-ask case:
    the event is on Tari but no wallet is linked, so the app must not
    issue an app ticket without the member choosing it. */
export type BuyPath =
  | "on-chain"
  | "wallet-transfer"
  | "app-record-choice"
  | "app-record-only";

export function decideBuyPath(args: {
  /** The wallet linked to the member's account. */
  walletLinked: boolean;
  /** The saved on-chain event component, or "" when the event is not on Tari yet. */
  componentAddress: string;
  /** The organiser's Tari payment address, or "" when none is saved. */
  paymentAddress: string;
  /** The ticket's listed price in TARI. */
  priceTari: number;
}): BuyPath {
  // A free ticket has no payment to send, and a template price must
  // be positive, so a free ticket is always an app record.
  if (args.priceTari <= 0) return "app-record-only";
  if (args.walletLinked && args.componentAddress) return "on-chain";
  if (args.walletLinked && args.paymentAddress) return "wallet-transfer";
  if (args.componentAddress) return "app-record-choice";
  return "app-record-only";
}

/** What an on-chain ticket costs: the template's full face price.
    The discount is an app-side rule and the template cannot honour
    it — it takes the price fixed when the event was created. */
export function onChainTicketPrice(priceTari: number): number {
  return priceTari;
}

/** One buy intent, one key. The client makes a fresh UUID when a
    buy starts (once per BuyGuard acquisition) and reuses it on a
    retry of that same intent, so a retry that reaches the server
    after the first call already issued the ticket gets the same
    ticket back instead of a second one. A new buy gets a new key.
    crypto.randomUUID is the source; the fallback only covers
    browsers old enough not to have it. */
export function newIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the fallback below.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** One buy at a time per ticket card. React's disabled flag only
    flips after a re-render, so two fast taps could both start a buy
    before the button knew. This guard flips synchronously. */
export class BuyGuard {
  private busy = false;
  /** True when this tap owns the buy; false when one is already running. */
  tryStart(): boolean {
    if (this.busy) return false;
    this.busy = true;
    return true;
  }
  finish(): void {
    this.busy = false;
  }
}

export type IssueTicket = (pay: { txId: string; network: string }) => void;

/** Pays on Tari first, then issues the ticket with the wallet's
    transaction id. A failed payment throws and no ticket is ever
    issued: an on-chain failure never becomes a silent app ticket.
    A cancelled or timed out payment never issues either: the
    wallet call throws on timeout, and when the caller cancelled
    while waiting, the check below stops the issue even if the
    wallet answers afterwards. */
export async function buyOnChainOrFail(args: {
  /** Full face price in TARI — never the discounted wallet price. */
  amount: number;
  componentAddress: string;
  payOnChain: (amount: number, componentAddress: string) => Promise<string>;
  issueTicket: IssueTicket;
  /** True when the member cancelled while the wallet was working. */
  cancelled?: () => boolean;
}): Promise<string> {
  const txId = await args.payOnChain(args.amount, args.componentAddress);
  if (args.cancelled?.()) {
    throw new Error("Payment cancelled. Nothing was bought.");
  }
  args.issueTicket({ txId, network: "esmeralda" });
  return txId;
}

/** Issues an app-record ticket only when the member explicitly
    chose one. The silent path that used to call this with no choice
    is gone: callers pass confirmed only from the "Buy an app ticket
    instead" button. */
export function buyAppTicket(args: {
  confirmed: boolean;
  issueTicket: IssueTicket;
}): void {
  if (!args.confirmed) {
    throw new Error(
      "An app ticket needs the member to choose it first. Nothing was issued.",
    );
  }
  args.issueTicket({ txId: "", network: "" });
}
