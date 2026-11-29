import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Layman wording guard: the Discover and Live tabs speak plain
// English. These strings are what a first-time user actually reads,
// so a rewording that reintroduces the old jargon headings fails
// here on purpose. Code identifiers (getIndexerStatus, api names)
// and the profile's own wallet panel are out of scope and are not
// asserted on.
const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "App.tsx"),
  "utf-8",
);

describe("layman wording on Discover and Live", () => {
  it("Discover tells a first-time user what to do", () => {
    expect(src).toContain(
      "Pick an event, buy a ticket, show the code at the door.",
    );
    expect(src).toContain("Search for an event, a place, or an area");
  });

  it("every Discover event card has a plain Buy ticket / Sold out button", () => {
    expect(src).toContain("Buy ticket");
    expect(src).toContain("Sold out");
    expect(src).toContain("tickets left");
    expect(src).toContain("ticket");
  });

  it("Live opens with plain status lines, not jargon", () => {
    expect(src).toContain("Doorlist is live on Tari");
    expect(src).toContain("Demo event is on Tari");
    expect(src).toContain("Demo event is not on Tari yet");
    expect(src).toContain("Your wallet is connected");
    expect(src).toContain("Your wallet is not connected");
    expect(src).toContain("What&apos;s happening on Tari");
    // JSX writes the apostrophe as &apos; and wraps long lines, so
    // assert on the fragments as they appear in the source.
    expect(src).toContain("Tari&apos;s live record. It updates by itself.");
    expect(src).toContain("Paid tickets are real tickets on Tari");
  });

  it("the create button is plain words with a plain explainer", () => {
    expect(src).toContain("Put the demo event on Tari");
    expect(src).toContain("Putting it on Tari");
    expect(src).toContain("This puts the demo event on Tari.");
    expect(src).toContain("You approve it in your");
    expect(src).toContain(
      "Tari&apos;s record could not be reached just now",
    );
  });

  it("the old jargon headings and button are gone from Discover and Live", () => {
    expect(src).not.toContain("Network activity");
    expect(src).not.toContain("Create demo event on chain");
    expect(src).not.toContain("Doorlist template on Esmeralda");
    expect(src).not.toContain("Templates published on mainnet");
    expect(src).not.toContain("Live indexers");
    expect(src).not.toContain("On-chain event:");
    expect(src).not.toContain("Tickets bought through it settle on chain.");
  });

  it("a buy with an on-chain event and no linked wallet stops and asks first", () => {
    expect(src).toContain("Connect wallet and buy on Tari");
    expect(src).toContain("Buy an app ticket instead (not on Tari)");
    expect(src).toContain("This event is on Tari. How do you want to buy?");
  });

  it("on-chain tickets show the full price, not the wallet discount", () => {
    // The sentence wraps across source lines, so assert on the
    // fragment as it appears in the file.
    expect(src).toContain(
      "wallet discount does not apply to a ticket bought on",
    );
  });

  it("technical details live behind collapsed Details sections", () => {
    const detailsCount = (src.match(/<summary[^>]*>\s*Details\s*<\/summary>/g) ?? []).length;
    expect(detailsCount).toBeGreaterThanOrEqual(3);
  });

  it("the wallet discount upsell is hidden when the buy is on Tari", () => {
    expect(src).toContain("!walletEligible && !onChainBuy && type.priceTari > 0");
  });

  it("the old jargon and hyphenated copy is gone from visible text", () => {
    expect(src).not.toContain("On-chain check-in is not wired yet");
    expect(src).not.toContain("Check in on chain");
    expect(src).not.toContain("The Doorlist template is published on Esmeralda");
    expect(src).not.toContain("only become on-chain NFTs");
    expect(src).not.toContain("The wallet's dry run");
    expect(src).not.toContain("The dry run did not pass");
    expect(src).not.toContain("epoch {n.currentEpoch}");
    expect(src).not.toContain("ticket proof instruction");
    expect(src).toContain("Check in on Tari is not ready yet");
    expect(src).toContain("step {n.currentEpoch}");
    expect(src).toContain("Continue without the advance check");
  });

  it("the door checklist says both phones stay signed in now", () => {
    expect(src).toContain(
      "Your door phone and your own phone can both stay signed in now. Sign the door phone in once and it stays signed in.",
    );
    expect(src).not.toContain("Only one phone stays signed in at a time");
    expect(src).not.toContain("Anyone signed in as you on a second phone can scan tickets in.");
  });
});
