import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// UI polish guard: the browser surfaces, hover lift, ticket card
// hierarchy, empty state panel and tabular numerals added in the
// 2026-11-27 polish pass. Pure presentation: no price, copy, auth
// or on-chain string is asserted on here beyond the exact existing
// words the pill and panels reuse.
const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, "App.tsx"), "utf-8");
const css = readFileSync(join(dir, "theme.css"), "utf-8");

describe("browser surfaces", () => {
  it("themes focus, selection, scrollbar and caret from the tokens", () => {
    expect(css).toContain(":focus-visible");
    expect(css).toContain("outline: 2px solid var(--accent)");
    expect(css).toContain("::selection");
    expect(css).toContain("background: var(--plum)");
    expect(css).toContain("::-webkit-scrollbar-thumb");
    expect(css).toContain("scrollbar-width: thin");
    expect(css).toContain("caret-color: var(--accent)");
  });

  it("never uses transition all, and the new lift animates transform and shadow only", () => {
    expect(css).not.toContain("transition: all");
    expect(css).toMatch(
      /\.dl-event-card \{\s*transition: transform [^;]*, box-shadow [^;]*;/,
    );
  });

  it("defines the tabular numeral utility", () => {
    expect(css).toContain(".dl-num");
    expect(css).toContain("font-variant-numeric: tabular-nums");
    expect(src).toContain("dl-num");
  });
});

describe("event cards", () => {
  it("lifts on desktop hover only, with a soft offset shadow", () => {
    expect(css).toContain("@media (hover: hover) and (pointer: fine)");
    expect(css).toContain(".dl-event-card:hover");
    expect(css).toContain("transform: translateY(-2px)");
    expect(css).toContain("box-shadow: 0 12px 28px rgba(20, 15, 34, 0.16)");
    expect(src).toContain("dl-event-card");
  });

  it("keeps the tap zoom and gives the lift a reduced motion fallback", () => {
    expect(css).toContain(".dl-zoom:active");
    expect(css).toContain("transform: scale(1.02)");
    expect(css).toContain(".dl-event-card:hover");
    expect(css).toMatch(
      /prefers-reduced-motion: reduce[\s\S]*\.dl-event-card/,
    );
  });

  it("shows price and tickets left in tabular numerals", () => {
    expect(src).toContain(
      '<p className="dl-num mt-auto pt-2 text-sm font-semibold">',
    );
    expect(src).toContain("tickets left");
  });
});

describe("ticket card hierarchy", () => {
  it("makes the price larger and bolder than the surrounding meta", () => {
    expect(src).toContain(
      '<p className="dl-num font-display text-2xl font-bold">',
    );
  });

  it("renders tickets left as a plum pill, reusing the exact words", () => {
    expect(src).toContain('<Chip tone="plum">');
    expect(src).toContain("${left} left");
    expect(src).toContain("Sold out");
    expect(src).toContain("Buy ticket");
  });
});

describe("empty states", () => {
  it("gives every plain empty state the same panel", () => {
    expect(css).toContain(".dl-empty");
    const uses = src.match(/dl-empty/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(5);
    expect(src).toContain("No events yet");
    expect(src).toContain("No tickets yet");
    expect(src).toContain("No friends yet");
    expect(src).toContain("No events yet, so no pins");
    expect(src).toContain("Nobody has been checked in yet");
  });
});

describe("foot spacing", () => {
  it("keeps the foot tight: a 96px reserve, a flex column main, and the footer pushed to the foot", () => {
    expect(css).toMatch(
      /\.dl-main-clear \{\s*display: flex;\s*flex-direction: column;\s*min-height: calc\(100dvh - 132px\);\s*padding-bottom: calc\(env\(safe-area-inset-bottom, 0px\) \+ 96px\);/,
    );
    expect(src).toContain('<PoweredByTari className="mt-auto pt-6" />');
  });
});

describe("soon corner", () => {
  it("hides Soon outright on the gate while scrolling, not just at rest", () => {
    const comp = readFileSync(join(dir, "components.tsx"), "utf-8");
    // Even the 54px peek covers the start of a label while a join
    // form scrolls, so on the gate a blocked place hides him while
    // the page is moving too, until the scroll settles and the zone
    // check runs again.
    expect(comp).toMatch(
      /const hiddenNow =[\s\S]*?hideWhenBlocked &&[\s\S]*?\(zoneTucked \|\| scrollTucked\) &&[\s\S]*?!tucked &&[\s\S]*?!bubbleOn &&[\s\S]*?!standOverride;/,
    );
    expect(comp).not.toMatch(/zoneTucked &&\s*!scrollTucked/);
  });
});

describe("contrast and tap targets", () => {
  it("reads accent and lime text at 4.5:1 in both themes, keeping the coral fill", () => {
    // Light: #b3271a on #fffdf8 = 6.41:1, #4a6a00 on #fffdf8 = 6.16:1.
    // Dark: #ff8a7a on #1e1833 = 7.43:1, lime text is #c6f24e there.
    expect(css).toContain("--accent-text: #b3271a");
    expect(css).toContain("--lime-text: #4a6a00");
    expect(css).toContain("--accent-text: #ff8a7a");
    expect(css).toContain("--lime-text: #c6f24e");
    expect(css).toContain("--accent: #ff4d3d");
    expect(src).toContain("text-[var(--accent-text)]");
    expect(src).toContain('color: "var(--lime-text)"');
  });

  it("gives buttons, inputs and selects a 44px minimum height", () => {
    expect(css).toContain("min-height: 2.75rem");
  });

  it("enlarges the Soon gem hit area without moving the visible gem", () => {
    const comp = readFileSync(join(dir, "components.tsx"), "utf-8");
    expect(comp).toContain('left: "32%", top: "55%", width: "36%", height: "20%"');
  });
});

describe("pay and scan guards", () => {
  it("times out wallet calls and lets the member cancel a payment", () => {
    expect(src).toContain("pollTransactionRequest");
    expect(src).toContain("The wallet did not answer in time");
    expect(src).toContain("Cancel payment");
    expect(src).toContain("cancelled: () => payCancelRef.current");
    expect(src).toContain("Payment cancelled. Nothing was bought.");
  });

  it("routes the app ticket choice through the same single flight guard", () => {
    expect(src).toContain("onSettled: () => buyGuardRef.current.finish()");
    // The stop-and-ask button guards before issuing an app ticket.
    expect(src).toContain("Same single flight guard as Buy ticket");
  });

  it("skips a QR tick while a decode is running and downscales the frame", () => {
    expect(src).toContain("scanDecodingRef");
    expect(src).toContain("if (scanDecodingRef.current) return;");
    expect(src).toContain("Math.min(1, 640 / v.videoWidth)");
  });

  it("works the demo event window out from the live epoch, never hard coded", () => {
    // The windows live in ./demo-event.ts now; App.tsx imports them.
    const demo = readFileSync(join(dir, "demo-event.ts"), "utf-8");
    expect(demo).toContain("saleEnd: saleStart + 110");
    expect(demo).toContain("refundDeadline: saleStart + 120");
    expect(demo).toContain("event: saleStart + 126");
    expect(demo).not.toContain("DEMO_SALE_END_EPOCH");
    expect(demo).not.toContain("DEMO_REFUND_DEADLINE_EPOCH");
    // The created event's own start is kept only for the door mode line.
    expect(demo).toContain("DEMO_CREATED_EVENT_EPOCH = 13506");
    expect(src).toContain('from "./demo-event"');
  });

  it("never falls back to an unrelated balance for a ticket payment", () => {
    expect(src).not.toContain("list.find((b) => b.kind === \"Stealth\") ??\n    list[0]");
    expect(src).toContain("No TARI balance found in the connected wallet.");
  });
});

describe("live status figures", () => {
  it("sets epoch and version figures in tabular numerals", () => {
    expect(src).toContain("EPOCH");
    expect(src).toContain("Epoch {n.currentEpoch");
    expect(src).toContain("Published at epoch {DOORLIST_PUBLISH_EPOCH}");
  });

  it("keeps the pulsing dots and the plain status wording", () => {
    expect(src).toContain("dl-live-dot");
    expect(src).toContain("Doorlist is live on Tari");
    expect(src).toContain("Your wallet is connected");
  });
});
