// Tari indexer transaction-result verification (security fix chain
// 2026-11-29, H1). The old verifyOnChainPayment only checked HTTP 200.
// This parses the result for real:
//
//   GET {indexer}/transactions/{txId}/result?include_proof=false
//   -> { result: { Finalized: { final_decision: "Commit",
//        execution_result: "<base64 CBOR>" } } }
//
// and requires, before any ticket is issued:
//   1. final_decision is exactly "Commit" (a failed or pending tx buys nothing),
//   2. the execution result contains a `*.bought` event (the Doorlist
//      template's own buy record) whose `paid` amount is at least the
//      ticket's face price, in micro-TARI (1 TARI = 1,000,000 uT),
//   3. the saved component's 32-byte id appears in the execution result
//      (CBOR tag 128 + 32 bytes, in the substate diffs) — so a buy on a
//      different component, or a create_event / refund / settle tx for
//      this component, cannot stand in for a buy.
//
// The CBOR decoder here is minimal and dependency-free (major types 0-7,
// tags, definite and indefinite lengths, maps as Map, byte strings as
// Buffer). Its shape was read off the real demo buy tx
// f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5 on the
// Esmeralda indexer, and that tx's execution_result is frozen as a test
// fixture in server/tests/tari-result.test.ts. Anything unparseable fails
// closed: no ticket is issued.
const MICRO_TARI_PER_TARI = 1_000_000;

export function tariToMicroTari(priceTari: number): number {
  return Math.round(priceTari * MICRO_TARI_PER_TARI);
}

type CborValue =
  | number
  | bigint
  | boolean
  | null
  | undefined
  | string
  | Buffer
  | CborValue[]
  | Map<CborValue, CborValue>
  | { tag: number; value: CborValue };

export function decodeCbor(bytes: Buffer): CborValue {
  const pos = { i: 0 };
  const value = decodeOne(bytes, pos);
  return value;
}

function readArg(
  bytes: Buffer,
  pos: { i: number },
  ai: number,
): number | bigint | null {
  if (ai < 24) return ai;
  if (ai === 24) {
    const v = bytes[pos.i++];
    if (v === undefined) throw new Error("CBOR input ended early");
    return v;
  }
  if (ai === 25) {
    const v = bytes.readUInt16BE(pos.i);
    pos.i += 2;
    return v;
  }
  if (ai === 26) {
    const v = bytes.readUInt32BE(pos.i);
    pos.i += 4;
    return v;
  }
  if (ai === 27) {
    const v = bytes.readBigUInt64BE(pos.i);
    pos.i += 8;
    return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
  }
  if (ai === 31) return null;
  throw new Error(`Unsupported CBOR additional information ${ai}`);
}

function decodeOne(bytes: Buffer, pos: { i: number }): CborValue {
  if (pos.i >= bytes.length) throw new Error("CBOR input ended early");
  const b = bytes[pos.i++];
  if (b === undefined) throw new Error("CBOR input ended early");
  const major = b >> 5;
  const ai = b & 31;
  const arg = readArg(bytes, pos, ai);
  switch (major) {
    case 0:
      return arg as number | bigint;
    case 1:
      return typeof arg === "bigint" ? -1n - arg : -1 - (arg as number);
    case 2: {
      if (arg === null) {
        const chunks: Buffer[] = [];
        while (bytes[pos.i] !== 0xff) {
          const chunk = decodeOne(bytes, pos);
          if (!Buffer.isBuffer(chunk)) throw new Error("Bad indefinite byte string");
          chunks.push(chunk);
        }
        pos.i++;
        return Buffer.concat(chunks);
      }
      const n = arg as number;
      const out = Buffer.from(bytes.subarray(pos.i, pos.i + n));
      pos.i += n;
      return out;
    }
    case 3: {
      if (arg === null) {
        let s = "";
        while (bytes[pos.i] !== 0xff) {
          const chunk = decodeOne(bytes, pos);
          if (typeof chunk !== "string") throw new Error("Bad indefinite text string");
          s += chunk;
        }
        pos.i++;
        return s;
      }
      const n = arg as number;
      const s = bytes.toString("utf8", pos.i, pos.i + n);
      pos.i += n;
      return s;
    }
    case 4: {
      const arr: CborValue[] = [];
      if (arg === null) {
        while (bytes[pos.i] !== 0xff) arr.push(decodeOne(bytes, pos));
        pos.i++;
      } else {
        for (let k = 0; k < (arg as number); k++) arr.push(decodeOne(bytes, pos));
      }
      return arr;
    }
    case 5: {
      const map = new Map<CborValue, CborValue>();
      if (arg === null) {
        while (bytes[pos.i] !== 0xff) {
          const k = decodeOne(bytes, pos);
          map.set(k, decodeOne(bytes, pos));
        }
        pos.i++;
      } else {
        for (let k = 0; k < (arg as number); k++) {
          const kk = decodeOne(bytes, pos);
          map.set(kk, decodeOne(bytes, pos));
        }
      }
      return map;
    }
    case 6:
      return { tag: arg as number, value: decodeOne(bytes, pos) };
    case 7: {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22) return null;
      if (ai === 23) return undefined;
      if (ai === 25) {
        const v = bytes.readUInt16BE(pos.i);
        pos.i += 2;
        return v;
      }
      if (ai === 26) {
        const v = bytes.readFloatBE(pos.i);
        pos.i += 4;
        return v;
      }
      if (ai === 27) {
        const v = bytes.readDoubleBE(pos.i);
        pos.i += 8;
        return v;
      }
      throw new Error(`Unsupported CBOR simple value ${ai}`);
    }
    default:
      throw new Error(`Unsupported CBOR major type ${major}`);
  }
}

function amountToMicroTari(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

// Walks a decoded execution result: finds the component id (tag 128 +
// 32 bytes) and the `*.bought` event's paid amount. Returns the paid
// amount in micro-TARI, or null when no bought event is present.
export function inspectBuyExecution(
  executionResultBase64: string,
  componentAddress: string,
): { componentSeen: boolean; paidMicroTari: number | null } {
  const componentHex = componentAddress.replace(/^component_/, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(componentHex)) {
    throw new Error("That saved component address does not look right.");
  }
  let decoded: CborValue;
  try {
    decoded = decodeCbor(Buffer.from(executionResultBase64, "base64"));
  } catch {
    throw new Error("That payment result could not be read, so no ticket was issued.");
  }
  let componentSeen = false;
  let paidMicroTari: number | null = null;
  const walk = (v: CborValue): void => {
    if (Buffer.isBuffer(v)) {
      if (v.length === 32 && v.toString("hex") === componentHex) componentSeen = true;
      return;
    }
    if (Array.isArray(v)) {
      // An event is [.., address bytes, "<name>", { tag: 129, value: Map }].
      // The bought event's value map carries `paid` (string or number).
      if (
        v.length >= 4 &&
        typeof v[2] === "string" &&
        v[2].endsWith(".bought")
      ) {
        const tagged = v[3] as { tag?: unknown; value?: unknown } | undefined;
        const valueMap = tagged?.value;
        if (valueMap instanceof Map) {
          const paid = amountToMicroTari(valueMap.get("paid"));
          if (paid !== null) {
            paidMicroTari = paidMicroTari === null ? paid : Math.max(paidMicroTari, paid);
          }
        }
      }
      for (const item of v) walk(item);
      return;
    }
    if (v instanceof Map) {
      for (const [, value] of v) walk(value);
      return;
    }
    if (v && typeof v === "object" && "tag" in v) {
      const tagged = v as { tag: number; value: CborValue };
      // Component ids travel as CBOR tag 128 + 32 bytes in the diffs.
      if (tagged.tag === 128 && Buffer.isBuffer(tagged.value)) {
        if (tagged.value.length === 32 && tagged.value.toString("hex") === componentHex) {
          componentSeen = true;
        }
      }
      walk(tagged.value);
    }
  };
  walk(decoded);
  return { componentSeen, paidMicroTari };
}

export type VerifiedBuy = {
  paidMicroTari: number;
};

export async function verifyBuyTransaction(args: {
  txId: string;
  network: string;
  componentAddress: string;
  minPriceTari: number;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedBuy> {
  const fetchFn = args.fetchImpl ?? fetch;
  const base =
    args.network === "mainnet"
      ? "https://indexer-a.ootle.tari.com"
      : "https://ootle-indexer-a.tari.com";
  let res: Response;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      res = await fetchFn(
        `${base}/transactions/${encodeURIComponent(args.txId)}/result?include_proof=false`,
        { signal: ctrl.signal, headers: { accept: "application/json" } },
      );
    } finally {
      clearTimeout(timer);
    }
  } catch {
    throw new Error(
      "We could not reach Tari to check that payment just now, so no ticket was issued. Please try again in a moment.",
    );
  }
  if (!res.ok) {
    throw new Error(
      "That payment could not be found on Tari, so no ticket was issued. Please check the payment went through in your wallet and try again.",
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error("That payment result could not be read, so no ticket was issued.");
  }
  const finalized = (body as { result?: { Finalized?: unknown } })?.result?.Finalized as
    | { final_decision?: unknown; execution_result?: unknown }
    | undefined;
  if (!finalized || finalized.final_decision !== "Commit") {
    throw new Error(
      "That payment did not commit on Tari, so no ticket was issued. Please check the payment went through in your wallet and try again.",
    );
  }
  if (typeof finalized.execution_result !== "string") {
    throw new Error("That payment result could not be read, so no ticket was issued.");
  }
  const { componentSeen, paidMicroTari } = inspectBuyExecution(
    finalized.execution_result,
    args.componentAddress,
  );
  if (!componentSeen) {
    throw new Error(
      "That payment was not for this event on Tari, so no ticket was issued.",
    );
  }
  const minMicro = tariToMicroTari(args.minPriceTari);
  if (paidMicroTari === null || paidMicroTari < minMicro) {
    throw new Error(
      "That payment was less than the ticket price on Tari, so no ticket was issued.",
    );
  }
  return { paidMicroTari };
}
