// Tari wallet-ownership proof verification (security fix chain 2026-11-29,
// C1/C2). A wallet address is public on-chain data, so sign-in and wallet
// linking must prove the caller controls the address's owner key.
//
// The wallet signs a server-issued challenge with `tari_signWalletOwnershipChallenge`
// (Sapient, seed-derived local accounts only) and returns
// `{ walletAddress, publicNonce, signature }`. The server checks that here
// with no wallet SDK and no WASM: the construction is byte-identical to the
// @chironbuilder/ootle-sdk 0.7.0 `verifyWalletOwnershipProof`, recovered from
// that package's own `dist/ownershipProof.js`, `dist/verifyOwnershipProof.js`
// and `dist/domainHash.js`, and pinned by the oracle vectors in
// `server/tests/wallet-proof.test.ts` (3 networks, all SDK-verified valid).
//
// Message: DomainSeparatedHasher("com.tari.paylink.wallet_ownership_proof", 1,
// "v1", 64).chain([networkByte]).chain(utf8(walletAddress)).chain(utf8(challenge))
//   where the hasher seeds with u64LE(tag.len) || tag,
//   tag = "{domain}.v{version}.{label}", and every chained field adds its own
//   u64LE(len) || field. Finalize is BLAKE2b-512 (node:crypto `blake2b512`,
//   byte-identical to @noble/hashes blake2b with dkLen 64).
//
// Schnorr check (tari-crypto `SchnorrSignature::verify`):
//   e = H("com.tari.schnorr_signature.v1.challenge", R, P, message) mod l
//   valid iff s·G == R + e·P, with s canonical (0 < s < l).
// The public key P comes from the ADDRESS (bech32m-decoded owner key),
// never from anything the prover reports about themselves.
//
// Address format (bech32m): hrp `otl_` = mainnet (byte 0), `otl_esm_` =
// Esmeralda (byte 38), `otl_igr_` = Igor (byte 36); payload 64 bytes =
// owner key (bytes 0-31) + view key (bytes 32-63). Tari addresses are 114
// characters, past bech32's usual 90-character cap, so the decoder runs
// with a 200-character limit.
import { createHash } from "node:crypto";
import { ristretto255 } from "@noble/curves/ed25519";
import { bech32m } from "@scure/base";

export const WALLET_OWNERSHIP_PROOF_DOMAIN =
  "com.tari.paylink.wallet_ownership_proof";
export const WALLET_OWNERSHIP_PROOF_VERSION = 1;
export const OWNERSHIP_PROOF_CHALLENGE_MAX_LENGTH = 500;

const SCHNORR_DOMAIN = "com.tari.schnorr_signature";
const GROUP_ORDER = (1n << 252n) + 27742317777372353535851937790883648493n;

const NETWORK_BYTE_TO_NAME: Record<number, string> = {
  0: "mainnet",
  38: "esmeralda",
  36: "igor",
};

const NETWORK_NAME_TO_BYTE: Record<string, number> = {
  mainnet: 0,
  esmeralda: 38,
  igor: 36,
};

function u64le(n: number): Uint8Array {
  const b = new Uint8Array(8);
  let v = BigInt(n);
  for (let i = 0; i < 8; i++) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return b;
}

function blake2b512(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("blake2b512").update(data).digest());
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// DomainSeparatedHasher from the SDK (tari-crypto hashing.rs, byte-for-byte).
function domainSeparatedHash(
  domain: string,
  version: number,
  label: string,
  parts: Uint8Array[],
): Uint8Array {
  const tag = new TextEncoder().encode(
    label ? `${domain}.v${version}.${label}` : `${domain}.v${version}`,
  );
  const chunks: Uint8Array[] = [u64le(tag.length), tag];
  for (const part of parts) {
    chunks.push(u64le(part.length), part);
  }
  return blake2b512(concatBytes(...chunks));
}

export function networkByteForName(name: string): number | null {
  const b = NETWORK_NAME_TO_BYTE[name];
  return b === undefined ? null : b;
}

export function networkNameForByte(byte: number): string | null {
  const n = NETWORK_BYTE_TO_NAME[byte];
  return n === undefined ? null : n;
}

export function buildWalletOwnershipMessage(
  networkByte: number,
  walletAddress: string,
  challenge: string,
): Uint8Array {
  if (challenge.length > OWNERSHIP_PROOF_CHALLENGE_MAX_LENGTH) {
    throw new Error(
      `Challenge text is too long (${OWNERSHIP_PROOF_CHALLENGE_MAX_LENGTH} characters max).`,
    );
  }
  return domainSeparatedHash(
    WALLET_OWNERSHIP_PROOF_DOMAIN,
    WALLET_OWNERSHIP_PROOF_VERSION,
    "v1",
    [
      new Uint8Array([networkByte]),
      new TextEncoder().encode(walletAddress),
      new TextEncoder().encode(challenge),
    ],
  );
}

export type ParsedOotleAddress = {
  networkByte: number;
  network: string;
  ownerKey: Uint8Array;
  viewKey: Uint8Array;
};

// Parses an otl_ address the way the SDK's parseOotleAddress does, minus
// the WASM: bech32m decode, 64-byte payload, owner key first. Returns null
// for anything malformed or on an unsupported network.
export function parseOotleAddress(
  address: string,
): ParsedOotleAddress | null {
  try {
    const trimmed = address.trim();
    if (!trimmed) return null;
    const decoded = bech32m.decode(trimmed as `${string}1${string}`, 200);
    const networkByte =
      decoded.prefix === "otl_"
        ? 0
        : decoded.prefix === "otl_esm_"
          ? 38
          : decoded.prefix === "otl_igr_"
            ? 36
            : null;
    if (networkByte === null) return null;
    const network = NETWORK_BYTE_TO_NAME[networkByte];
    if (!network) return null;
    const payload = bech32m.fromWords(decoded.words);
    if (payload.length !== 64) return null;
    return {
      networkByte,
      network,
      ownerKey: payload.slice(0, 32),
      viewKey: payload.slice(32, 64),
    };
  } catch {
    return null;
  }
}

export function isValidOotleAddress(address: string): boolean {
  return parseOotleAddress(address) !== null;
}

function scalarFromBytesLE(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    n = (n << 8n) | BigInt(bytes[i] ?? 0);
  }
  return n;
}

// Mirrors the SDK's verifySchnorrSignature: never throws; a malformed
// point, a non-canonical scalar or a wrong length is simply false.
export function verifySchnorrSignature(
  publicKey: Uint8Array,
  message: Uint8Array,
  publicNonce: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    if (
      publicKey.length !== 32 ||
      publicNonce.length !== 32 ||
      signature.length !== 32
    ) {
      return false;
    }
    const s = scalarFromBytesLE(signature);
    if (s === 0n || s >= GROUP_ORDER) return false;
    const { Point } = ristretto255;
    const P = Point.fromBytes(publicKey);
    const R = Point.fromBytes(publicNonce);
    if (P.equals(Point.ZERO)) return false;
    const challenge = domainSeparatedHash(SCHNORR_DOMAIN, 1, "challenge", [
      publicNonce,
      publicKey,
      message,
    ]);
    const e = scalarFromBytesLE(challenge) % GROUP_ORDER;
    const eP = e === 0n ? Point.ZERO : P.multiply(e);
    return Point.BASE.multiply(s).equals(R.add(eP));
  } catch {
    return false;
  }
}

function hexToBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(value)
  ) {
    return null;
  }
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(value.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

export type WalletOwnershipProofInput = {
  walletAddress: string;
  challenge: string;
  publicNonce: string | Uint8Array;
  signature: string | Uint8Array;
};

export type WalletOwnershipProofResult =
  | { valid: true; network: string }
  | { valid: false; reason: string };

// Checks a `tari_signWalletOwnershipChallenge` result: that `signature`
// is the account's owner key (decoded from `walletAddress`) signing
// `buildWalletOwnershipMessage(network, walletAddress, challenge)`, where
// the network is the byte carried by the address itself.
export function verifyWalletOwnershipProof(
  input: WalletOwnershipProofInput,
): WalletOwnershipProofResult {
  if (typeof input.walletAddress !== "string" || input.walletAddress.length === 0) {
    return { valid: false, reason: "walletAddress must be a non-empty string." };
  }
  if (typeof input.challenge !== "string" || input.challenge.length === 0) {
    return { valid: false, reason: "challenge must be a non-empty string." };
  }
  if (input.challenge.length > OWNERSHIP_PROOF_CHALLENGE_MAX_LENGTH) {
    return {
      valid: false,
      reason: `challenge is longer than ${OWNERSHIP_PROOF_CHALLENGE_MAX_LENGTH} characters, which the wallet refuses to sign.`,
    };
  }
  const address = input.walletAddress.trim();
  const parsed = parseOotleAddress(address);
  if (!parsed) {
    return { valid: false, reason: "walletAddress is not a valid otl_ address." };
  }
  const R = hexToBytes(input.publicNonce);
  const s = hexToBytes(input.signature);
  if (!R || !s) {
    return {
      valid: false,
      reason: "publicNonce and signature must be 32-byte hex strings or byte arrays.",
    };
  }
  const message = buildWalletOwnershipMessage(
    parsed.networkByte,
    address,
    input.challenge,
  );
  return verifySchnorrSignature(parsed.ownerKey, message, R, s)
    ? { valid: true, network: parsed.network }
    : {
        valid: false,
        reason: "The signature does not match this wallet address and challenge.",
      };
}
