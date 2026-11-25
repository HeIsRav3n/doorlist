// Server pre-flight for "Create demo event on chain" (dryRunCreateEvent).
// The wallet's own dry run needs the wallet's signature to seal the
// transaction, so the server cannot run a full execution dry run. This
// action checks everything checkable without the wallet: the Esmeralda
// indexer answers, the template is published there, the account
// component exists there, the sale window is open, and the instruction
// is in the wallet's shape. Run with `npm test` (vitest).
import { afterEach, describe, expect, test, vi } from "vitest";
import { actions, validateCreateEventInstruction } from "../actions-ported";
import { buildCreateEventInstruction } from "../../client/src/tari-instructions";

const TEMPLATE =
  "template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee";
const ACCOUNT =
  "component_2edfe56c50c88c25e8aa82751c246401a722cba76e46760ab8a182bddd50c984";

function validArgs() {
  return {
    templateAddress: TEMPLATE,
    accountComponent: ACCOUNT,
    saleStartEpoch: 13401,
    saleEndEpoch: 13490,
    eventEpoch: 13506,
    refundDeadlineEpoch: 13500,
    maxFee: "500000",
    instructions: [
      buildCreateEventInstruction({
        templateAddress: TEMPLATE,
        eventName: "Doorlist Live Demo - First Door",
        priceMicroTari: "10000000",
        capacity: 10,
        saleStartEpoch: 13401,
        saleEndEpoch: 13490,
        eventEpoch: 13506,
        refundDeadlineEpoch: 13500,
        organiserComponent: ACCOUNT,
        venueComponent: ACCOUNT,
        organiserBps: 8000,
        venueBps: 2000,
      }),
    ],
  };
}

function stubIndexer(opts: {
  epoch?: number;
  templateStatus?: number;
  accountStatus?: number;
  throwOn?: "info" | "template" | "account" | null;
} = {}) {
  const epoch = opts.epoch ?? 13401;
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/info")) {
      if (opts.throwOn === "info") throw new Error("fetch failed");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          version: "0.56.0",
          network: "esmeralda",
          network_byte: 38,
          current_epoch: epoch,
        }),
      };
    }
    if (url.includes("/templates/")) {
      if (opts.throwOn === "template") throw new Error("fetch failed");
      // The real indexer takes the bare 64-hex address: a prefixed
      // template_ address answers 400, which is how the live check
      // caught the first version of this code.
      if (url.includes("/templates/template_")) {
        return { ok: false, status: 400, text: async () => "" };
      }
      return {
        ok: (opts.templateStatus ?? 200) === 200,
        status: opts.templateStatus ?? 200,
        text: async () => "",
      };
    }
    if (url.includes("/substates/")) {
      if (opts.throwOn === "account") throw new Error("fetch failed");
      return {
        ok: (opts.accountStatus ?? 200) === 200,
        status: opts.accountStatus ?? 200,
        text: async () => "",
      };
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("validateCreateEventInstruction", () => {
  test("the builder's exact demo instruction is valid", () => {
    const instruction = validArgs().instructions[0];
    expect(validateCreateEventInstruction(instruction, TEMPLATE)).toBeNull();
  });

  test("a raw string argument is refused with a named reason", () => {
    const good = validArgs().instructions[0] as {
      CallFunction: { args: unknown[] };
    };
    const args = [...good.CallFunction.args];
    args[0] = "Doorlist Live Demo - First Door";
    const bad = {
      CallFunction: { ...good.CallFunction, args },
    };
    const reason = validateCreateEventInstruction(bad, TEMPLATE);
    expect(reason).toMatch(/argument 1 is not a CBOR/);
  });

  test("a wrong template address is refused", () => {
    const instruction = validArgs().instructions[0];
    expect(
      validateCreateEventInstruction(
        instruction,
        "template_" + "0".repeat(64),
      ),
    ).toMatch(/bare 64-hex address/);
  });

  test("the wrong number of arguments is refused", () => {
    const instruction = validArgs().instructions[0] as {
      CallFunction: { args: unknown[] };
    };
    const short = {
      CallFunction: { ...instruction.CallFunction, args: instruction.CallFunction.args.slice(0, 5) },
    };
    expect(validateCreateEventInstruction(short, TEMPLATE)).toMatch(
      /5 entries, expected 11/,
    );
  });

  test("a non-CallFunction instruction is refused", () => {
    expect(
      validateCreateEventInstruction({ CallMethod: {} }, TEMPLATE),
    ).toMatch(/not a CallFunction/);
  });
});

describe("dryRunCreateEvent handler", () => {
  test("passes when the indexer, template and account all answer", async () => {
    stubIndexer();
    const result = await actions.dryRunCreateEvent.handler(
      null as never,
      validArgs(),
      {} as never,
    );
    expect(result.passed).toBe(true);
    expect(result.currentEpoch).toBe(13401);
  });

  test("fails cleanly when the indexer cannot be reached", async () => {
    stubIndexer({ throwOn: "info" });
    const result = await actions.dryRunCreateEvent.handler(
      null as never,
      validArgs(),
      {} as never,
    );
    expect(result.passed).toBe(false);
    expect(result.reason).toMatch(/could not reach the Esmeralda indexer/i);
  });

  test("fails cleanly when the template is not on Esmeralda", async () => {
    stubIndexer({ templateStatus: 404 });
    const result = await actions.dryRunCreateEvent.handler(
      null as never,
      validArgs(),
      {} as never,
    );
    expect(result.passed).toBe(false);
    expect(result.reason).toMatch(/was not found on the Esmeralda indexer/);
  });

  test("fails cleanly when the account component is not on Esmeralda", async () => {
    stubIndexer({ accountStatus: 404 });
    const result = await actions.dryRunCreateEvent.handler(
      null as never,
      validArgs(),
      {} as never,
    );
    expect(result.passed).toBe(false);
    expect(result.reason).toMatch(/was not found on the Esmeralda indexer/);
  });

  test("fails when the sale window has already closed", async () => {
    stubIndexer({ epoch: 13500 });
    const result = await actions.dryRunCreateEvent.handler(
      null as never,
      validArgs(),
      {} as never,
    );
    expect(result.passed).toBe(false);
    expect(result.reason).toMatch(/past this demo event's sale end/);
    expect(result.currentEpoch).toBe(13500);
  });

  test("fails when the instruction shape is wrong, before any fetch", async () => {
    const fetchMock = stubIndexer();
    const args = validArgs();
    (args.instructions[0] as { CallFunction: { args: unknown[] } }).CallFunction.args[0] =
      "Doorlist Live Demo - First Door";
    const result = await actions.dryRunCreateEvent.handler(
      null as never,
      args,
      {} as never,
    );
    expect(result.passed).toBe(false);
    expect(result.reason).toMatch(/not in the shape the wallet reads/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("the input schema rejects a malformed template address", () => {
    const parsed = actions.dryRunCreateEvent.input.safeParse({
      ...validArgs(),
      templateAddress: "not-a-template",
    });
    expect(parsed.success).toBe(false);
  });

  test("the input schema rejects a malformed account component", () => {
    const parsed = actions.dryRunCreateEvent.input.safeParse({
      ...validArgs(),
      accountComponent: "otl_esm_1abc",
    });
    expect(parsed.success).toBe(false);
  });
});
