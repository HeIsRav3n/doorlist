// On-chain buy verification tests (security fix chain 2026-11-29, H1).
// The fixture is the REAL first on-chain demo buy, tx
// f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5,
// fetched from the Esmeralda indexer and frozen here: its
// execution_result (base64 CBOR) is public chain data, not a secret.
// The verifier must accept it for the fresh demo component at the 10
// TARI face price, and refuse the same bytes for any other component,
// any higher price, or any non-Commit decision.
import { describe, expect, test } from "vitest";
import {
  inspectBuyExecution,
  tariToMicroTari,
  verifyBuyTransaction,
} from "../tari-result";

import { DEMO_COMPONENT, DEMO_EXECUTION_RESULT } from "./demo-buy-fixture";

// The superseded first component (used to prove the verifier binds
// the payment to the event's own component, not just any component).
const OTHER_COMPONENT =
  "component_8efa87085e3d61a468b5dc96ea79edfde7e0f3379dfbb859b0fba3bfe7e35cde";

function stubFetch(decision: string, executionResult: string) {
  return (async () =>
    new Response(
      JSON.stringify({
        result: { Finalized: { final_decision: decision, execution_result: executionResult } },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as unknown as typeof fetch;
}

describe("on-chain buy verification (H1)", () => {
  test("the real demo buy inspects as a 10 TARI buy on the fresh component", () => {
    const { componentSeen, paidMicroTari } = inspectBuyExecution(
      DEMO_EXECUTION_RESULT,
      DEMO_COMPONENT,
    );
    expect(componentSeen).toBe(true);
    expect(paidMicroTari).toBe(10_000_000);
    expect(tariToMicroTari(10)).toBe(10_000_000);
  });

  test("the same bytes do not match a different component", () => {
    const { componentSeen, paidMicroTari } = inspectBuyExecution(
      DEMO_EXECUTION_RESULT,
      OTHER_COMPONENT,
    );
    expect(componentSeen).toBe(false);
    expect(paidMicroTari).toBe(10_000_000);
  });

  test("verifyBuyTransaction accepts the real demo buy at face price", async () => {
    const res = await verifyBuyTransaction({
      txId: "f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5",
      network: "esmeralda",
      componentAddress: DEMO_COMPONENT,
      minPriceTari: 10,
      fetchImpl: stubFetch("Commit", DEMO_EXECUTION_RESULT),
    });
    expect(res.paidMicroTari).toBe(10_000_000);
  });

  test("a price above what was paid is refused", async () => {
    await expect(
      verifyBuyTransaction({
        txId: "f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5",
        network: "esmeralda",
        componentAddress: DEMO_COMPONENT,
        minPriceTari: 11,
        fetchImpl: stubFetch("Commit", DEMO_EXECUTION_RESULT),
      }),
    ).rejects.toThrow("less than the ticket price");
  });

  test("a buy on another component is refused", async () => {
    await expect(
      verifyBuyTransaction({
        txId: "f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5",
        network: "esmeralda",
        componentAddress: OTHER_COMPONENT,
        minPriceTari: 10,
        fetchImpl: stubFetch("Commit", DEMO_EXECUTION_RESULT),
      }),
    ).rejects.toThrow("not for this event");
  });

  test("a non-Commit decision is refused", async () => {
    await expect(
      verifyBuyTransaction({
        txId: "f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5",
        network: "esmeralda",
        componentAddress: DEMO_COMPONENT,
        minPriceTari: 10,
        fetchImpl: stubFetch("Reject", DEMO_EXECUTION_RESULT),
      }),
    ).rejects.toThrow("did not commit");
  });

  test("a missing result is refused", async () => {
    const fetch404 = (async () =>
      new Response("not found", { status: 404 })) as unknown as typeof fetch;
    await expect(
      verifyBuyTransaction({
        txId: "0000000000000000000000000000000000000000000000000000000000000000",
        network: "esmeralda",
        componentAddress: DEMO_COMPONENT,
        minPriceTari: 10,
        fetchImpl: fetch404,
      }),
    ).rejects.toThrow("could not be found on Tari");
  });
});
