// Builds Tari Ootle transaction instructions in exactly the JSON shape
// the wallet deserializes. No new dependency: the CBOR here is a small
// hand encoder for the handful of value types a Doorlist call needs.
//
// Why this file exists: on 2026-11-25 the "Create demo event on chain"
// dry run failed before anything was submitted with
// "JSON deserialization failed: data did not match any variant of
// untagged enum TransactionInput". The wallet builds an unsigned
// transaction from the instructions and parses it with the ootle-wasm
// TransactionInput type (an unsigned or unsealed transaction whose
// instructions are tari_ootle_transaction::Instruction values). That
// parse is untagged, so a bad instruction fails the whole transaction
// with that one generic message, naming neither field nor reason.
//
// The old code sent two things that type cannot read:
//   1. CallFunction as { call: { Address: tpl }, function, args }.
//      The real variant is { address, function, args }: the template
//      address is a bare 64-hex field named "address", not a
//      ComponentReference named "call". (tari_ootle_transaction
//      0.54.0, Instruction::CallFunction; the official
//      @tari-project/ootle 0.21.0 SDK builds exactly this shape.)
//   2. Arguments as raw JSON values (a string, a number, an address
//      string). Instruction arguments are InstructionArg values, so a
//      literal must be { Literal: "<hex of its CBOR bytes>" } and a
//      workspace reference { Workspace: { id, offset } }. A raw string
//      or number matches no variant.
// The official integration docs name the same failure for the other
// way this breaks: an otl_ wallet address passed where a component
// address belongs. The builders below refuse an otl_ address with a
// plain error instead of letting the wallet answer with the cryptic
// deserialization message.
//
// Encoding rules, all from the same sources:
//   - string: CBOR text; u64/u32/Amount: CBOR unsigned integer
//     (Amount is a u128, plain uint while it fits in u64).
//   - component address: CBOR tag 128 + 32-byte string;
//     resource address: CBOR tag 131 + 32-byte string
//     (tari_template_lib_types BinaryTag).
//   - template address in a CallFunction: bare 64-hex, the
//     "template_" prefix stripped (the SDK does the same).
//   - CallMethod keeps { call: { Address: "component_..." } }, which
//     was already right; only its raw arguments were wrong.

export type TariInstruction = Record<string, unknown>;

type CborBytes = number[];

function bytesToHex(bytes: CborBytes | Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** One CBOR major-type header (major 0-7 shifted into the top bits). */
function cborHeader(out: CborBytes, major: number, value: bigint): void {
  if (value < 24n) {
    out.push(major | Number(value));
  } else if (value < 256n) {
    out.push(major | 24, Number(value));
  } else if (value < 65536n) {
    out.push(major | 25, Number((value >> 8n) & 255n), Number(value & 255n));
  } else if (value < 4294967296n) {
    out.push(
      major | 26,
      Number((value >> 24n) & 255n),
      Number((value >> 16n) & 255n),
      Number((value >> 8n) & 255n),
      Number(value & 255n),
    );
  } else {
    out.push(
      major | 27,
      Number((value >> 56n) & 255n),
      Number((value >> 48n) & 255n),
      Number((value >> 40n) & 255n),
      Number((value >> 32n) & 255n),
      Number((value >> 24n) & 255n),
      Number((value >> 16n) & 255n),
      Number((value >> 8n) & 255n),
      Number(value & 255n),
    );
  }
}

function cborUint(value: number | bigint): CborBytes {
  const n = typeof value === "bigint" ? value : BigInt(value);
  if (n < 0n) throw new Error("A CBOR unsigned integer cannot be negative.");
  if (n > 18446744073709551615n) {
    throw new Error("An integer argument above 2^64-1 cannot be encoded here. Nothing was sent.");
  }
  const out: CborBytes = [];
  cborHeader(out, 0x00, n);
  return out;
}

function cborText(value: string): CborBytes {
  const utf8 = new TextEncoder().encode(value);
  const out: CborBytes = [];
  cborHeader(out, 0x60, BigInt(utf8.length));
  out.push(...utf8);
  return out;
}

function cborByteString(bytes: Uint8Array): CborBytes {
  const out: CborBytes = [];
  cborHeader(out, 0x40, BigInt(bytes.length));
  out.push(...bytes);
  return out;
}

function cborTag(tag: number, inner: CborBytes): CborBytes {
  const out: CborBytes = [];
  cborHeader(out, 0xc0, BigInt(tag));
  out.push(...inner);
  return out;
}

function literal(hex: string): { Literal: string } {
  return { Literal: hex };
}

/** A CBOR unsigned integer argument: u64/u32 fields and Amount (u128). */
export function literalUint(value: number | bigint): { Literal: string } {
  if (typeof value === "number" && (!Number.isInteger(value) || value < 0)) {
    throw new Error(`An integer argument must be a non-negative integer, got ${value}.`);
  }
  return literal(bytesToHex(cborUint(value)));
}

/** An Amount argument from micro-TARI, kept as a string so no precision is lost. */
export function literalAmount(microTari: string | bigint): { Literal: string } {
  let n: bigint;
  try {
    n = typeof microTari === "bigint" ? microTari : BigInt(microTari);
  } catch {
    throw new Error(`An amount argument must be a whole number of micro-TARI, got ${microTari}.`);
  }
  if (n < 0n) throw new Error("An amount argument cannot be negative.");
  return literal(bytesToHex(cborUint(n)));
}

/** A UTF-8 string argument. */
export function literalString(value: string): { Literal: string } {
  return literal(bytesToHex(cborText(value)));
}

const HEX_64 = /^[0-9a-fA-F]{64}$/;

function addressBytes(address: string, prefix: string): Uint8Array {
  if (!address.startsWith(`${prefix}_`)) {
    if (address.startsWith("otl_")) {
      throw new Error(
        `That is a wallet address (${prefix === "component" ? "otl_…" : address}), not a ${prefix} address. A wallet address can never go where a ${prefix} address belongs, so nothing was sent.`,
      );
    }
    throw new Error(`Expected a ${prefix}_ address, got ${address}. Nothing was sent.`);
  }
  const hex = address.slice(prefix.length + 1);
  if (!HEX_64.test(hex)) {
    throw new Error(`That ${prefix} address is not 64 hex characters. Nothing was sent.`);
  }
  return hexToBytes(hex);
}

/** A ComponentAddress argument: CBOR tag 128 + the 32 address bytes. */
export function literalComponentAddress(address: string): { Literal: string } {
  return literal(bytesToHex(cborTag(128, cborByteString(addressBytes(address, "component")))));
}

/** A ResourceAddress argument: CBOR tag 131 + the 32 address bytes. */
export function literalResourceAddress(address: string): { Literal: string } {
  return literal(bytesToHex(cborTag(131, cborByteString(addressBytes(address, "resource")))));
}

/** A workspace reference argument, e.g. a bucket from an earlier instruction. */
export function workspaceArg(id: number, offset: number | null = null): {
  Workspace: { id: number; offset: number | null };
} {
  return { Workspace: { id, offset } };
}

/** The bare 64-hex form a CallFunction "address" field carries. */
export function templateAddressHex(address: string): string {
  if (!address.startsWith("template_")) {
    throw new Error(`Expected a template_ address, got ${address}. Nothing was sent.`);
  }
  const hex = address.slice("template_".length);
  if (!HEX_64.test(hex)) {
    throw new Error("That template address is not 64 hex characters. Nothing was sent.");
  }
  return hex;
}

export type CreateEventArgs = {
  templateAddress: string;
  eventName: string;
  /** Micro-TARI, as a string: 10 TARI is "10000000". */
  priceMicroTari: string;
  capacity: number;
  saleStartEpoch: number;
  saleEndEpoch: number;
  eventEpoch: number;
  refundDeadlineEpoch: number;
  organiserComponent: string;
  venueComponent: string;
  organiserBps: number;
  venueBps: number;
};

/** The create_event call, in the template's own argument order:
    name, price, capacity, sale start, sale end, event epoch, refund
    deadline, organiser, venue, organiser bps, venue bps. */
export function buildCreateEventInstruction(args: CreateEventArgs): TariInstruction {
  return {
    CallFunction: {
      address: templateAddressHex(args.templateAddress),
      function: "create_event",
      args: [
        literalString(args.eventName),
        literalAmount(args.priceMicroTari),
        literalUint(args.capacity),
        literalUint(args.saleStartEpoch),
        literalUint(args.saleEndEpoch),
        literalUint(args.eventEpoch),
        literalUint(args.refundDeadlineEpoch),
        literalComponentAddress(args.organiserComponent),
        literalComponentAddress(args.venueComponent),
        literalUint(args.organiserBps),
        literalUint(args.venueBps),
      ],
    },
  };
}

/** The template buy call, paid with the bucket already on the workspace. */
export function buildBuyTicketInstruction(
  componentAddress: string,
  paymentWorkspaceId: number,
): TariInstruction {
  if (!componentAddress.startsWith("component_")) {
    throw new Error("A ticket is bought from a component address, not a wallet address. Nothing was sent.");
  }
  return {
    CallMethod: {
      call: { Address: componentAddress },
      method: "buy",
      args: [workspaceArg(paymentWorkspaceId)],
    },
  };
}

/** Saves the previous instruction's output on the workspace under `key`,
    so a later instruction can take it as a workspace argument. */
export function buildPutLastOnWorkspace(key: number): TariInstruction {
  return { PutLastInstructionOutputOnWorkspace: { key } };
}

/** Deposits the bucket at workspace (id, offset) into an account
    component: the account's "deposit" method, one workspace argument.
    This is how a ticket NFT bought from the event component reaches
    the buyer's account. The template's buy returns (ticket, change):
    offset 0 is the ticket, offset 1 is the change. */
export function buildDepositInstruction(
  accountComponent: string,
  workspaceId: number,
  offset: number | null = 0,
): TariInstruction {
  if (!accountComponent.startsWith("component_")) {
    throw new Error("A deposit is called on a component address, not a wallet address. Nothing was sent.");
  }
  return {
    CallMethod: {
      call: { Address: accountComponent },
      method: "deposit",
      args: [workspaceArg(workspaceId, offset)],
    },
  };
}

/** An account withdraw call: resource + amount, both as literals. */
export function buildWithdrawInstruction(
  accountComponent: string,
  resourceAddress: string,
  amountMicroTari: string,
): TariInstruction {
  if (!accountComponent.startsWith("component_")) {
    throw new Error("A withdraw is called on a component address, not a wallet address. Nothing was sent.");
  }
  return {
    CallMethod: {
      call: { Address: accountComponent },
      method: "withdraw",
      args: [literalResourceAddress(resourceAddress), literalAmount(amountMicroTari)],
    },
  };
}
