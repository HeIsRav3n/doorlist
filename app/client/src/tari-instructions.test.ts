// Run with `npm test` (vitest). The on-chain instructions must be
// exactly the JSON the wallet deserializes: CallFunction carries the
// template address as a bare-hex "address" field (not a "call"), and
// every argument is a { Literal: "<hex of its CBOR bytes>" }. The
// hex vectors below are hand-computed CBOR, checked against the
// official @tari-project/ootle SDK's encoders (string = CBOR text,
// integer/Amount = CBOR uint, component = tag 128 + 32 bytes,
// resource = tag 131 + 32 bytes), not against this file's own output.
import { describe, expect, test } from "vitest";
import {
  buildBuyTicketInstruction,
  buildCreateEventInstruction,
  buildDepositInstruction,
  buildPutLastOnWorkspace,
  buildWithdrawInstruction,
  literalAmount,
  literalComponentAddress,
  literalResourceAddress,
  literalString,
  literalUint,
  templateAddressHex,
  workspaceArg,
} from "./tari-instructions";

const TEMPLATE =
  "template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee";
const ACCOUNT = `component_${"2e".repeat(32)}`;

describe("CBOR literal encoders", () => {
  test("small integers are one CBOR byte", () => {
    expect(literalUint(10)).toEqual({ Literal: "0a" });
    expect(literalUint(0)).toEqual({ Literal: "00" });
    expect(literalUint(23)).toEqual({ Literal: "17" });
  });

  test("larger integers use the short CBOR forms", () => {
    expect(literalUint(2000)).toEqual({ Literal: "1907d0" });
    expect(literalUint(8000)).toEqual({ Literal: "191f40" });
    expect(literalUint(13490)).toEqual({ Literal: "1934b2" });
    expect(literalUint(13506)).toEqual({ Literal: "1934c2" });
    expect(literalUint(13500)).toEqual({ Literal: "1934bc" });
  });

  test("the 10 TARI price encodes as a CBOR uint", () => {
    expect(literalAmount("10000000")).toEqual({ Literal: "1a00989680" });
    expect(literalAmount(10000000n)).toEqual({ Literal: "1a00989680" });
  });

  test("strings encode as CBOR text", () => {
    expect(literalString("Doorlist Live Demo - First Door")).toEqual({
      Literal: "781f446f6f726c697374204c6976652044656d6f202d20466972737420446f6f72",
    });
  });

  test("addresses encode as tagged 32-byte strings", () => {
    expect(literalComponentAddress(ACCOUNT)).toEqual({
      Literal: `d8805820${"2e".repeat(32)}`,
    });
    expect(literalResourceAddress(`resource_${"01".repeat(32)}`)).toEqual({
      Literal: `d8835820${"01".repeat(32)}`,
    });
  });

  test("a wallet address where a component belongs is refused in plain words", () => {
    expect(() =>
      literalComponentAddress("otl_esm_1j0000000000000000000000000000000000000000000000000000000000"),
    ).toThrow(/wallet address/);
    expect(() => literalComponentAddress("component_short")).toThrow(/64 hex/);
  });

  test("template addresses strip to bare hex", () => {
    expect(templateAddressHex(TEMPLATE)).toBe(
      "f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee",
    );
  });

  test("workspace references keep the wallet's shape", () => {
    expect(workspaceArg(0)).toEqual({ Workspace: { id: 0, offset: null } });
    expect(workspaceArg(1)).toEqual({ Workspace: { id: 1, offset: null } });
  });
});

describe("create_event instruction", () => {
  test("builds the exact dry-run payload for the demo event", () => {
    const instruction = buildCreateEventInstruction({
      templateAddress: TEMPLATE,
      eventName: "Doorlist Live Demo - First Door",
      priceMicroTari: "10000000",
      capacity: 10,
      saleStartEpoch: 13400,
      saleEndEpoch: 13490,
      eventEpoch: 13506,
      refundDeadlineEpoch: 13500,
      organiserComponent: ACCOUNT,
      venueComponent: ACCOUNT,
      organiserBps: 8000,
      venueBps: 2000,
    });

    // The wallet's TransactionInput parse only accepts this shape:
    // CallFunction with an "address" field, never a "call" field.
    expect(instruction).toEqual({
      CallFunction: {
        address:
          "f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee",
        function: "create_event",
        args: [
          { Literal: "781f446f6f726c697374204c6976652044656d6f202d20466972737420446f6f72" },
          { Literal: "1a00989680" },
          { Literal: "0a" },
          { Literal: "193458" },
          { Literal: "1934b2" },
          { Literal: "1934c2" },
          { Literal: "1934bc" },
          { Literal: `d8805820${"2e".repeat(32)}` },
          { Literal: `d8805820${"2e".repeat(32)}` },
          { Literal: "191f40" },
          { Literal: "1907d0" },
        ],
      },
    });
    // No variant of the old shape may survive: no "call" key anywhere.
    expect(JSON.stringify(instruction)).not.toContain('"call"');
    // And no raw argument may survive: every arg is a Literal object.
    const args = (instruction.CallFunction as { args: unknown[] }).args;
    expect(args).toHaveLength(11);
    for (const arg of args) {
      expect(arg).toHaveProperty("Literal");
    }
  });

  test("refuses an otl_ organiser instead of sending a payload the wallet cannot read", () => {
    expect(() =>
      buildCreateEventInstruction({
        templateAddress: TEMPLATE,
        eventName: "Doorlist Live Demo - First Door",
        priceMicroTari: "10000000",
        capacity: 10,
        saleStartEpoch: 13400,
        saleEndEpoch: 13490,
        eventEpoch: 13506,
        refundDeadlineEpoch: 13500,
        organiserComponent:
          "otl_esm_1j0000000000000000000000000000000000000000000000000000000000",
        venueComponent: ACCOUNT,
        organiserBps: 8000,
        venueBps: 2000,
      }),
    ).toThrow(/wallet address/);
  });
});

describe("buy and withdraw instructions", () => {
  test("buy calls the component method with the workspace bucket", () => {
    expect(buildBuyTicketInstruction(ACCOUNT, 0)).toEqual({
      CallMethod: {
        call: { Address: ACCOUNT },
        method: "buy",
        args: [{ Workspace: { id: 0, offset: null } }],
      },
    });
  });

  test("put-last saves the previous output under the given key", () => {
    expect(buildPutLastOnWorkspace(1)).toEqual({
      PutLastInstructionOutputOnWorkspace: { key: 1 },
    });
    expect(buildPutLastOnWorkspace(2)).toEqual({
      PutLastInstructionOutputOnWorkspace: { key: 2 },
    });
  });

  test("deposit calls the account deposit method with the workspace bucket", () => {
    // Offset 0 is the ticket bucket of buy's (ticket, change) tuple.
    expect(buildDepositInstruction(ACCOUNT, 1, 0)).toEqual({
      CallMethod: {
        call: { Address: ACCOUNT },
        method: "deposit",
        args: [{ Workspace: { id: 1, offset: 0 } }],
      },
    });
    expect(buildDepositInstruction(ACCOUNT, 2, 0)).toEqual({
      CallMethod: {
        call: { Address: ACCOUNT },
        method: "deposit",
        args: [{ Workspace: { id: 2, offset: 0 } }],
      },
    });
  });

  test("deposit refuses an otl_ address instead of sending a bad payload", () => {
    expect(() => buildDepositInstruction("otl_wallet_address", 1, 0)).toThrow(
      /component address/,
    );
  });

  test("withdraw encodes resource and amount as literals, not raw strings", () => {
    expect(
      buildWithdrawInstruction(ACCOUNT, `resource_${"01".repeat(32)}`, "7500000"),
    ).toEqual({
      CallMethod: {
        call: { Address: ACCOUNT },
        method: "withdraw",
        args: [
          { Literal: `d8835820${"01".repeat(32)}` },
          { Literal: "1a007270e0" },
        ],
      },
    });
  });
});
