/* The demo event's sale windows, worked out from the live
   Esmeralda epoch at create time. Nothing here is hard coded to
   one epoch: a create run at any live epoch gets a window in the
   future.

   The first demo event was created on 2026-11-25 with the long
   window below: the sale ends 110 steps after the sale starts,
   refunds close 120 steps after, and the event itself starts 126
   steps after. That window is what left the sale closed about 16
   hours before the event starts: the sale ended at epoch 13490
   while the event starts at 13506, so a buy after 13490 is refused
   by the template with "Sale has ended" (live tx
   156f7d2232df05a0918c5211e6c0c7fb8826384b3696215962875a55b7f6eac7,
   epoch 13497, fee 2644 uT, no ticket issued).

   A fresh demo event uses the short window instead: the sale ends
   12 steps after the sale starts, refunds close 13 steps after,
   and the event starts 14 steps after, about a 12-hour buy window
   and an event start about 14 hours out. The long window stays
   for a first create. */

/* The demo event already created on chain starts at epoch 13506.
   That one number is the created event's own start, kept only so
   door mode can say whether it has started yet. It is not a window
   for a new create. */
export const DEMO_CREATED_EVENT_EPOCH = 13506;

export function demoEpochWindow(saleStart: number): {
  saleEnd: number;
  refundDeadline: number;
  event: number;
} {
  return {
    saleEnd: saleStart + 110,
    refundDeadline: saleStart + 120,
    event: saleStart + 126,
  };
}

export function freshDemoEpochWindow(saleStart: number): {
  saleEnd: number;
  refundDeadline: number;
  event: number;
} {
  return {
    saleEnd: saleStart + 12,
    refundDeadline: saleStart + 13,
    event: saleStart + 14,
  };
}

/* The start epoch of the demo event currently on Tari, for the
   door mode line. The saved Tari config holds the component
   address but no start epoch, so the epoch of the event this
   device last put on Tari is kept on the device alongside it.
   Before any create on this device, the first event's own start
   (13506) is the answer. A fresh event overwrites it. */
const DEMO_EVENT_EPOCH_KEY = "doorlist.demoEventEpoch";

export function recordDemoEventEpoch(eventEpoch: number): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      DEMO_EVENT_EPOCH_KEY,
      JSON.stringify({ eventEpoch }),
    );
  } catch {
    // A device that cannot store it still creates fine; door mode
    // falls back to the first event's start below.
  }
}

export function readDemoEventEpoch(): number {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return DEMO_CREATED_EVENT_EPOCH;
    }
    const raw = window.localStorage.getItem(DEMO_EVENT_EPOCH_KEY);
    if (!raw) return DEMO_CREATED_EVENT_EPOCH;
    const parsed = JSON.parse(raw) as { eventEpoch?: unknown };
    return typeof parsed.eventEpoch === "number"
      ? parsed.eventEpoch
      : DEMO_CREATED_EVENT_EPOCH;
  } catch {
    return DEMO_CREATED_EVENT_EPOCH;
  }
}
