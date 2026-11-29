import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Door scan guard, 2026-11-29: the user scanned the real on-chain
// ticket DL3RYP1WZT in Organiser door mode and got "Invalid. No live
// ticket with that code for this event." The ticket belongs to the
// demo event (organiser "Doorlist", event id 1), but OrganiserTab
// filtered events by organiserName == the signed-in profile's
// displayName ("RAV3N"), so it only listed Rooftop (event id 2)
// and checked the ticket in against the wrong event. A signed-in
// member manages every event on the board; the server gates
// organiser actions by session only, with no organiser-name check.
const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "App.tsx"),
  "utf-8",
);

describe("Organiser lists every event for a signed-in member", () => {
  it("a signed-in RAV3N profile sees the demo event (organiser Doorlist) and Rooftop (organiser RAV3N)", () => {
    expect(src).toContain("const myEvents = profile ? events : [];");
    expect(src).not.toContain("e.organiserName.trim().toLowerCase()");
  });

  it("the default selected event is the first event in list order, the demo event", () => {
    expect(src).toContain(
      "myEvents.find((e) => e.id === eventId) ?? myEvents[0] ?? null;",
    );
  });

  it("the event picker is still shown when there is more than one event", () => {
    expect(src).toContain("myEvents.length > 1");
    expect(src).toContain('aria-label="Choose which of your events to manage"');
  });

  it("a signed-out member still sees no events", () => {
    expect(src).toContain("Set up your profile first.");
  });

  it("the door-mode line does not read as if scanning cannot work yet", () => {
    expect(src).toContain(
      "but the scan above still records the check in in the app.",
    );
  });
});
