import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEMO_CREATED_EVENT_EPOCH,
  demoEpochWindow,
  freshDemoEpochWindow,
  readDemoEventEpoch,
} from "./demo-event";

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, "App.tsx"), "utf-8");

describe("demo event windows", () => {
  it("keeps the long window for a first create", () => {
    const w = demoEpochWindow(13400);
    expect(w.saleEnd).toBe(13510);
    expect(w.refundDeadline).toBe(13520);
    expect(w.event).toBe(13526);
    expect(w.saleEnd).toBeLessThanOrEqual(w.event);
  });

  it("gives a fresh create a short window: sale ends live + 12, event live + 14", () => {
    // At the live epoch of the failed buy (13497) the short window
    // is sale end 13509, refund 13510, event 13511: open now, and
    // the sale no longer ends before the event starts.
    const w = freshDemoEpochWindow(13497);
    expect(w.saleEnd).toBe(13509);
    expect(w.refundDeadline).toBe(13510);
    expect(w.event).toBe(13511);
    expect(w.saleEnd).toBeLessThanOrEqual(w.event);
    expect(w.saleEnd).toBeGreaterThan(13497);
  });

  it("falls back to the first event's start before any create on this device", () => {
    expect(DEMO_CREATED_EVENT_EPOCH).toBe(13506);
    // No window/localStorage in the node test runner, so the read
    // falls back to the first event's start.
    expect(readDemoEventEpoch()).toBe(13506);
  });
});

describe("fresh demo event button", () => {
  it("renders when a component address is already saved", () => {
    expect(src).toContain("Put a fresh demo event on Tari");
    expect(src).toContain(
      "walletConnected && componentAddress && (",
    );
    expect(src).toContain("createDemoEvent(false, true)");
    // The plain line under the button, exact words.
    expect(src).toContain("The first demo event");
    expect(src).toContain("sale has ended, so no more tickets");
    expect(src).toContain("can be bought on Tari from it. This puts a fresh one on Tari");
    expect(src).toContain("with a sale that is open now.");
    // The fresh create reuses the same machinery and overwrites
    // the saved component, and door mode reads the fresh start.
    expect(src).toContain("freshDemoEpochWindow(saleStart)");
    expect(src).toContain("recordDemoEventEpoch(window.event)");
    expect(src).toContain("readDemoEventEpoch()");
  });

  it("buys against the saved config component, never the old one", () => {
    expect(src).not.toContain("component_8efa87085e3d61a468b5dc96ea79edfde7e0f3379dfbb859b0fba3bfe7e35cde");
    expect(src).toContain(
      "const componentAddress = configQ.data?.config?.componentAddress ?? \"\";",
    );
  });

  it("keeps the first-create button for when nothing is saved yet", () => {
    expect(src).toContain("Put the demo event on Tari");
    expect(src).toContain("walletConnected && !componentAddress && (");
    expect(src).toContain("demoEpochWindow(saleStart)");
  });
});
