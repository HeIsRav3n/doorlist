import { describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BuyGuard,
  buyAppTicket,
  buyOnChainOrFail,
  decideBuyPath,
  newIdempotencyKey,
  onChainTicketPrice,
} from "./buy-ticket";

describe("decideBuyPath", () => {
  test("a linked wallet with an on-chain event buys on Tari", () => {
    expect(
      decideBuyPath({
        walletLinked: true,
        componentAddress: "component_" + "a".repeat(64),
        paymentAddress: "otl_wallet",
        priceTari: 10,
      }),
    ).toBe("on-chain");
  });

  test("a linked wallet with no on-chain event pays by wallet transfer", () => {
    expect(
      decideBuyPath({
        walletLinked: true,
        componentAddress: "",
        paymentAddress: "otl_wallet",
        priceTari: 10,
      }),
    ).toBe("wallet-transfer");
  });

  test("a linked wallet with no event and no payment address is an app record", () => {
    expect(
      decideBuyPath({
        walletLinked: true,
        componentAddress: "",
        paymentAddress: "",
        priceTari: 10,
      }),
    ).toBe("app-record-only");
  });

  test("an on-chain event with no linked wallet stops and asks, never a silent app ticket", () => {
    expect(
      decideBuyPath({
        walletLinked: false,
        componentAddress: "component_" + "a".repeat(64),
        paymentAddress: "otl_wallet",
        priceTari: 10,
      }),
    ).toBe("app-record-choice");
  });

  test("no wallet and no on-chain event is an app record", () => {
    expect(
      decideBuyPath({
        walletLinked: false,
        componentAddress: "",
        paymentAddress: "otl_wallet",
        priceTari: 10,
      }),
    ).toBe("app-record-only");
  });

  test("a free ticket is always an app record, even with a wallet and an event", () => {
    expect(
      decideBuyPath({
        walletLinked: true,
        componentAddress: "component_" + "a".repeat(64),
        paymentAddress: "otl_wallet",
        priceTari: 0,
      }),
    ).toBe("app-record-only");
  });
});

describe("onChainTicketPrice", () => {
  test("an on-chain ticket costs the full face price, never the discounted wallet price", () => {
    expect(onChainTicketPrice(10)).toBe(10);
    expect(onChainTicketPrice(40)).toBe(40);
    // The template refuses anything under the price fixed at creation,
    // so 7.5 must never be the amount sent for a 10 TARI event.
    expect(onChainTicketPrice(10)).not.toBe(7.5);
  });
});

describe("BuyGuard", () => {
  test("a second tap while a buy is running is refused", () => {
    const guard = new BuyGuard();
    expect(guard.tryStart()).toBe(true);
    expect(guard.tryStart()).toBe(false);
    expect(guard.tryStart()).toBe(false);
    guard.finish();
    expect(guard.tryStart()).toBe(true);
  });
});

describe("buyOnChainOrFail", () => {
  test("a paid on-chain buy issues one ticket with the wallet transaction id", async () => {
    const issueTicket = vi.fn();
    const txId = await buyOnChainOrFail({
      amount: 10,
      componentAddress: "component_" + "a".repeat(64),
      payOnChain: async (amount) => {
        expect(amount).toBe(10);
        return "tx_onchain_1";
      },
      issueTicket,
    });
    expect(txId).toBe("tx_onchain_1");
    expect(issueTicket).toHaveBeenCalledTimes(1);
    expect(issueTicket).toHaveBeenCalledWith({
      txId: "tx_onchain_1",
      network: "esmeralda",
    });
  });

  test("a cancelled on-chain payment issues no ticket, even if the wallet answers afterwards", async () => {
    const issueTicket = vi.fn();
    await expect(
      buyOnChainOrFail({
        amount: 10,
        componentAddress: "component_" + "a".repeat(64),
        payOnChain: async () => "tx_onchain_1",
        issueTicket,
        cancelled: () => true,
      }),
    ).rejects.toThrow("Payment cancelled");
    expect(issueTicket).not.toHaveBeenCalled();
  });

  test("a failed on-chain payment issues no ticket at all", async () => {
    const issueTicket = vi.fn();
    await expect(
      buyOnChainOrFail({
        amount: 10,
        componentAddress: "component_" + "a".repeat(64),
        payOnChain: async () => {
          throw new Error("Insufficient payment");
        },
        issueTicket,
      }),
    ).rejects.toThrow("Insufficient payment");
    expect(issueTicket).not.toHaveBeenCalled();
  });
});

describe("buyAppTicket", () => {
  test("an app ticket without an explicit choice is refused and nothing is issued", () => {
    const issueTicket = vi.fn();
    expect(() =>
      buyAppTicket({ confirmed: false, issueTicket }),
    ).toThrow("choose it first");
    expect(issueTicket).not.toHaveBeenCalled();
  });

  test("an explicitly chosen app ticket is issued with no payment reference", () => {
    const issueTicket = vi.fn();
    buyAppTicket({ confirmed: true, issueTicket });
    expect(issueTicket).toHaveBeenCalledTimes(1);
    expect(issueTicket).toHaveBeenCalledWith({ txId: "", network: "" });
  });
});

describe("newIdempotencyKey", () => {
  test("makes a fresh UUID-shaped key each time", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(b).not.toBe(a);
  });

  test("the ticket card keeps one key per buy intent and clears it on success", () => {
    // Source guard: the key is made once when a buy starts, read by
    // the buy mutation, and cleared only when the buy succeeds, so a
    // retry of the same intent reuses it and a new buy gets a new one.
    const dir = dirname(fileURLToPath(import.meta.url));
    const app = readFileSync(join(dir, "App.tsx"), "utf-8");
    expect(app).toContain("const buyKeyRef = useRef<string | null>(null);");
    expect(app).toContain("buyKeyRef.current = newIdempotencyKey();");
    expect(app).toContain("idempotencyKey: buyKeyRef.current ?? \"\",");
    expect(app).toContain("buyKeyRef.current = null;");
    // The key is minted at every buy entry point, including the
    // stop-and-ask app ticket button, not only the main Buy button.
    expect(app.match(/ensureBuyKey\(\);/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
