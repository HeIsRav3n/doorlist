// Dry-run helpers for "Create demo event on chain".
//
// Why this file exists: on 2026-11-25 the wallet's own dry run
// (tari_signAndSubmitTransaction with dryRun: true) failed in the
// browser with "Could not reach the Tari indexer at
// https://ootle-indexer-a.tari.com. (Failed to fetch)", and on the next
// tap the request never settled at all, leaving the button stuck on
// "Creating on chain…" for over two minutes. Two separate defects:
//   1. No timeout anywhere around the wallet request, so a promise
//      that never settles leaves the button disabled forever.
//   2. An indexer-reachability failure in the wallet was treated the
//      same as a rejected transaction, so the member was blocked even
//      though the transaction itself was never judged — the real
//      submit through Sapient would still surface the chain's own
//      verdict, and nothing is sent until the member approves there.
//
// The fix: every wallet dry run runs under withTimeout, and a failure
// is classified. An indexer-unreachable failure lets the member
// continue without the dry run (Sapient still asks for approval
// first); a real rejection stops with its reason.

// Races a promise against a timer. The underlying work is not
// cancelled — a wallet request cannot be — but the caller stops
// waiting, so the UI can never stick on a spinner again.
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([
    promise.then(
      (value) => {
        if (timer !== null) clearTimeout(timer);
        return value;
      },
      (err) => {
        if (timer !== null) clearTimeout(timer);
        throw err;
      },
    ),
    timeout,
  ]);
}

export type DryRunFailure = "indexer-unreachable" | "rejected";

// The wallet could not reach the Tari indexer, so the dry run never
// judged the transaction at all. Everything else — a malformed
// instruction, a template assert, the member closing Sapient — is a
// real rejection and must stop the flow.
export function classifyDryRunError(e: unknown): DryRunFailure {
  const raw =
    e instanceof Error
      ? e.message
      : typeof e === "string"
        ? e
        : "";
  if (
    /could not reach the tari indexer/i.test(raw) ||
    /failed to fetch/i.test(raw) ||
    /network ?error/i.test(raw) ||
    /timed? ?out/i.test(raw) ||
    /abort/i.test(raw) ||
    /did not answer/i.test(raw)
  ) {
    return "indexer-unreachable";
  }
  return "rejected";
}
