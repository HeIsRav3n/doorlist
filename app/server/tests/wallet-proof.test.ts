// Wallet-ownership proof verification tests (security fix chain 2026-11-29,
// C1/C2). The three vectors below are oracle-verified: they were signed
// through the real @chironbuilder/ootle-sdk 0.7.0 signing path and checked
// valid by the SDK's own verifyWalletOwnershipProof before being frozen
// here. If this file's verifier disagrees with the SDK on any of them,
// the verifier is wrong, not the vector.
import { describe, expect, test } from "vitest";
import {
  buildWalletOwnershipMessage,
  isValidOotleAddress,
  parseOotleAddress,
  verifyWalletOwnershipProof,
} from "../wallet-proof";

const VECTORS = [
  {
    network: "mainnet",
    networkByte: 0,
    walletAddress:
      "otl_16pqd4d8nendwzudrtjhq3pu5pekz02068z0drlxm86ffxjdv6u2ssqxg94kr6dec0y0sgn6s555u9af2exk9r8a05c8j4srffw8mw3qn77376",
    ownerKeyHex:
      "d040dab4f3ccdae171a35cae0887940e6c27a9fa389ed1fcdb3e929349acd715",
    viewKeyHex:
      "0800c82d6c3d3738791f044f50a529c2f52ac9ac519fafa60f2ac0694b8fb744",
    challenge: "doorlist-wallet-proof:mainnet:test-nonce-001",
    publicNonce:
      "9a5e41b48bed8b37c1f803441cd784931219a58878006f42f572215b1254772c",
    signature:
      "4bb0c827ebac85bdb1ffb40f02f211e8cd8941c4a36b0df93746beb8e7033b02",
  },
  {
    network: "esmeralda",
    networkByte: 38,
    walletAddress:
      "otl_esm_12fpnpj4xap7mx7gq89n84yldyqmalss67lasdxuydjwq8aq2fa8w3m3wqu0x9unk98ppxhkz6ahchdxu7ut6q3q6ff5tqyt3v863v5s2ukmaf",
    ownerKeyHex:
      "524330caa6e87db3790039667a93ed2037dfc21af7fb069b846c9c03f40a4f4e",
    viewKeyHex:
      "e8ee2e071e62f27629c2135ec2d76f8bb4dcf717a0441a4a68b0117161f51652",
    challenge: "doorlist-wallet-proof:esmeralda:test-nonce-001",
    publicNonce:
      "d88b07b4eaf05dd9e39fa1b41fc3a99a9f1a467b7bf2203ee3213b7d2dccda71",
    signature:
      "84dfa9c7ee2be8d433e619edd08ab231cb4936baef0663886c86cbc7b0d71005",
  },
  {
    network: "igor",
    networkByte: 36,
    walletAddress:
      "otl_igr_16flwrpafuudy2wth6klcq53m2gr40t4pesdnkq7qphxlf8uw5vsq97adsgnzhhxjeuqy6qlj9vqt4f2g23d0a4zt0jpp0y2d6u9x7ec2unplf",
    ownerKeyHex:
      "d27ee187a9e71a453977d5bf80523b520757aea1cc1b3b03c00dcdf49f8ea320",
    viewKeyHex:
      "02fbad82262bdcd2cf004d03f22b00baa548545afed44b7c8217914dd70a6f67",
    challenge: "doorlist-wallet-proof:igor:test-nonce-001",
    publicNonce:
      "d6e46dfe21697ac3b9cc9506d0dcd7c9c8c5b36f1fdf4f4b263ea896f41fa72f",
    signature:
      "117d4f880bb9aa990f70874942a252551d7f7e02ffac7c61708a2d247dd8c601",
  },
];

function hex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("wallet ownership proof (C1/C2)", () => {
  test("bech32m address decode recovers the owner and view keys", () => {
    for (const v of VECTORS) {
      const parsed = parseOotleAddress(v.walletAddress);
      expect(parsed).not.toBeNull();
      expect(parsed?.networkByte).toBe(v.networkByte);
      expect(parsed?.network).toBe(v.network);
      expect(hex(parsed?.ownerKey ?? new Uint8Array())).toBe(v.ownerKeyHex);
      expect(hex(parsed?.viewKey ?? new Uint8Array())).toBe(v.viewKeyHex);
    }
  });

  test("all three oracle vectors verify", () => {
    for (const v of VECTORS) {
      const res = verifyWalletOwnershipProof({
        walletAddress: v.walletAddress,
        challenge: v.challenge,
        publicNonce: v.publicNonce,
        signature: v.signature,
      });
      expect(res).toEqual({ valid: true, network: v.network });
    }
  });

  test("a signature for another challenge does not verify", () => {
    const v = VECTORS[0];
    if (!v) throw new Error("test vectors missing");
    const res = verifyWalletOwnershipProof({
      walletAddress: v.walletAddress,
      challenge: "doorlist-wallet-proof:mainnet:someone-elses-nonce",
      publicNonce: v.publicNonce,
      signature: v.signature,
    });
    expect(res.valid).toBe(false);
  });

  test("a signature for another address does not verify", () => {
    const a = VECTORS[0];
    const b = VECTORS[1];
    if (!a || !b) throw new Error("test vectors missing");
    const res = verifyWalletOwnershipProof({
      walletAddress: b.walletAddress,
      challenge: a.challenge,
      publicNonce: a.publicNonce,
      signature: a.signature,
    });
    expect(res.valid).toBe(false);
  });

  test("a tampered signature byte does not verify", () => {
    const v = VECTORS[1];
    if (!v) throw new Error("test vectors missing");
    const bad =
      v.signature.slice(0, 2) === "00"
        ? "ff" + v.signature.slice(2)
        : "00" + v.signature.slice(2);
    const res = verifyWalletOwnershipProof({
      walletAddress: v.walletAddress,
      challenge: v.challenge,
      publicNonce: v.publicNonce,
      signature: bad,
    });
    expect(res.valid).toBe(false);
  });

  test("a tampered public nonce does not verify", () => {
    const v = VECTORS[2];
    if (!v) throw new Error("test vectors missing");
    const bad =
      v.publicNonce.slice(0, 2) === "00"
        ? "ff" + v.publicNonce.slice(2)
        : "00" + v.publicNonce.slice(2);
    const res = verifyWalletOwnershipProof({
      walletAddress: v.walletAddress,
      challenge: v.challenge,
      publicNonce: bad,
      signature: v.signature,
    });
    expect(res.valid).toBe(false);
  });

  test("malformed addresses are refused, not verified", () => {
    expect(isValidOotleAddress("not an address")).toBe(false);
    expect(isValidOotleAddress("otl_")).toBe(false);
    expect(isValidOotleAddress("otl_16pqd4d8nendwzudrtjhq3pu5pekz02068z0drlxm86ffxjdv6u2ssqxg94kr6dec0y0sgn6s555u9af2exk9r8a05c8j4srffw8mw3qn7737")).toBe(false);
    expect(parseOotleAddress("")).toBeNull();
    const first = VECTORS[0];
    if (!first) throw new Error("test vectors missing");
    const res = verifyWalletOwnershipProof({
      walletAddress: "garbage",
      challenge: "x",
      publicNonce: first.publicNonce,
      signature: first.signature,
    });
    expect(res.valid).toBe(false);
  });

  test("the message builder is deterministic for the same inputs", () => {
    const second = VECTORS[1];
    if (!second) throw new Error("test vectors missing");
    const a = buildWalletOwnershipMessage(38, second.walletAddress, second.challenge);
    const b = buildWalletOwnershipMessage(38, second.walletAddress, second.challenge);
    expect(hex(a)).toBe(hex(b));
    expect(a.length).toBe(64);
  });
});
