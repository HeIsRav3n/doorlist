import { describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BuyGuard,
  buyAppTicket,
  buyOnChainOrFail,
  decideBuyPath,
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

describe("on-chain buy deposits the ticket bucket", () => {
  // Source guard: buy returns (ticket, change) and a bucket left on
  // the workspace fails the whole transaction with DanglingResources
  // — the live buy on 2026-11-29 (tx f9fcec43…) died exactly that
  // way. Both buy paths must save buy's output and deposit offset 0,
  // the ticket, into the buyer's account. The change bucket (offset
  // 1) is empty at the exact face price and must never be deposited.
  const appSrc = () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    return readFileSync(join(dir, "App.tsx"), "utf-8");
  };

  test("plain path: withdraw, put-last 0, buy, put-last 1, deposit workspace 1 offset 0", () => {
    const app = appSrc();
    const plain = app.slice(app.indexOf("const submitted = await runTransactionRequest(p, {\n    kind: \"instructions\""));
    expect(plain).toContain("buildWithdrawInstruction(account, tari.resourceAddress, rawAmount),");
    expect(plain).toContain("buildPutLastOnWorkspace(0),");
    expect(plain).toContain("buildBuyTicketInstruction(componentAddress, 0),");
    expect(plain).toContain("buildPutLastOnWorkspace(1),");
    expect(plain).toContain("buildDepositInstruction(account, 1, 0),");
  });

  test("stealth path: buy, put-last 2, deposit workspace 2 offset 0, account registered", () => {
    const app = appSrc();
    const stealth = app.slice(app.indexOf("kind: \"withdrawStealthAndExecute\""));
    expect(stealth).toContain("buildBuyTicketInstruction(componentAddress, 0),");
    expect(stealth).toContain("buildPutLastOnWorkspace(2),");
    expect(stealth).toContain("buildDepositInstruction(account, 2, 0),");
    expect(stealth).toContain("relatedComponents: [componentAddress, account],");
  });

  test("no deposit of the change bucket (offset 1) anywhere in the buy flow", () => {
    const app = appSrc();
    expect(app).not.toContain("buildDepositInstruction(account, 1, 1)");
    expect(app).not.toContain("buildDepositInstruction(account, 2, 1)");
  });
});

describe("server-issued buy intents", () => {
  // Security fix chain 2026-11-29 (M2): the idempotency key is issued
  // by the SERVER (startBuyIntent), never made up on the client — a
  // client-chosen key used to be a bearer credential anyone could
  // replay. The ticket card asks the server for one when a buy
  // starts, reads it through the buy mutation, and clears it only
  // when the buy succeeds, so a retry of the same intent reuses it
  // and a new buy gets a new one.
  test("the ticket card asks the server for an intent key and clears it on success", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const app = readFileSync(join(dir, "App.tsx"), "utf-8");
    expect(app).toContain("const buyKeyRef = useRef<string | null>(null);");
    expect(app).toContain("api.startBuyIntent({");
    expect(app).toContain("buyKeyRef.current = intent.idempotencyKey;");
    expect(app).toContain("idempotencyKey: buyKeyRef.current ?? \"\",");
    expect(app).toContain("buyKeyRef.current = null;");
    // The key is minted at every buy entry point, including the
    // stop-and-ask app ticket button, not only the main Buy button.
    expect(app.match(/ensureBuyIntent\(\)/g)?.length).toBeGreaterThanOrEqual(3);
    // No client-made key anywhere in the buy flow.
    expect(app).not.toContain("newIdempotencyKey");
  });
});
