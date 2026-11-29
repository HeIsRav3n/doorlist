// Doorlist actions, ported from the Muse space to Vercel/Node. All state
// is user-owned rows in the passed drizzle db: events the user
// organises or attends, their tickets, friends, chats, split buys,
// collectibles and the launch checklist. Nothing here invents sales,
// hashes or users. Every row comes from a UI action.

import { z } from "zod";
import {
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { Resend } from "resend";
import nodemailer from "nodemailer";
import {
  LOGO_EMAIL_PNG_BASE64,
  SOON_EMAIL_PNG_BASE64,
} from "./email-assets";
import type { ActionContext, Db } from "./context";
import {
  isValidOotleAddress,
  verifyWalletOwnershipProof,
} from "./wallet-proof";
import { verifyBuyTransaction } from "./tari-result";

const scryptAsync = promisify(scryptCallback);

// The action registry: plain entries, no space-sdk wrapper. The Vercel
// entrypoint (api/actions.ts) validates `input` with zod, calls
// `handler(db, input, ctx)` and wraps the result in { ok, data } /
// { ok, error }. `response`, when present, is the schema the handler's
// return value is checked against, mirroring the runtime validation the
// space-sdk used to do.
export type ActionEntry = {
  description?: string;
  input: z.ZodTypeAny;
  response?: z.ZodTypeAny;
  handler: (db: Db, input: any, ctx: ActionContext) => Promise<unknown>;
};
export type ActionRegistry = Record<string, ActionEntry>;

// Door and claim codes. Security fix chain 2026-11-29 (M1): these used
// to come from Math.random (predictable, ~41 bits). They now come from
// crypto.randomBytes: 6 bytes -> 10 base32 characters (48 bits of
// entropy), upper-case, no padding. The shape stays prefix + letters and
// digits, so existing QR codes and the 40-char input limits still fit.
function code(prefix: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = randomBytes(6);
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(acc >> bits) & 31];
      // Drop the consumed bits so acc never grows past 32 bits
      // (JS >> is a 32-bit operation).
      acc &= (1 << bits) - 1;
    }
  }
  if (bits > 0) out += alphabet[(acc << (5 - bits)) & 31];
  return `${prefix}${out}`;
}

// Drizzle wraps a failed query in its own error whose message is the
// SQL, with the database error on `.cause`. Walk the chain so a
// UNIQUE violation is recognised wherever it sits.
function errorMessageChain(e: unknown): string {
  let out = "";
  let cur: any = e;
  while (cur) {
    out += ` ${typeof cur.message === "string" ? cur.message : ""}`;
    cur = cur.cause;
  }
  return out;
}

// Wallet discount: a buyer whose Doorlist account has a linked Tari wallet
// pays 25% less on ticket purchases. The server is the source of truth: it
// reads the wallet state from the account row, never from the client.
export const WALLET_DISCOUNT_RATE = 0.25;

export function walletPriceOf(priceTari: number): number {
  return Math.round(priceTari * (1 - WALLET_DISCOUNT_RATE) * 100) / 100;
}

// Email verification codes: a six digit code is generated per signup
// attempt, only its SHA-256 hash is stored in the database, it expires
// in 10 minutes, allows 5 tries, and is single use. signUp refuses to
// create an account for an email that has no verified, unconsumed
// code. The code itself is never returned to the client and never
// shown in the app UI. Delivery on this deployment: requestEmailCode
// sends the finished branded email built by buildVerificationEmail
// below (Doorlist logo and wordmark, Soon the mascot beside them, the
// tagline, the code and Powered by Tari) immediately through Brevo's
// HTTPS API, from EMAIL_FROM (default officialdoorlist@gmail.com).
// Brevo is the sender because its free tier (300 emails/day) needs
// no verified domain and no Google App Password: the sender address
// is verified by clicking a link Brevo sends to that inbox, and it
// can mail any recipient. Resend's free test sender can only mail
// the account owner's own address, and Gmail SMTP needs a Google
// App Password that is currently blocked (Google only offers a
// passkey for officialdoorlist@gmail.com, which the user did not
// set, and rejects sign-in from unfamiliar browsers). Gmail and
// Resend stay as fallbacks, in that order, when no Brevo key is
// set. If no sender is configured the request is refused and no
// code is created. fetchPendingEmailCode always refuses: there is no Muse
// agent on this deployment to fetch a code, so the plain code never
// leaves the server except inside the email Brevo sends to the
// member's own address.
// Security fix chain 2026-11-29 (M4): the code hash is an HMAC with
// a server secret when EMAIL_CODE_SECRET is set on the deployment, so
// a leaked database cannot be brute-forced offline — a fast unsalted
// SHA-256 of a 6-digit code falls in seconds. Without the secret it
// falls back to plain SHA-256 as before. Set EMAIL_CODE_SECRET on
// Render to switch the HMAC on: codes live only 10 minutes, so no
// migration is needed and at most one pending code is invalidated.
export async function hashEmailCode(email: string, value: string): Promise<string> {
  const secret = process.env.EMAIL_CODE_SECRET ?? "";
  if (secret) {
    return createHmac("sha256", secret)
      .update(`${email}:${value}`)
      .digest("hex");
  }
  const data = new TextEncoder().encode(`${email}:${value}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function sixDigitCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + ((buf[0] ?? 0) % 900000));
}

// Pending code store. The database only ever holds the SHA-256 hash
// of a code, so the plain code cannot be read back from storage
// later. On the original Muse deployment requestEmailCode kept the
// plain code in this server side memory so the member's own agent
// could fetch it once through fetchPendingEmailCode and email it.
// That fetch no longer exists here: requestEmailCode emails the code
// immediately through Gmail SMTP (Resend fallback), so nothing is
// stashed. The stash, take
// and drop helpers below are kept exported because the core tests
// cover them, and verifyEmailCode still drops any held entry for the
// email once the code is verified.
type PendingEmailCode = { code: string; expiresAtMs: number };
const pendingEmailCodes = new Map<string, PendingEmailCode>();

export function stashPendingEmailCode(email: string, value: string, expiresAtMs: number): void {
  pendingEmailCodes.set(email, { code: value, expiresAtMs });
}

export function takePendingEmailCode(email: string): PendingEmailCode | null {
  const entry = pendingEmailCodes.get(email) ?? null;
  if (entry) pendingEmailCodes.delete(email);
  return entry;
}

export function dropPendingEmailCode(email: string): void {
  pendingEmailCodes.delete(email);
}

// The branded verification email. requestEmailCode sends exactly this
// through Brevo's HTTPS API, or through Gmail SMTP when no Brevo key
// is set, or through Resend as the last fallback, from EMAIL_FROM
// (default officialdoorlist@gmail.com):
// the HTML as the body, with two inline images attached: the
// Doorlist logo (the PNG at client/src/assets/logo-email.png, sent
// with Content ID doorlist-logo, which is the src the HTML points
// at) and Soon, the Tari mascot, as the exact realistic portrait the
// app itself uses in its bottom left corner (the PNG at
// client/src/assets/soon-email.png, converted once from
// soon-real.webp with its transparency kept, sent with Content ID
// doorlist-soon), standing in the header beside the wordmark. Both
// files are email sized copies, resized to twice their display size
// (the logo shows at 64 by 64, stored at 128 by 128; Soon shows at
// 104 wide, stored at 208 by 307, palette compressed with his
// transparency kept) so the whole email stays light and loads fast:
// each image is well under 50 KB and the pair well under 150 KB. A
// test in server/tests/core.test.ts holds that budget. The
// plain text is the fallback body. The layout is table based with
// inline styles only, so it renders the same in the mail clients
// members actually use, and the wordmark and tagline are live text
// in the header, so the branding still reads if a client blocks
// images. The copy is plain and professional on purpose: what the
// code is for, the code itself, how long it lasts, and Powered by
// Tari at the foot. Nothing else.
export type VerificationEmail = {
  subject: string;
  text: string;
  html: string;
};

export function buildVerificationEmail(
  value: string,
  expiresInMinutes: number,
  logoSrc = "cid:doorlist-logo",
  soonSrc = "cid:doorlist-soon",
): VerificationEmail {
  const subject = "Your Doorlist code";
  const text = [
    "Doorlist",
    "Find it. Book it. Walk in.",
    "",
    "Your verification code",
    "",
    "Enter this code on the Doorlist sign up screen to confirm your email address and finish creating your account.",
    "",
    value,
    "",
    `This code expires in ${expiresInMinutes} minutes and can be used once. You have 5 tries to enter it.`,
    "",
    "If you did not request this code, ignore this email. No account will be created without it.",
    "",
    "Powered by Tari",
  ].join("\n");
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Your Doorlist code</title>
</head>
<body style="margin:0;padding:0;background-color:#f4efe6;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">Your Doorlist verification code is ${value}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4efe6;">
<tr>
<td align="center" style="padding:32px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background-color:#fffdf8;border:1px solid #d9cdb6;border-radius:20px;overflow:hidden;">
<tr>
<td style="background-color:#221638;padding:0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr>
<td valign="middle" style="padding:34px 0 32px 40px;">
<img src="${logoSrc}" width="64" height="64" alt="Doorlist logo" style="display:block;border:0;border-radius:16px;">
<div style="font-family:'Space Grotesk',Arial,Helvetica,sans-serif;font-size:32px;line-height:38px;font-weight:700;letter-spacing:0.5px;color:#f6f1e7;padding-top:14px;"><span style="color:#ffd166;">D</span>oorlist</div>
<div style="font-family:'General Sans',Arial,Helvetica,sans-serif;font-size:13px;line-height:18px;font-weight:600;letter-spacing:1.4px;color:#c6f24e;padding-top:6px;">Find it. Book it. Walk in.</div>
</td>
<td width="150" valign="bottom" align="center" style="padding:22px 30px 0 0;">
<img src="${soonSrc}" width="104" alt="Soon, the Doorlist mascot" style="display:block;border:0;width:104px;height:auto;">
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td align="center" style="padding:36px 40px 0 40px;">
<div style="font-family:'Space Grotesk',Arial,Helvetica,sans-serif;font-size:22px;line-height:28px;font-weight:700;color:#1c1730;">Your verification code</div>
<p style="font-family:'General Sans',Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#655a7d;margin:12px 0 0 0;">Enter this code on the Doorlist sign up screen to confirm your email address and finish creating your account.</p>
</td>
</tr>
<tr>
<td align="center" style="padding:24px 40px 0 40px;">
<table role="presentation" cellpadding="0" cellspacing="0">
<tr>
<td align="center" style="background-color:#f4efe6;border:1px solid #d9cdb6;border-radius:14px;padding:20px 30px 20px 40px;">
<span style="font-family:'Courier New',Courier,monospace;font-size:38px;line-height:44px;font-weight:700;letter-spacing:10px;color:#140f22;">${value}</span>
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td align="center" style="padding:24px 40px 0 40px;">
<p style="font-family:'General Sans',Arial,Helvetica,sans-serif;font-size:14px;line-height:22px;color:#655a7d;margin:0;">This code expires in ${expiresInMinutes} minutes and can be used once. You have 5 tries to enter it.</p>
<p style="font-family:'General Sans',Arial,Helvetica,sans-serif;font-size:14px;line-height:22px;color:#655a7d;margin:10px 0 0 0;">If you did not request this code, ignore this email. No account will be created without it.</p>
</td>
</tr>
<tr>
<td align="center" style="padding:28px 40px 30px 40px;">
<div style="border-top:1px solid #d9cdb6;padding-top:20px;font-family:'General Sans',Arial,Helvetica,sans-serif;font-size:13px;line-height:18px;font-weight:600;color:#655a7d;"><span style="color:#6f9a0e;">&#9670;</span>&nbsp; Powered by Tari</div>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}

// Email sender selection. Brevo is first: its free tier needs no
// verified domain and no Google App Password, and it can mail any
// recipient from the user's own Gmail address
// (officialdoorlist@gmail.com). Gmail SMTP is next, then Resend as
// the last fallback (its free test sender can only mail the Resend
// account owner's own address). Exported so the core tests can
// prove the selection without sending a real email.
export type EmailProvider = "brevo" | "gmail" | "resend" | "none";

export function selectEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  if (env.BREVO_API_KEY) return "brevo";
  if (env.GMAIL_APP_PASSWORD) return "gmail";
  if (env.RESEND_API_KEY) return "resend";
  return "none";
}

// Brevo's transactional API (POST /v3/smtp/email) has no Content-ID
// field for attachments, so the cid: references in
// buildVerificationEmail cannot be used as-is on that path. The first
// attempt inlined the logo and Soon as data URIs built from the
// embedded base64 bytes — but Gmail strips data: URIs in HTML email,
// so both images rendered blank in Gmail even though the code itself
// arrived fine. Brevo's own guidance is hosted absolute image URLs
// (Brevo re-hosts external img URLs on its own CDN), so for Brevo
// only, the cid: references are swapped for the public URLs of the
// same two files, served by this site itself from its Vite public
// folder (public/logo-email.png and public/soon-email.png, copied to
// dist root by the build). The base URL is configurable with
// EMAIL_IMAGE_BASE_URL and defaults to the live Netlify site; a
// trailing slash is stripped. Gmail SMTP and Resend keep their cid
// attachments untouched — they worked in the Muse/Gmail flow.
// Exported so the core tests can prove the swap without sending a
// real email.
export const EMAIL_IMAGE_BASE_URL_DEFAULT =
  "https://doorlist-18kn.netlify.app";

export function emailImageBaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (env.EMAIL_IMAGE_BASE_URL ?? EMAIL_IMAGE_BASE_URL_DEFAULT).replace(
    /\/+$/,
    "",
  );
}

export function hostedImagesForBrevo(
  html: string,
  baseUrl: string = emailImageBaseUrl(),
): string {
  const base = baseUrl.replace(/\/+$/, "");
  return html
    .replaceAll("cid:doorlist-logo", `${base}/logo-email.png`)
    .replaceAll("cid:doorlist-soon", `${base}/soon-email.png`);
}

// Sends the branded verification email immediately, with the
// Doorlist logo and Soon attached inline under the Content IDs
// the HTML points at (cid:doorlist-logo, cid:doorlist-soon).
// The images are embedded as base64 in server/email-assets.ts (generated
// from server/assets/*.png by scripts/embed-email-assets.mjs) instead of
// being read from disk: on Netlify the function bundle lives at
// /var/task/netlify/functions/ while included files land at
// /var/task/server/assets/, so no runtime file path matched and
// requestEmailCode failed with ENOENT. Embedded bytes travel inside the
// bundle on every host, so there is no path to get wrong.
// Brevo path: POST https://api.brevo.com/v3/smtp/email with an
// `api-key` header carrying BREVO_API_KEY (the v3 API key from
// Brevo Settings -> API keys, NOT the SMTP key — the SMTP key
// returns 401 against this REST endpoint). The sender is verified
// in Brevo by clicking the confirmation link Brevo sends to that
// inbox; no domain and no Google App Password are needed. The
// images ride as hosted absolute URLs in the HTML (see
// hostedImagesForBrevo) because Brevo has no Content-ID attachment
// field and Gmail strips data: URIs.
// Gmail path: smtp.gmail.com on port 465 with a TLS connection, auth
// is the Gmail address (GMAIL_USER, default EMAIL_FROM) plus a Google
// App Password (GMAIL_APP_PASSWORD, a 16 character code made after
// turning on 2 step verification on that Google account). The app
// password is never written to code or to the repo; it lives only as
// a Netlify environment variable. Throws when no sender is
// configured, so the caller can refuse the request instead of
// creating a code nobody can receive.
export async function sendVerificationEmail(
  email: string,
  value: string,
  expiresInMinutes: number,
): Promise<void> {
  const from = process.env.EMAIL_FROM ?? "officialdoorlist@gmail.com";
  const mail = buildVerificationEmail(value, expiresInMinutes);
  const logo = Buffer.from(LOGO_EMAIL_PNG_BASE64, "base64");
  const soon = Buffer.from(SOON_EMAIL_PNG_BASE64, "base64");
  const provider = selectEmailProvider();
  if (provider === "brevo") {
    const apiKey = process.env.BREVO_API_KEY as string;
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "api-key": apiKey,
        },
        // Brevo is an HTTPS API, not a local socket: bound the wait
        // so a stalled network can never hang the signup request.
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          sender: { email: from, name: "Doorlist" },
          to: [{ email }],
          subject: mail.subject,
          htmlContent: hostedImagesForBrevo(mail.html),
          textContent: mail.text,
        }),
      });
      if (!res.ok) {
        let detail = `Brevo returned ${res.status}`;
        try {
          const body = (await res.json()) as { message?: string };
          if (body?.message) detail = body.message;
        } catch {
          // Keep the status line above when Brevo sends no JSON body.
        }
        throw new Error(detail);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Brevo send failed";
      throw new Error(`Could not send the verification email: ${message}`);
    }
    return;
  }
  if (provider === "gmail") {
    const user = process.env.GMAIL_USER ?? from;
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user,
        pass: process.env.GMAIL_APP_PASSWORD as string,
      },
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
    });
    try {
      await transporter.sendMail({
        from,
        to: email,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: [
          {
            filename: "logo-email.png",
            content: logo,
            contentType: "image/png",
            cid: "doorlist-logo",
          },
          {
            filename: "soon-email.png",
            content: soon,
            contentType: "image/png",
            cid: "doorlist-soon",
          },
        ],
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Gmail send failed";
      throw new Error(`Could not send the verification email: ${message}`);
    } finally {
      transporter.close();
    }
    return;
  }
  if (provider === "resend") {
    const apiKey = process.env.RESEND_API_KEY as string;
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from,
      to: email,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      attachments: [
        {
          filename: "logo-email.png",
          content: logo,
          contentType: "image/png",
          contentId: "doorlist-logo",
        },
        {
          filename: "soon-email.png",
          content: soon,
          contentType: "image/png",
          contentId: "doorlist-soon",
        },
      ],
    });
    if (error) {
      throw new Error(`Could not send the verification email: ${error.message}`);
    }
    return;
  }
  throw new Error("Email is not configured yet");
}

// Sign in PINs: four to six digits chosen at signup, stored only as a
// SHA-256 hash bound to the account's user tag. Logging in takes the
// tag plus the PIN, so a public tag on its own is never enough.
export async function hashSignInPin(handle: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`pin:${handle}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// --- Security audit 2026-11-25: salted slow PIN hashes -----------------
// The legacy hash above is a single fast unsalted SHA-256 of
// `pin:handle:pin`. A 4 digit PIN has 10,000 possible values, so if the
// accounts table ever leaked, every PIN could be brute forced in
// milliseconds. New PINs are stored as scrypt with a random per-account
// salt: `scrypt$<salt hex>$<key hex>`. verifySignInPin accepts the legacy
// format too and reports needsUpgrade, so the next successful sign in
// re-hashes the PIN to scrypt without locking anyone out.
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 64 } as const;

async function scryptPin(input: string, salt: Buffer): Promise<Buffer> {
  // Node's scrypt defaults are N=16384, r=8, p=1 — the same values
  // SCRYPT_PARAMS holds. They are passed explicitly nowhere because
  // the promisified overload only takes (password, salt, keylen).
  const key = await scryptAsync(input, salt, SCRYPT_PARAMS.keyLen);
  return key as Buffer;
}

// Security fix chain 2026-11-29 (H9): PINs are bound to the immutable
// account id, not the changeable user tag. V2 hashed `pin:handle:pin`,
// so changing your tag locked you out of PIN sign-in. V3 hashes
// `pin:accountId:pin`; a tag change no longer touches the PIN.
// V2 (and the legacy unsalted SHA-256) are still verified on sign-in
// and re-hashed to V3 on success, so no member is locked out by the move.
export async function hashSignInPinV3(
  accountId: number,
  pin: string,
): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptPin(`pin:${accountId}:${pin}`, salt);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

// Kept for the legacy-verify path and its tests: V2 hashes
// `pin:handle:pin` with a random salt. New code must use V3.
export function hashSignInPinV2(handle: string, pin: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(
    `pin:${handle}:${pin}`,
    salt,
    SCRYPT_PARAMS.keyLen,
    { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
  );
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

// Security fix chain 2026-11-29 (M14): scrypt now runs async, so a
// sign-in flood cannot block the single Render process's event loop
// for 50-100 ms per verify the way scryptSync did.
export async function verifySignInPin(
  accountId: number,
  handle: string,
  pin: string,
  stored: string,
): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  if (stored.startsWith("scrypt$")) {
    const parts = stored.split("$");
    const salt = Buffer.from(parts[1] ?? "", "hex");
    const expected = Buffer.from(parts[2] ?? "", "hex");
    if (salt.length !== 16 || expected.length !== SCRYPT_PARAMS.keyLen) {
      return { ok: false, needsUpgrade: false };
    }
    // V3 first (account id), then V2 (handle): a V2 hash still verifies
    // and reports needsUpgrade, so the caller re-hashes it to V3.
    const keyV3 = await scryptPin(`pin:${accountId}:${pin}`, salt);
    if (timingSafeEqual(keyV3, expected)) {
      return { ok: true, needsUpgrade: false };
    }
    const keyV2 = await scryptPin(`pin:${handle}:${pin}`, salt);
    return { ok: timingSafeEqual(keyV2, expected), needsUpgrade: true };
  }
  // Legacy unsalted SHA-256. A correct PIN still verifies, but the
  // caller must re-hash it to scrypt right away (needsUpgrade).
  const ok = await verifyLegacySignInPin(handle, pin, stored);
  return { ok, needsUpgrade: ok };
}

// Legacy PIN check, kept for the one migration step above: returns true
// only when the stored value is the old unsalted SHA-256 of
// `pin:handle:pin`. New code must use verifySignInPin + hashSignInPinV3.
export async function verifyLegacySignInPin(
  handle: string,
  pin: string,
  stored: string,
): Promise<boolean> {
  if (stored.startsWith("scrypt$")) return false;
  const expected = Buffer.from(stored, "hex");
  if (expected.length !== 32) return false;
  const actual = await hashSignInPin(handle, pin);
  const actualBuf = Buffer.from(actual, "hex");
  return timingSafeEqual(actualBuf, expected);
}

// --- Security audit 2026-11-25, multi-session 2026-11-29, fix chain 2026-11-29 (H6/H7) ---------
// The profiles table used to hold ONE row (id 1) shared by the whole
// database, so it could not tell who is calling: before the audit every
// action that read that row acted as whoever signed in last, and anyone
// on the internet could call deleteAccount with no credential at all.
// Sign in / sign up now issue a random 32 byte token; only its SHA-256
// is stored. The client keeps the token in its own localStorage and
// sends it with every call; dispatch puts its hash on
// ctx.sessionTokenHash. Actions that act as the signed in member must
// go through requireSessionProfile, which refuses when the token does
// not match.
//
// Multi-session (migration 0017, 2026-11-29): a sign in inserts a row
// in the sessions table as well, so the door phone and the member's own
// phone stay signed in at the same time.
//
// Fix chain 2026-11-29 (H7): the sessions table is now the source of
// truth and profiles are per-account. The old code gated every session
// on the single shared profiles row (id 1), so a second account's
// sign-in rewrote that row and broke the first account's sessions.
// Now a token is accepted when it matches a sessions row for its own
// account — whatever the shared row says — and the profile returned is
// that account's own row. The legacy profile hash is only a fallback
// for devices signed in before migration 0017, and it stops working
// at LEGACY_SESSION_SUNSET_MS (H6: sessions expire — 30 days from
// sign-in, so a stolen token stops working on its own).
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export const SESSION_MAX_PER_ACCOUNT = 10;
export const LEGACY_SESSION_SUNSET_MS = Date.parse("2026-12-06T00:00:00Z");

export function issueSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function sessionHashesMatch(stored: string | null, presented: string | null): boolean {
  if (!stored || !presented) return false;
  const a = Buffer.from(stored, "hex");
  const b = Buffer.from(presented, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function findSessionByHash(db: Db, tokenHash: string) {
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, tokenHash));
  return rows[0] ?? null;
}

function sessionExpiryOf(
  session: typeof schema.sessions.$inferSelect,
): Date {
  // A NULL expiry on a pre-migration row reads as createdAt + 30 days.
  if (session.expiresAt) return session.expiresAt;
  return new Date(session.createdAt.getTime() + SESSION_TTL_MS);
}

async function getProfileRowForAccount(db: Db, accountId: number) {
  const rows = await db
    .select()
    .from(schema.profiles)
    .where(eq(schema.profiles.accountId, accountId))
    .orderBy(asc(schema.profiles.id));
  return rows[0] ?? null;
}

// Resolves the caller's session to its account and that account's own
// profile row. Returns null when the caller sent no token, the token
// is unknown, or the session has expired.
export async function resolveSession(db: Db, ctx: ActionContext) {
  const presented = ctx.sessionTokenHash ?? null;
  if (!presented) return null;
  const session = await findSessionByHash(db, presented);
  if (session) {
    if (sessionExpiryOf(session).getTime() <= Date.now()) {
      // Expired: prune it best effort so the table does not grow forever.
      try {
        await db.delete(schema.sessions).where(eq(schema.sessions.id, session.id));
      } catch {
        // Pruning is housekeeping; a failed prune must never sign anyone out.
      }
      return null;
    }
    try {
      await db
        .update(schema.sessions)
        .set({ lastSeenAt: new Date() })
        .where(eq(schema.sessions.id, session.id));
    } catch {
      // Last seen is only a display detail; ignore a failed touch.
    }
    const profile = await getProfileRowForAccount(db, session.accountId);
    if (!profile) return null;
    return { accountId: session.accountId, profile };
  }
  // Legacy fallback: a device signed in before migration 0017 has no
  // sessions row, so its token only lives as the hash on the shared
  // profile row. It keeps working until LEGACY_SESSION_SUNSET_MS, then
  // the device must sign in again and gets a sessions row.
  if (Date.now() >= LEGACY_SESSION_SUNSET_MS) return null;
  const row = await getProfileRow(db);
  if (!row || row.accountId === null) return null;
  if (!sessionHashesMatch(row.sessionTokenHash ?? null, presented)) {
    return null;
  }
  const profile = (await getProfileRowForAccount(db, row.accountId)) ?? row;
  return { accountId: row.accountId, profile };
}

// Returns the calling member's own profile row only when they present
// a session token issued to their account. Throws otherwise, so
// unauthenticated callers can never act as the signed in member.
export async function requireSessionProfile(db: Db, ctx: ActionContext) {
  const resolved = await resolveSession(db, ctx);
  if (!resolved) {
    throw new Error("You are not signed in on this device. Sign in again.");
  }
  return resolved.profile;
}

// --- Security fix chain 2026-11-29: generic in-memory rate limits ---
// Best effort, documented as such (M5): on Render (one long-running
// process) these are exact; on serverless they are per instance, so
// they slow an attacker rather than stopping one outright. A persistent
// store (DB-backed counters) is the follow-up; the limits below are the
// real guard for the demo deployment.
const actionRateLimits = new Map<string, number[]>();

export function checkActionRateLimit(
  key: string,
  max: number,
  windowMs: number,
  message: string,
): void {
  const now = Date.now();
  const stamps = (actionRateLimits.get(key) ?? []).filter(
    (t) => now - t < windowMs,
  );
  if (stamps.length >= max) throw new Error(message);
  stamps.push(now);
  actionRateLimits.set(key, stamps);
}

// --- Security fix chain 2026-11-29 (C1/C2): wallet-ownership proof ---
// A wallet address is public on-chain data, so sign-in and wallet
// linking must prove the caller controls the address's owner key.
// Flow: requestWalletChallenge issues a random 32-byte challenge
// (single use, 10 minutes) -> the wallet signs it with
// tari_signWalletOwnershipChallenge (Sapient, seed-derived local
// accounts only) -> verifyWalletProof checks the challenge row and the
// Ristretto Schnorr signature server-side (server/wallet-proof.ts).
// A wallet that cannot sign (daemon-relayed account, old Sapient) gets
// no proof and no session: PIN sign-in and email join still work.
export const WALLET_CHALLENGE_TTL_MS = 10 * 60 * 1000;
const WALLET_CHALLENGE_MAX_PER_HOUR = 10;

export const walletProofFields = {
  challenge: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, "That wallet proof is not complete."),
  publicNonce: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, "That wallet proof is not complete."),
  signature: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, "That wallet proof is not complete."),
};

export type WalletProofArgs = {
  challenge: string;
  publicNonce: string;
  signature: string;
};

export async function issueWalletChallenge(
  db: Db,
  walletAddress: string,
): Promise<string> {
  const address = walletAddress.trim();
  if (!isValidOotleAddress(address)) {
    throw new Error("That wallet address does not look like a Tari otl_ address.");
  }
  checkActionRateLimit(
    `wallet-challenge:${address}`,
    WALLET_CHALLENGE_MAX_PER_HOUR,
    60 * 60 * 1000,
    "Too many wallet proofs asked for that address. Try again in an hour.",
  );
  const now = new Date();
  // Prune expired challenges best effort.
  await db
    .delete(schema.walletChallenges)
    .where(sql`${schema.walletChallenges.expiresAt} < ${now.getTime()}`);
  const challenge = randomBytes(32).toString("hex");
  await db.insert(schema.walletChallenges).values({
    walletAddress: address,
    challenge,
    expiresAt: new Date(now.getTime() + WALLET_CHALLENGE_TTL_MS),
    createdAt: now,
  });
  return challenge;
}

// Verifies a wallet-ownership proof against its server-issued
// challenge. Consumes the challenge (single use) and returns the
// network the address carries, or throws a plain-words refusal.
export async function verifyWalletProof(
  db: Db,
  walletAddress: string,
  proof: WalletProofArgs,
): Promise<string> {
  const address = walletAddress.trim();
  const rows = await db
    .select()
    .from(schema.walletChallenges)
    .where(
      and(
        eq(schema.walletChallenges.walletAddress, address),
        eq(schema.walletChallenges.challenge, proof.challenge.toLowerCase()),
      ),
    );
  const row = rows[0];
  if (!row) {
    throw new Error(
      "That wallet proof does not match a challenge this server issued. Ask for a fresh challenge and approve it in Sapient.",
    );
  }
  // Single use: the row goes whatever the outcome, so a proof cannot
  // be replayed after a failed verify.
  await db
    .delete(schema.walletChallenges)
    .where(eq(schema.walletChallenges.id, row.id));
  if (row.expiresAt.getTime() <= Date.now()) {
    throw new Error(
      "That wallet challenge has run out of time. Ask for a fresh one and approve it in Sapient.",
    );
  }
  const checked = verifyWalletOwnershipProof({
    walletAddress: address,
    challenge: proof.challenge,
    publicNonce: proof.publicNonce,
    signature: proof.signature,
  });
  if (!checked.valid) {
    throw new Error(
      "Sapient could not prove that wallet is yours. If that wallet is not a seed wallet in Sapient, sign in with your user tag and PIN instead.",
    );
  }
  return checked.network;
}

// --- Security fix chain 2026-11-29 (H2/H11): organiser / admin ---
export async function isAdminAccount(db: Db, accountId: number | null): Promise<boolean> {
  if (accountId === null) return false;
  const rows = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId));
  return rows[0]?.role === "admin";
}

export function isEventOrganiser(
  profile: { accountId: number | null; displayName: string },
  event: {
    createdByAccountId: number | null;
    organiserName: string;
  },
): boolean {
  if (profile.accountId === null) return false;
  if (
    event.createdByAccountId !== null &&
    event.createdByAccountId === profile.accountId
  ) {
    return true;
  }
  // Legacy events (created before the column existed) match on the
  // organiser name the event was created with.
  if (event.createdByAccountId === null) {
    return (
      profile.displayName.trim().toLowerCase() ===
      event.organiserName.trim().toLowerCase()
    );
  }
  return false;
}

// The caller must be the event's organiser, or an admin (the organiser
// account is an admin and covers events created before the ownership
// column existed, like the demo event whose organiser reads "Doorlist").
export async function requireEventOrganiser(
  db: Db,
  ctx: ActionContext,
  event: {
    createdByAccountId: number | null;
    organiserName: string;
  },
) {
  const profile = await requireSessionProfile(db, ctx);
  if (isEventOrganiser(profile, event)) return profile;
  if (await isAdminAccount(db, profile.accountId)) return profile;
  throw new Error("Only the organiser of that event can do that.");
}

export async function requireAdmin(db: Db, ctx: ActionContext) {
  const profile = await requireSessionProfile(db, ctx);
  if (await isAdminAccount(db, profile.accountId)) return profile;
  throw new Error("Only the organiser account can change that.");
}

// --- Security audit 2026-11-25: brute-force rate limits ---------------
// In-memory, per process. On Render (one long-running process) this is
// exact; on serverless it is per instance, so it slows an attacker
// rather than stopping one outright. Both limits are deliberately
// small because the secrets they guard are short: a 4 digit PIN has
// 10,000 values and an email code has 1,000,000.
const signInFailures = new Map<string, { count: number; lockedUntilMs: number }>();
const SIGN_IN_MAX_FAILURES = 5;
const SIGN_IN_LOCK_MS = 15 * 60 * 1000;

export function checkSignInRateLimit(handle: string): void {
  const entry = signInFailures.get(handle);
  if (entry && entry.lockedUntilMs > Date.now()) {
    throw new Error("Too many wrong PINs for that tag. Wait 15 minutes and try again.");
  }
}

export function recordSignInFailure(handle: string): void {
  const entry = signInFailures.get(handle) ?? { count: 0, lockedUntilMs: 0 };
  entry.count += 1;
  if (entry.count >= SIGN_IN_MAX_FAILURES) {
    entry.lockedUntilMs = Date.now() + SIGN_IN_LOCK_MS;
    entry.count = 0;
  }
  signInFailures.set(handle, entry);
}

export function recordSignInSuccess(handle: string): void {
  signInFailures.delete(handle);
}

const emailCodeRequests = new Map<string, number[]>();
const EMAIL_CODE_MAX_PER_HOUR = 3;
const EMAIL_CODE_MIN_GAP_MS = 60 * 1000;

export function checkEmailCodeRateLimit(email: string): void {
  const now = Date.now();
  const stamps = (emailCodeRequests.get(email) ?? []).filter(
    (t) => now - t < 60 * 60 * 1000,
  );
  if (stamps.length >= EMAIL_CODE_MAX_PER_HOUR) {
    throw new Error("Too many codes sent to that email. Try again in an hour.");
  }
  if (stamps.length > 0) {
    const last = stamps[stamps.length - 1];
    if (last !== undefined && now - last < EMAIL_CODE_MIN_GAP_MS) {
      throw new Error("A code was just sent to that email. Wait a minute before asking again.");
    }
  }
}

export function recordEmailCodeRequest(email: string): void {
  const stamps = emailCodeRequests.get(email) ?? [];
  stamps.push(Date.now());
  emailCodeRequests.set(email, stamps);
}

// Security fix chain 2026-11-29 (M5): a GLOBAL daily cap on
// verification emails, on top of the per-email limit above. Brevo's
// allowance is 300 a day; without a global cap one caller could drain
// it across many inboxes. Best-effort in-memory (see
// checkActionRateLimit): it resets on restart, so the per-email limit
// and the provider's own quota are the backstop.
const EMAIL_SENDS_PER_DAY_MAX = 300;
const emailSendsToday = { day: "", count: 0 };

export function checkEmailSendCap(): void {
  const day = new Date().toISOString().slice(0, 10);
  if (emailSendsToday.day !== day) {
    emailSendsToday.day = day;
    emailSendsToday.count = 0;
  }
  if (emailSendsToday.count >= EMAIL_SENDS_PER_DAY_MAX) {
    throw new Error("Too many verification emails sent today. Try again tomorrow.");
  }
}

export function recordEmailSend(): void {
  const day = new Date().toISOString().slice(0, 10);
  if (emailSendsToday.day !== day) {
    emailSendsToday.day = day;
    emailSendsToday.count = 0;
  }
  emailSendsToday.count += 1;
}

// Gaming layer: XP, streaks and quests are worked out only from real
// door check ins recorded in the tickets table (status checked_in with
// a checkedInAt instant). Nothing here grants XP for anything else: no
// sign up bonus, no daily gift, no invented progress. One check in is
// worth 100 XP. A streak counts whole UTC days in a row with at least
// one check in.
export const XP_PER_CHECK_IN = 100;

export type HolderGameStats = {
  checkIns: number;
  xp: number;
  currentStreak: number;
  bestStreak: number;
};

export function holderGameStats(checkInDates: Date[]): HolderGameStats {
  const days = Array.from(
    new Set(
      checkInDates.map((d) => Math.floor(d.getTime() / 86_400_000)),
    ),
  ).sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const day of days) {
    run = prev !== null && day === prev + 1 ? run + 1 : 1;
    if (run > best) best = run;
    prev = day;
  }
  return {
    checkIns: checkInDates.length,
    xp: checkInDates.length * XP_PER_CHECK_IN,
    currentStreak: run,
    bestStreak: best,
  };
}

export const FRAME_RANK: Record<string, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  vip: 4,
};

export const QUESTS = [
  {
    id: "first-door",
    title: "First door",
    detail: "Get checked in at a real door once.",
    metric: "checkIns" as const,
    target: 1,
    frame: "bronze" as const,
  },
  {
    id: "three-doors",
    title: "Three doors",
    detail: "Get checked in at three different doors.",
    metric: "checkIns" as const,
    target: 3,
    frame: "silver" as const,
  },
  {
    id: "five-doors",
    title: "High five",
    detail: "Get checked in at five different doors.",
    metric: "checkIns" as const,
    target: 5,
    frame: "gold" as const,
  },
  {
    id: "three-day-streak",
    title: "Three day streak",
    detail: "Check in on three days in a row.",
    metric: "bestStreak" as const,
    target: 3,
    frame: "vip" as const,
  },
];

const codeSentResponse = z.object({
  ok: z.literal(true),
  expiresInMinutes: z.number(),
});

// Response of fetchPendingEmailCode. This shape exists only on the
// agent tool surface: the client never calls that action and never
// renders this code anywhere in the app UI. Alongside the code it
// carries the finished branded verification email built by
// buildVerificationEmail (subject, plain text and HTML), so the
// agent sends that email exactly as built and writes no copy of its
// own.
const pendingCodeResponse = z.object({
  ok: z.literal(true),
  email: z.string(),
  code: z.string(),
  expiresInMinutes: z.number(),
  emailSubject: z.string(),
  emailText: z.string(),
  emailHtml: z.string(),
});

const profileShape = z.object({
  displayName: z.string(),
  handle: z.string(),
  avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]),
  avatarGender: z.enum(["male", "female"]),
  avatarHue: z.number(),
  frame: z.enum(["none", "bronze", "silver", "gold", "vip"]),
  showOnMap: z.boolean(),
  showInChat: z.boolean(),
  accountId: z.number().nullable(),
  walletAddress: z.string(),
  walletConnected: z.boolean(),
  walletNetwork: z.string(),
  avatarImageUrl: z.string(),
});

const eventShape = z.object({
  id: z.number(),
  title: z.string(),
  description: z.string(),
  cover: z.enum(["night", "rooftop", "gig", "market", "summit", "day", "meetup"]),
  category: z.enum([
    "nightlife",
    "web3",
    "conference",
    "meetup",
    "gig",
    "market",
    "workshop",
    "other",
  ]),
  startsAt: z.string(),
  timezone: z.string(),
  venueName: z.string(),
  address: z.string(),
  locality: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  entrance: z.string(),
  zone: z.string(),
  capacity: z.number(),
  organiserName: z.string(),
  venuePartner: z.string(),
  organiserBps: z.number(),
  venueBps: z.number(),
  refundCutoffHours: z.number(),
  status: z.enum(["live", "settled", "cancelled"]),
  sold: z.number(),
  checkedIn: z.number(),
  revenueTari: z.number(),
  types: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      priceTari: z.number(),
      walletPriceTari: z.number(),
      fiatLabel: z.string(),
      quantity: z.number(),
      sold: z.number(),
    }),
  ),
});

type EventRow = typeof schema.events.$inferSelect;

async function shapeEvent(
  db: Db,
  row: EventRow,
): Promise<z.infer<typeof eventShape>> {
  const types = await db
    .select()
    .from(schema.ticketTypes)
    .where(eq(schema.ticketTypes.eventId, row.id))
    .orderBy(asc(schema.ticketTypes.id));
  const tix = await db
    .select()
    .from(schema.tickets)
    .where(eq(schema.tickets.eventId, row.id));
  const active = tix.filter((t) => t.status !== "refunded");
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    cover: row.cover,
    category: row.category,
    startsAt: row.startsAt.toISOString(),
    timezone: row.timezone,
    venueName: row.venueName,
    address: row.address,
    locality: row.locality,
    lat: row.lat,
    lng: row.lng,
    entrance: row.entrance,
    zone: row.zone,
    capacity: row.capacity,
    organiserName: row.organiserName,
    venuePartner: row.venuePartner,
    organiserBps: row.organiserBps,
    venueBps: row.venueBps,
    refundCutoffHours: row.refundCutoffHours,
    status: row.status,
    sold: active.length,
    checkedIn: tix.filter((t) => t.status === "checked_in").length,
    revenueTari: active.reduce((s, t) => s + t.priceLockedTari, 0),
    types: types.map((t) => ({
      id: t.id,
      name: t.name,
      priceTari: t.priceTari,
      walletPriceTari: walletPriceOf(t.priceTari),
      fiatLabel: t.fiatLabel,
      quantity: t.quantity,
      sold: active.filter((x) => x.ticketTypeId === t.id).length,
    })),
  };
}

async function getProfileRow(db: Db) {
  const rows = await db
    .select()
    .from(schema.profiles)
    .where(eq(schema.profiles.id, 1));
  return rows[0] ?? null;
}

export const AVATAR_IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;

// Uploaded avatar photos live as owned blobs. Only the blob key is
// stored on the profile, account and friend rows; the client reads a
// render URL back through the avatarImageUrl fields. An upload is a
// real photo the member picked, never generated or invented.
export async function storeAvatarImage(
  ctx: ActionContext,
  dataBase64: string,
  mimeType: string,
  owner: string,
): Promise<string> {
  if (!(AVATAR_IMAGE_MIMES as readonly string[]).includes(mimeType)) {
    throw new Error("That photo type will not work here. Pick a JPG, PNG or WebP photo.");
  }
  if (dataBase64.length < 100) {
    throw new Error("That photo looks empty. Pick another photo and try again.");
  }
  if (dataBase64.length > 2_800_000) {
    throw new Error("That photo is too big. Pick a smaller photo, under about 2 MB.");
  }
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(dataBase64), (c) => c.charCodeAt(0));
  } catch {
    throw new Error("That photo could not be read. Pick another photo and try again.");
  }
  // Security fix chain 2026-11-29 (M12): the MIME allowlist alone
  // never proved the bytes are a real image. Check the magic bytes
  // against the claimed type before anything is stored.
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const isWebp =
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  const matchesType =
    (mimeType === "image/jpeg" && isJpeg) ||
    (mimeType === "image/png" && isPng) ||
    (mimeType === "image/webp" && isWebp);
  if (!matchesType) {
    throw new Error("That file is not a real photo of the type it claims to be. Pick a JPG, PNG or WebP photo.");
  }
  const safeOwner = owner.replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "member";
  const key = `avatars/${safeOwner}-${Date.now()}-${randomBytes(4).toString("hex")}`;
  // ctx.blobs.put returns the key to store: the blob URL on Vercel Blob,
  // or the data URL itself when no blob token is configured (see
  // server/blobs.ts), so the bytes stay reachable without a blob store.
  const storedKey = await ctx.blobs.put(key, bytes, { contentType: mimeType });
  return storedKey || key;
}

export async function avatarImageUrlOf(ctx: ActionContext, key: string): Promise<string> {
  if (!key) return "";
  // Keys stored as data URLs (no blob token configured) or as public
  // blob URLs already are renderable as they stand.
  if (
    key.startsWith("data:") ||
    key.startsWith("http://") ||
    key.startsWith("https://")
  ) {
    return key;
  }
  try {
    return await ctx.blobs.getUrl(key);
  } catch {
    return "";
  }
}

const avatarImageFields = {
  avatarImageDataBase64: z.string().max(2_800_000).optional().default(""),
  avatarImageMimeType: z.string().max(40).optional().default(""),
};

const referenceEventShape = z.object({
  id: z.number(),
  name: z.string(),
  kind: z.enum(["event", "hackathon"]),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  dateNote: z.string(),
  city: z.string(),
  country: z.string(),
  venue: z.string(),
  online: z.boolean(),
  url: z.string(),
});

const referenceImportResponse = z.object({
  ok: z.literal(true),
  imported: z.number(),
});

// The verified Web3 listings the user supplied on 2026 11 23: real
// events round the globe with their real dates, cities and official
// website links, copied verbatim from the request. Doorlist does not
// sell tickets for any of these; the organiser does, on the official
// site each row links to. No venue names were supplied, so venue stays
// empty rather than invented, and no prices are listed at all. Dates
// are stored at midday UTC and rendered in UTC so the day never shifts
// with the viewer's timezone. The three online entries carry the
// deadline wording the user supplied in dateNote.
const REFERENCE_EVENTS: Array<{
  name: string;
  kind: "event" | "hackathon";
  startsAt: Date;
  endsAt: Date | null;
  dateNote: string;
  city: string;
  country: string;
  online: number;
  url: string;
}> = [
  {
    name: "BlockCon Punta Cana",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 10, 25, 12)),
    endsAt: new Date(Date.UTC(2026, 10, 28, 12)),
    dateNote: "",
    city: "Punta Cana",
    country: "Dominican Republic",
    online: 0,
    url: "https://www.blockcon.co/",
  },
  {
    name: "Bitcoin Japan",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 10, 27, 12)),
    endsAt: new Date(Date.UTC(2026, 10, 28, 12)),
    dateNote: "",
    city: "Tokyo",
    country: "Japan",
    online: 0,
    url: "https://btc-jpn.com",
  },
  {
    name: "AusCryptoCon",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 10, 28, 12)),
    endsAt: new Date(Date.UTC(2026, 10, 29, 12)),
    dateNote: "",
    city: "Sydney",
    country: "Australia",
    online: 0,
    url: "https://auscryptocon.com/",
  },
  {
    name: "Binance Blockchain Week",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 10, 28, 12)),
    endsAt: new Date(Date.UTC(2026, 10, 29, 12)),
    dateNote: "",
    city: "Bangkok",
    country: "Thailand",
    online: 0,
    url: "https://www.binanceblockchainweek.com",
  },
  {
    name: "Blockchain Life",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 11, 1, 12)),
    endsAt: new Date(Date.UTC(2026, 11, 2, 12)),
    dateNote: "",
    city: "Dubai",
    country: "UAE",
    online: 0,
    url: "https://blockchain-life.com/",
  },
  {
    name: "Africa Bitcoin Conference",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 11, 2, 12)),
    endsAt: new Date(Date.UTC(2026, 11, 5, 12)),
    dateNote: "",
    city: "Blantyre",
    country: "Malawi",
    online: 0,
    url: "https://afrobitcoin.org/",
  },
  {
    name: "Abu Dhabi Finance Week",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 11, 7, 12)),
    endsAt: new Date(Date.UTC(2026, 11, 10, 12)),
    dateNote: "",
    city: "Abu Dhabi",
    country: "UAE",
    online: 0,
    url: "https://www.adfw.com/",
  },
  {
    name: "Global Blockchain Show",
    kind: "event",
    startsAt: new Date(Date.UTC(2026, 11, 10, 12)),
    endsAt: new Date(Date.UTC(2026, 11, 11, 12)),
    dateNote: "",
    city: "Abu Dhabi",
    country: "UAE",
    online: 0,
    url: "https://www.globalblockchainshow.com/abu-dhabi/",
  },
  {
    name: "BlockDown Dubai",
    kind: "event",
    startsAt: new Date(Date.UTC(2027, 0, 26, 12)),
    endsAt: new Date(Date.UTC(2027, 0, 27, 12)),
    dateNote: "",
    city: "Dubai",
    country: "UAE",
    online: 0,
    url: "https://blockdownfestival.com",
  },
  {
    name: "Plan B Forum El Salvador",
    kind: "event",
    startsAt: new Date(Date.UTC(2027, 0, 29, 12)),
    endsAt: new Date(Date.UTC(2027, 0, 30, 12)),
    dateNote: "",
    city: "San Salvador",
    country: "El Salvador",
    online: 0,
    url: "https://planb.sv/",
  },
  {
    name: "Web Summit Qatar",
    kind: "event",
    startsAt: new Date(Date.UTC(2027, 0, 31, 12)),
    endsAt: new Date(Date.UTC(2027, 1, 3, 12)),
    dateNote: "",
    city: "Doha",
    country: "Qatar",
    online: 0,
    url: "https://qatar.websummit.com/tickets/attendees/",
  },
  {
    name: "Consensus Hong Kong",
    kind: "event",
    startsAt: new Date(Date.UTC(2027, 1, 1, 12)),
    endsAt: new Date(Date.UTC(2027, 1, 3, 12)),
    dateNote: "",
    city: "Hong Kong",
    country: "Hong Kong",
    online: 0,
    url: "https://consensus-hongkong.coindesk.com/register/",
  },
  {
    name: "Tari November Build Contest",
    kind: "hackathon",
    startsAt: new Date(Date.UTC(2026, 11, 1, 12)),
    endsAt: null,
    dateNote: "Submissions close 1 Dec 2026",
    city: "",
    country: "",
    online: 1,
    url: "https://community.tari.com/t/november-build-contest-thread-mvp/520",
  },
  {
    name: "Solana Perps Hackathon",
    kind: "hackathon",
    startsAt: new Date(Date.UTC(2026, 11, 5, 12)),
    endsAt: null,
    dateNote: "Submissions close 5 Dec 2026",
    city: "",
    country: "",
    online: 1,
    url: "https://hackathons.solana.com/hackathons/perps-and-prediction-markets",
  },
  {
    name: "MetaEarth HARBOR Hackathon",
    kind: "hackathon",
    startsAt: new Date(Date.UTC(2026, 10, 27, 12)),
    endsAt: null,
    dateNote: "Register by 27 Nov 2026",
    city: "",
    country: "",
    online: 1,
    url: "https://www.mec.me/en-US/hackathon/harbor",
  },
];

// Writes the shared profile row for an account and issues a fresh
// session token for this device. Returns the plain token: the client
// stores it and sends it with every call; only its SHA-256 is kept
// in the database, so a database leak does not hand out sessions.
// Multi-session 2026-11-29: the token is recorded twice, as the
// legacy hash on the profile row (kept so a device signed in before
// migration 0017 keeps working) and as a new row in the sessions
// table, so a second device signing in no longer signs the first
// one out. deviceLabel is a plain label the client sends, never a
// fingerprint.
async function issueProfileSession(
  db: Db,
  values: {
    accountId: number;
    displayName: string;
    handle: string;
    avatarStyle: "upload" | "m-classic" | "m-waves" | "m-cap" | "m-locs" | "f-bob" | "f-curls" | "f-ponytail" | "f-braids";
    avatarGender: "male" | "female";
    avatarHue: number;
    avatarImageKey: string;
    deviceLabel?: string;
  },
): Promise<string> {
  const token = issueSessionToken();
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  // Security fix chain 2026-11-29 (H7/H8): the profile row is
  // per-account, keyed by accountId — a sign-in no longer rewrites the
  // single shared row and breaks another member's sessions. An earned
  // avatar frame is preserved: sign-in used to reset it to "none" and
  // wipe quest progress. Privacy toggles are preserved the same way.
  const existing = await getProfileRowForAccount(db, values.accountId);
  const row = {
    ...values,
    frame: existing?.frame ?? ("none" as const),
    showOnMap: existing?.showOnMap ?? 0,
    showInChat: existing?.showInChat ?? 1,
    sessionTokenHash: tokenHash,
    updatedAt: now,
  };
  if (existing) {
    await db
      .update(schema.profiles)
      .set(row)
      .where(eq(schema.profiles.id, existing.id));
  } else {
    await db.insert(schema.profiles).values(row);
  }
  await db.insert(schema.sessions).values({
    id: randomBytes(16).toString("hex"),
    accountId: values.accountId,
    tokenHash,
    deviceLabel: (values.deviceLabel ?? "").trim().slice(0, 40),
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
  });
  // Security fix chain 2026-11-29 (H6): at most 10 live devices per
  // account; the oldest sign-ins past the cap are revoked, and expired
  // rows are pruned, so sessions cannot accumulate forever.
  try {
    const rows = await db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.accountId, values.accountId))
      .orderBy(desc(schema.sessions.createdAt));
    for (const extra of rows.slice(SESSION_MAX_PER_ACCOUNT)) {
      await db.delete(schema.sessions).where(eq(schema.sessions.id, extra.id));
    }
    await db
      .delete(schema.sessions)
      .where(
        and(
          eq(schema.sessions.accountId, values.accountId),
          sql`${schema.sessions.expiresAt} < ${now.getTime()}`,
        ),
      );
  } catch {
    // Cap/prune is housekeeping; a failed prune must never break sign-in.
  }
  return token;
}

// Validates one create_event instruction against the shape the wallet
// deserializes (tari_ootle_transaction 0.54.0, Instruction::CallFunction):
// { CallFunction: { address: <bare 64 hex, the template_ prefix
// stripped>, function: "create_event", args: [11 x { Literal: <hex> }] } }.
// Returns null when the shape is right, otherwise a plain reason.
// Used by the dryRunCreateEvent pre-flight so a malformed instruction
// is caught on the server with a named reason, instead of failing in
// the wallet with the generic "data did not match any variant of
// untagged enum TransactionInput".
export function validateCreateEventInstruction(
  instruction: unknown,
  templateAddress: string,
): string | null {
  if (!instruction || typeof instruction !== "object" || Array.isArray(instruction)) {
    return "the instruction is not an object";
  }
  const keys = Object.keys(instruction as Record<string, unknown>);
  if (keys.length !== 1 || keys[0] !== "CallFunction") {
    return "the instruction is not a CallFunction";
  }
  const call = (instruction as { CallFunction?: unknown }).CallFunction;
  if (!call || typeof call !== "object" || Array.isArray(call)) {
    return "CallFunction has no body";
  }
  const body = call as Record<string, unknown>;
  const expectedAddress = templateAddress.replace(/^template_/, "");
  if (body.address !== expectedAddress) {
    return "CallFunction.address is not the template's bare 64-hex address";
  }
  if (body.function !== "create_event") {
    return 'CallFunction.function is not "create_event"';
  }
  if (!Array.isArray(body.args)) {
    return "CallFunction.args is not a list";
  }
  if (body.args.length !== 11) {
    return `CallFunction.args has ${body.args.length} entries, expected 11 for create_event`;
  }
  for (let i = 0; i < body.args.length; i++) {
    const arg = body.args[i] as Record<string, unknown> | null;
    if (
      !arg ||
      typeof arg !== "object" ||
      Array.isArray(arg) ||
      Object.keys(arg).length !== 1 ||
      typeof arg.Literal !== "string" ||
      !/^[0-9a-fA-F]+$/.test(arg.Literal) ||
      arg.Literal.length % 2 !== 0
    ) {
      return `argument ${i + 1} is not a CBOR { Literal: "<hex>" }`;
    }
  }
  return null;
}

// Audit 2026-11-29 (item 10a, fixed properly in the 2026-11-29 fix
// chain, H1): a wallet payment id used to be taken on trust, so any
// made up string marked a ticket "Paid on Tari" — and the first fix
// only checked HTTP 200 from the indexer. Now the transaction result
// is parsed for real (server/tari-result.ts): the decision must be
// Commit, the result must carry the template's own `*.bought` event
// with a paid amount at or above the ticket's face price, and the
// saved component's id must appear in the result, so a buy on another
// component (or a create_event / refund / settle tx) cannot stand in
// for a buy. Anything else fails closed and no ticket is issued.
async function verifyOnChainPayment(
  txId: string,
  network: string,
  componentAddress: string,
  minPriceTari: number,
): Promise<void> {
  await verifyBuyTransaction({
    txId,
    network,
    componentAddress,
    minPriceTari,
  });
}

// Holder name 2026-11-29: tickets bought before the buyTicket fix
// can carry a wrong stored holder name (the live ticket DL3RYP1WZT
// stored "1", its buyer's account id). The door greets the member
// by the display name on their buyer account's profile when one
// exists, and falls back to the stored name otherwise — so a
// ticket already issued wrong still greets its holder by name.
async function buyerDisplayName(
  db: Db,
  ticket: { holderName: string; buyerAccountId: number | null },
): Promise<string> {
  if (ticket.buyerAccountId === null) return ticket.holderName;
  const rows = await db
    .select()
    .from(schema.profiles)
    .where(eq(schema.profiles.accountId, ticket.buyerAccountId));
  const name = rows[0]?.displayName.trim() ?? "";
  return name !== "" ? name : ticket.holderName;
}

// Security fix chain 2026-11-29 (H3): chat access, as a standalone
// helper so chatAccess, listMessages and postMessage all decide it the
// same way. It is decided for the CALLER's session, by account id —
// never from the shared profile row, and never for an anonymous
// caller. Kept outside the actions object because the handlers call
// it and a self-reference inside the object literal breaks typing.
export async function checkChatAccess(
  db: Db,
  eventId: number,
  ctx: ActionContext,
): Promise<{ canChat: boolean; isOrganiser: boolean; holdsTicket: boolean }> {
  const evs = await db
    .select()
    .from(schema.events)
    .where(eq(schema.events.id, eventId));
  const ev = evs[0];
  if (!ev) return { canChat: false, isOrganiser: false, holdsTicket: false };
  const resolved = await resolveSession(db, ctx);
  if (!resolved) return { canChat: false, isOrganiser: false, holdsTicket: false };
  const profile = resolved.profile;
  const isOrganiser =
    isEventOrganiser(profile, ev) ||
    (await isAdminAccount(db, profile.accountId));
  const tix = await db
    .select()
    .from(schema.tickets)
    .where(eq(schema.tickets.eventId, eventId));
  const holdsTicket = tix.some(
    (t) =>
      (profile.accountId !== null &&
        t.buyerAccountId !== null &&
        t.buyerAccountId === profile.accountId &&
        t.status !== "refunded") ||
      // A ticket with no signed-in owner belongs to whoever holds
      // its name on the door record — the legacy fallback for
      // guest/claim tickets.
      (t.buyerAccountId === null &&
        t.holderName.trim().toLowerCase() ===
          profile.displayName.trim().toLowerCase() &&
        t.status !== "refunded"),
  );
  return {
    canChat: isOrganiser || holdsTicket,
    isOrganiser,
    holdsTicket,
  };
}

export const actions = {
  getProfile: {
    description: "Returns the user's Doorlist profile and avatar settings.",
    input: z.object({}),
    response: z.object({ profile: profileShape.nullable() }),
    async handler(db, _args, ctx): Promise<{ profile: z.infer<typeof profileShape> | null }> {
      // Audit 2026-11-25, multi-session 2026-11-29, fix chain 2026-11-29
      // (H7): the profile returned is the CALLER's own per-account row,
      // resolved from their session token — never the shared row of
      // whoever signed in last. Without a live session the caller is
      // signed out and sees nothing.
      const resolved = await resolveSession(db, ctx);
      const row = resolved?.profile ?? null;
      if (!row) {
        return { profile: null };
      }
      let walletAddress = "";
      let walletConnected = false;
      let walletNetwork = "";
      let accountImageKey = "";
      if (row.accountId !== null) {
        const accs = await db
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.id, row.accountId));
        const acc = accs[0];
        if (acc) {
          walletAddress = acc.walletAddress;
          walletConnected = acc.walletConnected === 1;
          walletNetwork = acc.walletNetwork;
          accountImageKey = acc.avatarImageKey;
        }
      }
      const avatarImageUrl = await avatarImageUrlOf(
        ctx,
        row.avatarImageKey || accountImageKey,
      );
      return {
        profile: {
          displayName: row.displayName,
          handle: row.handle,
          avatarStyle: row.avatarStyle,
          avatarGender: row.avatarGender,
          avatarHue: row.avatarHue,
          frame: row.frame,
          showOnMap: row.showOnMap === 1,
          showInChat: row.showInChat === 1,
          accountId: row.accountId,
          walletAddress,
          walletConnected,
          walletNetwork,
          avatarImageUrl,
        },
      };
    },
  },

  saveProfile: {
    description: "Creates or updates the user's profile, avatar style and privacy toggles. Avatar frames are earned through Soon quests only and can never be set here.",
    input: z.object({
      displayName: z.string().trim().min(1).max(40),
      handle: z.string().trim().max(30),
      avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]),
      avatarGender: z.enum(["male", "female"]),
      avatarHue: z.number().int().min(0).max(360),
      showOnMap: z.boolean(),
      showInChat: z.boolean(),
      ...avatarImageFields,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const existing = await requireSessionProfile(db, ctx);
      let avatarImageKey = existing?.avatarImageKey ?? "";
      if (args.avatarStyle === "upload" && args.avatarImageDataBase64) {
        avatarImageKey = await storeAvatarImage(
          ctx,
          args.avatarImageDataBase64,
          args.avatarImageMimeType || "image/jpeg",
          args.handle || args.displayName,
        );
      }
      if (args.avatarStyle === "upload" && !avatarImageKey) {
        throw new Error("Pick your photo first, then save. Tap Upload, choose a photo from your phone or computer, check the preview, then save.");
      }
      const accountId = existing?.accountId ?? null;
      const cleanHandle = args.handle.replace(/^@/, "").toLowerCase();
      if (accountId !== null && cleanHandle) {
        const clash = await db
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.handle, cleanHandle));
        if (clash[0] && clash[0].id !== accountId) {
          throw new Error("That user tag is already taken. Pick another one.");
        }
      }
      // Security fix chain 2026-11-29 (H8): `frame` is no longer an
      // input at all — quest frames are server-computed in
      // claimQuestReward and a client-set frame used to bypass it.
      // The stored frame is left exactly as it is.
      const values = {
        displayName: args.displayName,
        handle: args.handle,
        avatarStyle: args.avatarStyle,
        avatarGender: args.avatarGender,
        avatarHue: args.avatarHue,
        avatarImageKey,
        showOnMap: args.showOnMap ? 1 : 0,
        showInChat: args.showInChat ? 1 : 0,
        updatedAt: new Date(),
      };
      // Security fix chain 2026-11-29 (H7): update the caller's OWN
      // profile row, not the shared row id 1.
      await db
        .update(schema.profiles)
        .set(values)
        .where(eq(schema.profiles.id, existing.id));
      // Keep the member account row in step with the profile, so a
      // nickname, user tag or avatar change here is also what Login
      // and the members list see. Security fix chain 2026-11-29 (H9):
      // the PIN is bound to the account id, so a tag change here no
      // longer locks the member out of PIN sign-in.
      if (accountId !== null) {
        await db
          .update(schema.accounts)
          .set({
            displayName: args.displayName,
            ...(cleanHandle ? { handle: cleanHandle } : {}),
            avatarStyle: args.avatarStyle,
            avatarGender: args.avatarGender,
            avatarHue: args.avatarHue,
            avatarImageKey,
          })
          .where(eq(schema.accounts.id, accountId));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  listEvents: {
    description: "Lists all events on the board, soonest first, with sales and ticket types.",
    input: z.object({}),
    response: z.object({ events: z.array(eventShape) }),
    async handler(db, _args, _ctx) {
      const rows = await db
        .select()
        .from(schema.events)
        .orderBy(asc(schema.events.startsAt));
      const events: z.infer<typeof eventShape>[] = [];
      for (const row of rows) events.push(await shapeEvent(db, row));
      return { events };
    },
  },

  createEvent: {
    description: "Creates an event with ticket types, venue, split and refund settings. Only a signed in member can create events.", 
    input: z.object({
      title: z.string().trim().min(1).max(80),
      description: z.string().trim().max(500),
      cover: z.enum(["night", "rooftop", "gig", "market", "summit", "day", "meetup"]),
      category: z.enum([
        "nightlife",
        "web3",
        "conference",
        "meetup",
        "gig",
        "market",
        "workshop",
        "other",
      ]),
      startsAt: z.string().min(1),
      timezone: z.string().trim().max(60),
      venueName: z.string().trim().min(1).max(80),
      address: z.string().trim().max(120),
      locality: z.string().trim().max(60),
      lat: z.number().min(-90).max(90).nullable(),
      lng: z.number().min(-180).max(180).nullable(),
      entrance: z.string().trim().max(120),
      zone: z.string().trim().max(120),
      capacity: z.number().int().min(1).max(100000),
      organiserName: z.string().trim().min(1).max(60),
      venuePartner: z.string().trim().max(60),
      organiserBps: z.number().int().min(0).max(10000),
      refundCutoffHours: z.number().int().min(0).max(720),
      types: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(40),
            priceTari: z.number().min(0).max(1000000),
            fiatLabel: z.string().trim().max(20),
            quantity: z.number().int().min(1).max(100000),
          }),
        )
        .min(1)
        .max(6),
    }),
    response: z.object({ id: z.number() }),
    async handler(db, args, ctx) {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const startsAt = new Date(args.startsAt);
      if (Number.isNaN(startsAt.getTime())) {
        throw new Error("That event date does not look right. Pick a date and time.");
      }
      const venueBps = 10000 - args.organiserBps;
      const inserted = await db
        .insert(schema.events)
        .values({
          title: args.title,
          description: args.description,
          cover: args.cover,
          category: args.category,
          startsAt,
          timezone: args.timezone,
          venueName: args.venueName,
          address: args.address,
          locality: args.locality,
          lat: args.lat,
          lng: args.lng,
          entrance: args.entrance,
          zone: args.zone,
          capacity: args.capacity,
          organiserName: args.organiserName,
          venuePartner: args.venuePartner,
          organiserBps: args.organiserBps,
          venueBps,
          refundCutoffHours: args.refundCutoffHours,
          status: "live",
          // Security fix chain 2026-11-29 (H2): the event remembers
          // who created it, so organiser actions can be gated on it.
          createdByAccountId: profile.accountId,
        })
        .returning({ id: schema.events.id });
      const ev = inserted[0];
      if (!ev) throw new Error("Could not create the event.");
      for (const t of args.types) {
        await db.insert(schema.ticketTypes).values({
          eventId: ev.id,
          name: t.name,
          priceTari: t.priceTari,
          fiatLabel: t.fiatLabel,
          quantity: t.quantity,
        });
      }
      ctx.invalidateQueries();
      return { id: ev.id };
    },
  },

  setEventStatus: {
    description: "Settles or cancels an event (organiser action).",
    input: z.object({
      eventId: z.number().int().positive(),
      status: z.enum(["settled", "cancelled", "live"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      if (!evs[0]) throw new Error("That event does not exist.");
      // Security fix chain 2026-11-29 (H2): only the event's organiser
      // (or the admin) can settle or cancel it — any signed-in member
      // used to be able to.
      await requireEventOrganiser(db, ctx, evs[0]);
      await db
        .update(schema.events)
        .set({ status: args.status })
        .where(eq(schema.events.id, args.eventId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  updateEvent: {
    description:
      "Updates an event's venue and capacity before any tickets are sold. Refuses when the event does not exist or when tickets have already been sold.",
    input: z.object({
      eventId: z.number().int().positive(),
      venueName: z.string().trim().min(1).max(80).optional(),
      address: z.string().trim().max(120).optional(),
      locality: z.string().trim().max(60).optional(),
      lat: z.number().min(-90).max(90).nullable().optional(),
      lng: z.number().min(-180).max(180).nullable().optional(),
      entrance: z.string().trim().max(120).optional(),
      venuePartner: z.string().trim().max(60).optional(),
      capacity: z.number().int().min(1).max(100000).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      if (!evs[0]) throw new Error("That event does not exist.");
      // Security fix chain 2026-11-29 (H2): only the event's organiser
      // (or the admin) can change it.
      await requireEventOrganiser(db, ctx, evs[0]);
      const tix = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.eventId, args.eventId));
      if (tix.some((t) => t.status !== "refunded")) {
        throw new Error(
          "That event already has tickets sold, so its venue and capacity cannot be changed.",
        );
      }
      const patch: Record<string, unknown> = {};
      if (args.venueName !== undefined) patch.venueName = args.venueName;
      if (args.address !== undefined) patch.address = args.address;
      if (args.locality !== undefined) patch.locality = args.locality;
      if (args.lat !== undefined) patch.lat = args.lat;
      if (args.lng !== undefined) patch.lng = args.lng;
      if (args.entrance !== undefined) patch.entrance = args.entrance;
      if (args.venuePartner !== undefined) patch.venuePartner = args.venuePartner;
      if (args.capacity !== undefined) patch.capacity = args.capacity;
      if (Object.keys(patch).length > 0) {
        await db
          .update(schema.events)
          .set(patch)
          .where(eq(schema.events.id, args.eventId));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  startBuyIntent: {
    description: "Starts a buy: the server issues one unguessable reference for this buy intent (ticket type, buyer and price), valid for 24 hours. buyTicket only accepts a reference issued here, so a replayed or invented reference buys nothing.",
    input: z.object({
      ticketTypeId: z.number().int().positive(),
      buyerAccountId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({
      idempotencyKey: z.string(),
      priceTari: z.number(),
      walletDiscount: z.boolean(),
    }),
    async handler(db, args, ctx) {
      let buyerAccountId: number | null = null;
      let walletDiscount = false;
      if (args.buyerAccountId !== null) {
        const profile = await requireSessionProfile(db, ctx);
        if (profile.accountId !== args.buyerAccountId) {
          throw new Error("That wallet discount belongs to another member. Sign in as that member first.");
        }
        buyerAccountId = args.buyerAccountId;
        const accs = await db
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.id, args.buyerAccountId));
        walletDiscount = accs[0]?.walletConnected === 1;
      }
      const types = await db
        .select()
        .from(schema.ticketTypes)
        .where(eq(schema.ticketTypes.id, args.ticketTypeId));
      const type = types[0];
      if (!type) throw new Error("That ticket type no longer exists.");
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, type.eventId));
      const ev = evs[0];
      if (!ev || ev.status !== "live") {
        throw new Error("This event is not on sale right now.");
      }
      checkActionRateLimit(
        `buy-intent:${buyerAccountId ?? "guest"}:${type.id}`,
        20,
        60 * 1000,
        "Too many buys started. Wait a minute and try again.",
      );
      // An on-chain buy always pays the full face price on Tari.
      const onChainEvent = (ev.componentAddress ?? "") !== "";
      let price = walletDiscount ? walletPriceOf(type.priceTari) : type.priceTari;
      if (onChainEvent) {
        price = type.priceTari;
        walletDiscount = false;
      }
      const now = new Date();
      // Prune expired intents best effort.
      try {
        await db
          .delete(schema.buyIntents)
          .where(sql`${schema.buyIntents.expiresAt} < ${now.getTime()}`);
      } catch {
        // Pruning is housekeeping; a failed prune must never block a buy.
      }
      const raw = randomBytes(16);
      raw[6] = ((raw[6] ?? 0) & 0x0f) | 0x40;
      raw[8] = ((raw[8] ?? 0) & 0x3f) | 0x80;
      const hex = raw.toString("hex");
      const key = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      await db.insert(schema.buyIntents).values({
        key,
        ticketTypeId: type.id,
        buyerAccountId,
        priceTari: price,
        expiresAt: new Date(now.getTime() + 24 * 3600 * 1000),
        createdAt: now,
      });
      return { idempotencyKey: key, priceTari: price, walletDiscount };
    },
  },

  buyTicket: {
    description: "Buys a ticket and returns its door code. A buyer whose account has a linked Tari wallet gets 25% off, worked out here from the account row. When the buyer paid through their Tari wallet, the payment transaction id and network are recorded on the ticket. An event that lives on Tari refuses app-record tickets: it needs a real on-chain payment, verified against the indexer.",
    input: z.object({
      ticketTypeId: z.number().int().positive(),
      holderName: z.string().trim().min(1).max(40),
      buyerAccountId: z.number().int().positive().nullable().default(null),
      txId: z.string().trim().max(120).default(""),
      // Accepted for backwards compatibility but never trusted: the
      // network recorded for an on-chain buy comes from the saved
      // config, and app buys record none.
      network: z.string().trim().max(40).default(""),
      // Security fix chain 2026-11-29 (M2): the key MUST be one the
      // server issued for this buy (startBuyIntent). A client-chosen
      // key is refused: the old key was a bearer credential for the
      // ticket, replayable by anyone who saw it.
      idempotencyKey: z.string().trim().uuid(),
    }),
    response: z.object({
      id: z.number(),
      code: z.string(),
      txId: z.string(),
      network: z.string(),
      priceChargedTari: z.number(),
      discountTari: z.number(),
      walletDiscount: z.boolean(),
    }),
    async handler(db, args, ctx) {
      // Audit 2026-11-25: the 25% wallet discount used to be granted to
      // anyone who passed any account id in buyerAccountId. Now the
      // discount only applies when the caller presents the session
      // token of that same account. Guest buys (buyerAccountId null)
      // stay possible, at full price.
      let walletDiscount = false;
      let buyerAccountId: number | null = null;
      // Holder name 2026-11-29: the server used to store the
      // client-supplied holder name verbatim, and a "1" reached it —
      // the live door scan then greeted the holder as "Welcome in, 1".
      // A signed-in buy is named after the signed-in member, so the
      // client cannot smuggle an account id or any other value in as
      // the holder name. Guest buys keep the typed name as before.
      let holderName = args.holderName;
      if (args.buyerAccountId !== null) {
        const profile = await requireSessionProfile(db, ctx);
        if (profile.accountId !== args.buyerAccountId) {
          throw new Error("That wallet discount belongs to another member. Sign in as that member first.");
        }
        const sessionName = profile.displayName.trim();
        if (sessionName !== "") holderName = sessionName;
        const accs = await db
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.id, args.buyerAccountId));
        walletDiscount = accs[0]?.walletConnected === 1;
        buyerAccountId = args.buyerAccountId;
      }
      const types = await db
        .select()
        .from(schema.ticketTypes)
        .where(eq(schema.ticketTypes.id, args.ticketTypeId));
      const type = types[0];
      if (!type) throw new Error("That ticket type no longer exists.");
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, type.eventId));
      const ev = evs[0];
      if (!ev || ev.status !== "live") {
        throw new Error("This event is not on sale right now.");
      }
      // Security fix chain 2026-11-29 (C5): whether the event lives on
      // Tari comes from the EVENT row, not the client and not the
      // global config. An on-chain event refuses app-record tickets:
      // a buy with no payment id is refused server-side (the old
      // stop-and-ask guard was client-only), and an app-only event
      // refuses a payment id. The 25% wallet discount never applies
      // on Tari: the template takes the full face price fixed when
      // the event was created, and recording 7.5 would say the member
      // paid less than the template took.
      const onChainEvent = (ev.componentAddress ?? "") !== "";
      if (onChainEvent && args.txId === "") {
        throw new Error(
          "This event lives on Tari, so a ticket needs a real on-chain payment. Pay with your wallet first, then buy with that payment.",
        );
      }
      if (!onChainEvent && args.txId !== "") {
        throw new Error(
          "This event does not live on Tari, so it cannot take an on-chain payment.",
        );
      }
      const cfgRows = await db
        .select()
        .from(schema.tariConfig)
        .where(eq(schema.tariConfig.id, 1));
      const network = onChainEvent ? (cfgRows[0]?.network ?? "esmeralda") : "";
      let priceCharged = walletDiscount
        ? walletPriceOf(type.priceTari)
        : type.priceTari;
      let discount = Math.round((type.priceTari - priceCharged) * 100) / 100;
      if (onChainEvent) {
        priceCharged = type.priceTari;
        discount = 0;
        walletDiscount = false;
      }
      // Security fix chain 2026-11-29 (M2): the buy reference must be
      // one the server issued for THIS ticket type and THIS buyer
      // (startBuyIntent). A replay returns the ticket already issued
      // for it — but only to the same buyer — and never re-checks the
      // payment or counts against the sold-out limit.
      const idempotencyKey = args.idempotencyKey;
      const intentRows = await db
        .select()
        .from(schema.buyIntents)
        .where(eq(schema.buyIntents.key, idempotencyKey));
      const intent = intentRows[0];
      if (!intent) {
        throw new Error("That buy reference was not issued by this server. Start the buy again.");
      }
      if (intent.ticketTypeId !== type.id) {
        throw new Error("That buy reference is for a different ticket type. Start the buy again.");
      }
      if (intent.buyerAccountId !== buyerAccountId) {
        throw new Error("That buy reference belongs to another buyer. Start the buy again.");
      }
      if (intent.expiresAt.getTime() <= Date.now()) {
        throw new Error("That buy reference has run out of time. Start the buy again.");
      }
      const replayResponse = (row: typeof schema.tickets.$inferSelect) => ({
        id: row.id,
        code: row.code,
        txId: row.txId,
        network: row.network,
        priceChargedTari: row.priceLockedTari,
        discountTari: row.discountTari,
        walletDiscount: row.discountTari > 0,
      });
      // The transaction runner and the db share the select API.
      const findByKey = async (runner: any) =>
        (
          await runner
            .select()
            .from(schema.tickets)
            .where(eq(schema.tickets.idempotencyKey, idempotencyKey))
        )[0] ?? null;
      const existing = await findByKey(db);
      if (existing) {
        if (existing.buyerAccountId !== buyerAccountId) {
          throw new Error("That buy already belongs to another member.");
        }
        return replayResponse(existing);
      }
      if (onChainEvent) {
        // H1: one on-chain payment backs exactly one ticket. The
        // partial UNIQUE index on tickets.tx_id is the backstop; this
        // lookup is the plain-words refusal.
        const used = await db
          .select()
          .from(schema.tickets)
          .where(eq(schema.tickets.txId, args.txId));
        if (used[0]) {
          throw new Error("That payment was already used for a ticket. Each on-chain payment buys one ticket.");
        }
        await verifyOnChainPayment(
          args.txId,
          network,
          ev.componentAddress ?? "",
          type.priceTari,
        );
      }
      // Audit 2026-11-25: the sold-out check and the insert used to be
      // two separate statements, so two simultaneous buys could both
      // pass the check and oversell a type. They now run in one
      // transaction, so the count is re-read inside it. The replay
      // lookup runs inside the same transaction, before the sold-out
      // check, so a replay is answered even when the type has since
      // sold out.
      let result: ReturnType<typeof replayResponse> | null = null;
      try {
        result = await db.transaction(async (tx) => {
          const existing = await findByKey(tx);
          if (existing) return replayResponse(existing);
          const sold = await tx
            .select()
            .from(schema.tickets)
            .where(eq(schema.tickets.ticketTypeId, type.id));
          const activeCount = sold.filter((t) => t.status !== "refunded").length;
          if (activeCount >= type.quantity) {
            throw new Error("That ticket type is sold out.");
          }
          const ticketCode = code("DL");
          const inserted = await tx
            .insert(schema.tickets)
            .values({
              eventId: ev.id,
              ticketTypeId: type.id,
              code: ticketCode,
              holderName,
              source: "buy",
              priceLockedTari: priceCharged,
              discountTari: discount,
              paidWithWallet: onChainEvent || walletDiscount ? 1 : 0,
              fiatLocked: type.fiatLabel,
              status: "valid",
              txId: onChainEvent ? args.txId : "",
              network,
              buyerAccountId,
              idempotencyKey,
            })
            .returning({ id: schema.tickets.id });
          const id = inserted[0]?.id;
          if (!id) return null;
          return {
            id,
            code: ticketCode,
            txId: onChainEvent ? args.txId : "",
            network,
            priceChargedTari: priceCharged,
            discountTari: discount,
            walletDiscount,
          };
        });
      } catch (e) {
        // UNIQUE backstops: a concurrent replay inserted between our
        // lookup and our insert, so our insert hit the index; or a
        // concurrent buy already used this txId. The failed insert
        // rolled back; re-read and return the ticket that won, or
        // refuse the reused payment in plain words.
        const chain = errorMessageChain(e);
        if (chain.includes("tx_id")) {
          throw new Error("That payment was already used for a ticket. Each on-chain payment buys one ticket.");
        }
        if (chain.includes("UNIQUE constraint failed")) {
          const existing = await findByKey(db);
          if (existing) return replayResponse(existing);
        }
        throw e;
      }
      if (!result) throw new Error("Could not issue the ticket.");
      ctx.invalidateQueries();
      return result;
    },
  },

  createClaimLink: {
    description: "Creates a walletless claim link that works once for a ticket type. Only the event's organiser (or the admin) can create one, and only for a live event.",
    input: z.object({ ticketTypeId: z.number().int().positive() }),
    response: z.object({ id: z.number(), code: z.string() }),
    async handler(db, args, ctx) {
      const types = await db
        .select()
        .from(schema.ticketTypes)
        .where(eq(schema.ticketTypes.id, args.ticketTypeId));
      const type = types[0];
      if (!type) throw new Error("That ticket type no longer exists.");
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, type.eventId));
      const ev = evs[0];
      if (!ev || ev.status !== "live") {
        throw new Error("That event is not on sale right now.");
      }
      // Security fix chain 2026-11-29 (C3): an anonymous caller used
      // to mint unlimited claim links for any event. Only the
      // organiser can create one now.
      await requireEventOrganiser(db, ctx, ev);
      const claimCode = code("CLAIM");
      const inserted = await db
        .insert(schema.claimLinks)
        .values({
          eventId: type.eventId,
          ticketTypeId: type.id,
          code: claimCode,
          used: 0,
          usedBy: "",
        })
        .returning({ id: schema.claimLinks.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not create the claim link.");
      ctx.invalidateQueries();
      return { id: row.id, code: claimCode };
    },
  },

  claimTicket: {
    description: "Redeems a claim link that works once and mints the ticket to the signed-in holder, no wallet needed. The claimer must be signed in first, and the ticket is named after their profile, so a link cannot mint tickets for strangers.",
    input: z.object({
      claimCode: z.string().trim().min(4).max(40),
      holderName: z.string().trim().min(1).max(40),
    }),
    response: z.object({ id: z.number(), code: z.string() }),
    async handler(db, args, ctx) {
      // Security fix chain 2026-11-29 (C3): an anonymous caller used
      // to mint unlimited valid tickets with no payment and no
      // capacity check. Claiming now needs a signed-in member, and
      // the ticket belongs to that member's account.
      const profile = await requireSessionProfile(db, ctx);
      if (profile.accountId === null) {
        throw new Error("Sign in first, then claim this ticket.");
      }
      checkActionRateLimit(
        `claim:${profile.accountId}`,
        20,
        60 * 1000,
        "Too many claims. Wait a minute and try again.",
      );
      const holderName = profile.displayName.trim() || args.holderName;
      const links = await db
        .select()
        .from(schema.claimLinks)
        .where(eq(schema.claimLinks.code, args.claimCode.trim().toUpperCase()));
      const link = links[0];
      if (!link) throw new Error("That claim link was not found. Check the code and try again.");
      if (link.used === 1) throw new Error("That claim link has already been used. Each link mints one ticket.");
      const types = await db
        .select()
        .from(schema.ticketTypes)
        .where(eq(schema.ticketTypes.id, link.ticketTypeId));
      const type = types[0];
      if (!type) throw new Error("That ticket type no longer exists.");
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, link.eventId));
      const ev = evs[0];
      if (!ev || ev.status !== "live") {
        throw new Error("That event is not on sale right now.");
      }
      if ((ev.componentAddress ?? "") !== "") {
        throw new Error("That event lives on Tari, so its tickets can only come from a real on-chain payment, not a claim link.");
      }
      const ticketCode = code("DL");
      // Audit 2026-11-25: claim the link first, conditional on it
      // still being unused, and mint the ticket in the same
      // transaction. Two simultaneous claims can no longer both mint.
      // Security fix chain 2026-11-29 (C3): the sold-out count is
      // re-read inside the same transaction, so a claim cannot mint
      // past the type's quantity.
      const row = await db.transaction(async (tx) => {
        const claimed = await tx
          .update(schema.claimLinks)
          .set({ used: 1, usedBy: holderName })
          .where(
            and(eq(schema.claimLinks.id, link.id), eq(schema.claimLinks.used, 0)),
          )
          .returning({ id: schema.claimLinks.id });
        if (claimed.length === 0) {
          throw new Error("That claim link has already been used. Each link mints one ticket.");
        }
        const sold = await tx
          .select()
          .from(schema.tickets)
          .where(eq(schema.tickets.ticketTypeId, type.id));
        if (sold.filter((t) => t.status !== "refunded").length >= type.quantity) {
          throw new Error("That ticket type is sold out.");
        }
        const inserted = await tx
          .insert(schema.tickets)
          .values({
            eventId: link.eventId,
            ticketTypeId: type.id,
            code: ticketCode,
            holderName,
            source: "claim",
            priceLockedTari: type.priceTari,
            fiatLocked: type.fiatLabel,
            status: "valid",
            buyerAccountId: profile.accountId,
          })
          .returning({ id: schema.tickets.id });
        return inserted[0] ?? null;
      });
      if (!row) throw new Error("Could not mint the claimed ticket.");
      ctx.invalidateQueries();
      return { id: row.id, code: ticketCode };
    },
  },

  listClaimLinks: {
    description: "Lists claim links for one event with used state.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      links: z.array(
        z.object({
          id: z.number(),
          code: z.string(),
          ticketTypeId: z.number(),
          used: z.boolean(),
          usedBy: z.string(),
        }),
      ),
    }),
    async handler(db, args, ctx) {
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      if (!evs[0]) throw new Error("That event does not exist.");
      // Security fix chain 2026-11-29 (C3): claim codes are bearer
      // credentials for a free ticket — only the organiser sees them.
      await requireEventOrganiser(db, ctx, evs[0]);
      const rows = await db
        .select()
        .from(schema.claimLinks)
        .where(eq(schema.claimLinks.eventId, args.eventId))
        .orderBy(desc(schema.claimLinks.id));
      return {
        links: rows.map((r) => ({
          id: r.id,
          code: r.code,
          ticketTypeId: r.ticketTypeId,
          used: r.used === 1,
          usedBy: r.usedBy,
        })),
      };
    },
  },

  listMyTickets: {
    description: "Lists every ticket issued in this app with its event, status and collectible.",
    input: z.object({}),
    response: z.object({
      tickets: z.array(
        z.object({
          id: z.number(),
          eventId: z.number(),
          eventTitle: z.string(),
          eventStartsAt: z.string(),
          venueName: z.string(),
          typeName: z.string(),
          code: z.string(),
          holderName: z.string(),
          source: z.enum(["buy", "claim", "split"]),
          priceLockedTari: z.number(),
          discountTari: z.number(),
          paidWithWallet: z.boolean(),
          fiatLocked: z.string(),
          status: z.enum(["valid", "checked_in", "refunded", "resold"]),
          resalePrice: z.number().nullable(),
          txId: z.string(),
          network: z.string(),
          hasCollectible: z.boolean(),
        }),
      ),
    }),
    async handler(db, _args, ctx) {
      const profile = await requireSessionProfile(db, ctx);
      if (profile.accountId === null) {
        throw new Error("Join first, then your tickets show here.");
      }
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.buyerAccountId, profile.accountId))
        .orderBy(desc(schema.tickets.id));
      const cols = await db.select().from(schema.collectibles);
      const out = [];
      for (const t of rows) {
        const evs = await db
          .select()
          .from(schema.events)
          .where(eq(schema.events.id, t.eventId));
        const types = await db
          .select()
          .from(schema.ticketTypes)
          .where(eq(schema.ticketTypes.id, t.ticketTypeId));
        const ev = evs[0];
        const ty = types[0];
        out.push({
          id: t.id,
          eventId: t.eventId,
          eventTitle: ev?.title ?? "Event",
          eventStartsAt: ev ? ev.startsAt.toISOString() : "",
          venueName: ev?.venueName ?? "",
          typeName: ty?.name ?? "Ticket",
          code: t.code,
          holderName: t.holderName,
          source: t.source,
          priceLockedTari: t.priceLockedTari,
          discountTari: t.discountTari,
          paidWithWallet: t.paidWithWallet === 1,
          fiatLocked: t.fiatLocked,
          status: t.status,
          resalePrice: t.resalePrice,
          txId: t.txId,
          network: t.network,
          hasCollectible: cols.some((c) => c.ticketId === t.id),
        });
      }
      return { tickets: out };
    },
  },

  refundTicket: {
    description: "Refunds a valid ticket in full before the event's refund cutoff.",
    input: z.object({
      ticketId: z.number().int().positive(),
      // A ticket bought while signed in is owned by its account. A
      // guest ticket has no owner, so the door code itself is the
      // proof: the caller must present it.
      ticketCode: z.string().trim().max(40).optional().default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, args.ticketId));
      const t = rows[0];
      if (!t) throw new Error("Ticket not found.");
      // Security fix chain 2026-11-29 (H4): the old check only fired
      // when buyerAccountId was non-null, so ANY signed-in member
      // could refund a guest, claim or split ticket. Ownership is now
      // required: the buyer's account, or the ticket code for a
      // ticket with no owner.
      if (t.buyerAccountId !== null) {
        if (t.buyerAccountId !== profile.accountId) {
          throw new Error("That ticket belongs to another member.");
        }
      } else if (
        args.ticketCode.trim().toUpperCase() !== t.code.trim().toUpperCase()
      ) {
        throw new Error("That ticket has no signed-in owner, so its door code is the proof. Enter the code to refund it.");
      }
      if (t.status !== "valid") throw new Error("Only a valid, unused ticket can be refunded.");
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, t.eventId));
      const ev = evs[0];
      if (ev) {
        const cutoff =
          ev.startsAt.getTime() - ev.refundCutoffHours * 3600_000;
        if (Date.now() > cutoff) {
          throw new Error(
            `The refund cutoff for this event has passed (${ev.refundCutoffHours}h before doors).`,
          );
        }
      }
      await db
        .update(schema.tickets)
        .set({ status: "refunded" })
        .where(eq(schema.tickets.id, t.id));
      // A refunded ticket cannot stay on the resale market.
      await db
        .update(schema.resaleListings)
        .set({ status: "cancelled" })
        .where(
          and(
            eq(schema.resaleListings.ticketId, t.id),
            eq(schema.resaleListings.status, "open"),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  resellTicket: {
    description: "Resells a ticket to a new holder at or below face value (the cap is enforced here).",
    input: z.object({
      ticketId: z.number().int().positive(),
      priceTari: z.number().min(0).max(1000000),
      newHolderName: z.string().trim().min(1).max(40),
      // See refundTicket: a ticket with no signed-in owner is proved
      // by its door code.
      ticketCode: z.string().trim().max(40).optional().default(""),
    }),
    response: z.object({ ok: z.literal(true), code: z.string() }),
    async handler(db, args, ctx): Promise<{ ok: true; code: string }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, args.ticketId));
      const t = rows[0];
      if (!t) throw new Error("Ticket not found.");
      // Security fix chain 2026-11-29 (H4): same ownership rule as
      // refundTicket — the buyer's account, or the door code for a
      // ticket with no owner.
      if (t.buyerAccountId !== null) {
        if (t.buyerAccountId !== profile.accountId) {
          throw new Error("That ticket belongs to another member.");
        }
      } else if (
        args.ticketCode.trim().toUpperCase() !== t.code.trim().toUpperCase()
      ) {
        throw new Error("That ticket has no signed-in owner, so its door code is the proof. Enter the code to resell it.");
      }
      if (t.status !== "valid") throw new Error("Only a valid ticket can be resold.");
      if (args.priceTari > t.priceLockedTari) {
        throw new Error(
          `Resale is capped at face value (${t.priceLockedTari} TARI). Scalping above face value is blocked.`,
        );
      }
      const newCode = code("DL");
      await db
        .update(schema.tickets)
        .set({
          status: "resold",
          holderName: args.newHolderName,
          resalePrice: args.priceTari,
          code: newCode,
        })
        .where(eq(schema.tickets.id, t.id));
      ctx.invalidateQueries();
      return { ok: true, code: newCode };
    },
  },

  createResaleListing: {
    description: "Lists a valid ticket on the resale market at or under the price it was bought for. The face value cap is enforced here, so a listing above the price paid is refused.",
    input: z.object({
      ticketId: z.number().int().positive(),
      priceTari: z.number().min(0).max(1000000),
      // See refundTicket: a ticket with no signed-in owner is proved
      // by its door code.
      ticketCode: z.string().trim().max(40).optional().default(""),
    }),
    response: z.object({ ok: z.literal(true), id: z.number() }),
    async handler(db, args, ctx): Promise<{ ok: true; id: number }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, args.ticketId));
      const t = rows[0];
      if (!t) throw new Error("Ticket not found.");
      // Security fix chain 2026-11-29 (H5): only the ticket's owner
      // can list it — any signed-in member used to be able to.
      if (t.buyerAccountId !== null) {
        if (t.buyerAccountId !== profile.accountId) {
          throw new Error("That ticket belongs to another member.");
        }
      } else if (
        args.ticketCode.trim().toUpperCase() !== t.code.trim().toUpperCase()
      ) {
        throw new Error("That ticket has no signed-in owner, so its door code is the proof. Enter the code to list it.");
      }
      if (t.status !== "valid") {
        throw new Error("Only a valid ticket can go on the resale market.");
      }
      if (args.priceTari > t.priceLockedTari) {
        throw new Error(
          `Resale is capped at the price paid (${t.priceLockedTari} TARI). List at or under that and the listing goes live.`,
        );
      }
      const existing = await db
        .select()
        .from(schema.resaleListings)
        .where(
          and(
            eq(schema.resaleListings.ticketId, t.id),
            eq(schema.resaleListings.status, "open"),
          ),
        );
      if (existing[0]) {
        throw new Error("That ticket is already on the resale market.");
      }
      const inserted = await db
        .insert(schema.resaleListings)
        .values({
          ticketId: t.id,
          eventId: t.eventId,
          sellerName: t.holderName,
          priceTari: args.priceTari,
          status: "open",
          buyerName: "",
        })
        .returning({ id: schema.resaleListings.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not list that ticket.");
      ctx.invalidateQueries();
      return { ok: true, id: row.id };
    },
  },

  listResaleMarket: {
    description: "Lists the resale market: open listings with the face value each ticket was bought at, plus the most recent sales.",
    input: z.object({}),
    response: z.object({
      listings: z.array(
        z.object({
          id: z.number(),
          ticketId: z.number(),
          eventId: z.number(),
          eventTitle: z.string(),
          eventStartsAt: z.string(),
          typeName: z.string(),
          sellerName: z.string(),
          priceTari: z.number(),
          faceValueTari: z.number(),
          fiatLocked: z.string(),
          status: z.enum(["open", "sold", "cancelled"]),
          buyerName: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(db, _args, _ctx) {
      const rows = await db
        .select()
        .from(schema.resaleListings)
        .orderBy(desc(schema.resaleListings.id));
      const open = rows.filter((r) => r.status === "open");
      const done = rows.filter((r) => r.status !== "open").slice(0, 10);
      const out = [];
      for (const r of [...open, ...done]) {
        const tix = await db
          .select()
          .from(schema.tickets)
          .where(eq(schema.tickets.id, r.ticketId));
        const t = tix[0];
        const evs = await db
          .select()
          .from(schema.events)
          .where(eq(schema.events.id, r.eventId));
        const types = t
          ? await db
              .select()
              .from(schema.ticketTypes)
              .where(eq(schema.ticketTypes.id, t.ticketTypeId))
          : [];
        out.push({
          id: r.id,
          ticketId: r.ticketId,
          eventId: r.eventId,
          eventTitle: evs[0]?.title ?? "Event",
          eventStartsAt: evs[0] ? evs[0].startsAt.toISOString() : "",
          typeName: types[0]?.name ?? "Ticket",
          sellerName: r.sellerName,
          priceTari: r.priceTari,
          faceValueTari: t?.priceLockedTari ?? r.priceTari,
          fiatLocked: t?.fiatLocked ?? "",
          status: r.status,
          buyerName: r.buyerName,
          createdAt: r.createdAt.toISOString(),
        });
      }
      return { listings: out };
    },
  },

  buyResaleListing: {
    description: "Buys an open resale listing: the ticket moves to the buyer under a fresh door code at the listed price, which is never above the price it was first bought for.",
    input: z.object({
      listingId: z.number().int().positive(),
      buyerName: z.string().trim().min(1).max(40),
    }),
    response: z.object({ ok: z.literal(true), code: z.string() }),
    async handler(db, args, ctx): Promise<{ ok: true; code: string }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      if (profile.accountId === null) {
        throw new Error("Sign in first, then buy a resale ticket.");
      }
      const buyerName = profile.displayName.trim() || args.buyerName;
      const rows = await db
        .select()
        .from(schema.resaleListings)
        .where(eq(schema.resaleListings.id, args.listingId));
      const listing = rows[0];
      if (!listing) throw new Error("That listing is no longer there.");
      if (listing.status !== "open") {
        throw new Error("That listing has already gone.");
      }
      const tix = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, listing.ticketId));
      const t = tix[0];
      if (!t || t.status !== "valid") {
        await db
          .update(schema.resaleListings)
          .set({ status: "cancelled" })
          .where(eq(schema.resaleListings.id, listing.id));
        throw new Error("That ticket is no longer valid, so the listing has been closed.");
      }
      // Security fix chain 2026-11-29 (M13): the self-buy check is by
      // account id, not a display-name string the buyer controls.
      if (t.buyerAccountId !== null && t.buyerAccountId === profile.accountId) {
        throw new Error("That is your own listing. Cancel it if you want the ticket back.");
      }
      if (
        t.buyerAccountId === null &&
        t.holderName.trim().toLowerCase() === buyerName.trim().toLowerCase()
      ) {
        throw new Error("That is your own listing. Cancel it if you want the ticket back.");
      }
      if (listing.priceTari > t.priceLockedTari) {
        throw new Error("That listing sits above the price paid, so it cannot be sold.");
      }
      const newCode = code("DL");
      // Security fix chain 2026-11-29 (M13): the ticket move and the
      // listing close run in ONE transaction, and ownership actually
      // transfers — the ticket's buyer becomes the buyer, under a
      // fresh code, at the listed price. The old code updated the two
      // rows separately and never moved buyerAccountId, so the buyer
      // never owned the ticket. Both updates are conditional: if
      // either row moved under us, the whole sale rolls back.
      const outcome = await db.transaction(async (tx) => {
        const moved = await tx
          .update(schema.tickets)
          .set({
            status: "valid",
            holderName: buyerName,
            buyerAccountId: profile.accountId,
            resalePrice: listing.priceTari,
            code: newCode,
          })
          .where(
            and(eq(schema.tickets.id, t.id), eq(schema.tickets.status, "valid")),
          )
          .returning({ id: schema.tickets.id });
        if (moved.length === 0) return false;
        const closed = await tx
          .update(schema.resaleListings)
          .set({ status: "sold", buyerName, soldAt: new Date() })
          .where(
            and(
              eq(schema.resaleListings.id, listing.id),
              eq(schema.resaleListings.status, "open"),
            ),
          )
          .returning({ id: schema.resaleListings.id });
        return closed.length > 0;
      });
      if (!outcome) {
        throw new Error("That listing has already gone.");
      }
      ctx.invalidateQueries();
      return { ok: true, code: newCode };
    },
  },

  cancelResaleListing: {
    description: "Takes an open resale listing off the market. The ticket stays with its holder.",
    input: z.object({
      listingId: z.number().int().positive(),
      // See refundTicket: a ticket with no signed-in owner is proved
      // by its door code.
      ticketCode: z.string().trim().max(40).optional().default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const rows = await db
        .select()
        .from(schema.resaleListings)
        .where(eq(schema.resaleListings.id, args.listingId));
      const listing = rows[0];
      if (!listing) throw new Error("That listing is no longer there.");
      if (listing.status !== "open") {
        throw new Error("That listing has already closed.");
      }
      // Security fix chain 2026-11-29 (H5): only the ticket's owner
      // can cancel its listing — any signed-in member used to be able to.
      const tix = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, listing.ticketId));
      const t = tix[0];
      if (t) {
        if (t.buyerAccountId !== null) {
          if (t.buyerAccountId !== profile.accountId) {
            throw new Error("That listing belongs to another member.");
          }
        } else if (
          args.ticketCode.trim().toUpperCase() !== t.code.trim().toUpperCase()
        ) {
          throw new Error("That listing has no signed-in owner, so its door code is the proof. Enter the code to cancel it.");
        }
      }
      await db
        .update(schema.resaleListings)
        .set({ status: "cancelled" })
        .where(eq(schema.resaleListings.id, listing.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  checkIn: {
    description: "Door scan: verifies that a ticket code proves holding and validity in one call, marks it used and mints the proof of attendance collectible.",
    input: z.object({
      eventId: z.number().int().positive(),
      ticketCode: z.string().trim().min(4).max(40),
      offline: z.boolean(),
    }),
    response: z.object({
      result: z.enum(["valid", "already_used", "invalid", "queued"]),
      holderName: z.string(),
      collectibleMinted: z.boolean(),
    }),
    async handler(db, args, ctx): Promise<{
      result: "valid" | "already_used" | "invalid" | "queued";
      holderName: string;
      collectibleMinted: boolean;
    }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      const ev = evs[0];
      if (!ev) {
        return { result: "invalid", holderName: "", collectibleMinted: false };
      }
      // Security fix chain 2026-11-29 (H11): only the event's
      // organiser (or the admin) runs the door. Any signed-in member
      // used to be able to burn anyone's ticket with its code.
      await requireEventOrganiser(db, ctx, ev);
      // H11/M1: a door code is a bearer credential, so guessing is
      // throttled per door account.
      checkActionRateLimit(
        `checkin:${profile.accountId}`,
        60,
        60 * 1000,
        "Too many scans. Wait a minute and try again.",
      );
      // Security fix chain 2026-11-29 (M7): the door only runs for a
      // live event.
      if (ev.status !== "live") {
        return { result: "invalid", holderName: "", collectibleMinted: false };
      }
      const clean = args.ticketCode.trim().toUpperCase();
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(
          and(
            eq(schema.tickets.eventId, args.eventId),
            eq(schema.tickets.code, clean),
          ),
        );
      const t = rows[0];
      if (args.offline) {
        // Audit 2026-11-29 (item 10c): an offline scan used to queue
        // any code without checking it, so a mistyped code sat in the
        // queue until sync and only then came back invalid. A code
        // with no ticket behind it is refused now, before queueing.
        if (!t || t.status === "refunded") {
          throw new Error(
            "We could not find a ticket with that code for this event, so nothing was queued. Please check the code and try again.",
          );
        }
        // Security fix chain 2026-11-29 (M6): one queued row per
        // (event, code) — scanning the same code twice while it is
        // already queued is a no-op, not a second row.
        const alreadyQueued = await db
          .select()
          .from(schema.offlineQueue)
          .where(
            and(
              eq(schema.offlineQueue.eventId, args.eventId),
              eq(schema.offlineQueue.ticketCode, clean),
              eq(schema.offlineQueue.result, "queued"),
            ),
          );
        if (!alreadyQueued[0]) {
          await db.insert(schema.offlineQueue).values({
            eventId: args.eventId,
            ticketCode: clean,
            result: "queued",
          });
        }
        ctx.invalidateQueries();
        return { result: "queued", holderName: "", collectibleMinted: false };
      }
      if (!t || t.status === "refunded") {
        return { result: "invalid", holderName: "", collectibleMinted: false };
      }
      const doorName = await buyerDisplayName(db, t);
      if (t.status === "checked_in") {
        return {
          result: "already_used",
          holderName: doorName,
          collectibleMinted: false,
        };
      }
      // Security fix chain 2026-11-29 (M7): a resold ticket is a live
      // ticket under a new holder, so it checks in like a valid one.
      // The old code only accepted "valid", so every resold ticket
      // read as "already used" at the door.
      if (t.status !== "valid" && t.status !== "resold") {
        return { result: "invalid", holderName: "", collectibleMinted: false };
      }
      // Audit 2026-11-25: the status update is conditional on the
      // ticket still being valid, so two simultaneous scans of one
      // code cannot both succeed and mint two collectibles.
      // Audit 2026-11-29 (item 10b): the conditional update and the
      // collectible insert used to be two separate statements, so a
      // crash between them could leave a ticket checked in with no
      // collectible, or a retry could mint a second one. They now run
      // in one transaction, and the insert also guards on an existing
      // collectible for the ticket, so a collectible minted before
      // this fix is never duplicated.
      const outcome = await db.transaction(async (tx) => {
        const updated = await tx
          .update(schema.tickets)
          .set({ status: "checked_in", checkedInAt: new Date() })
          .where(
            and(
              eq(schema.tickets.id, t.id),
              inArray(schema.tickets.status, ["valid", "resold"]),
            ),
          )
          .returning({ id: schema.tickets.id });
        if (updated.length === 0) {
          return { checkedIn: false, minted: false };
        }
        const existing = await tx
          .select()
          .from(schema.collectibles)
          .where(eq(schema.collectibles.ticketId, t.id));
        if (existing.length > 0) {
          return { checkedIn: true, minted: false };
        }
        const evs = await tx
          .select()
          .from(schema.events)
          .where(eq(schema.events.id, args.eventId));
        await tx.insert(schema.collectibles).values({
          ticketId: t.id,
          eventId: args.eventId,
          name: `${evs[0]?.title ?? "Event"} · Proof of Attendance`,
        });
        return { checkedIn: true, minted: true };
      });
      if (!outcome.checkedIn) {
        return {
          result: "already_used",
          holderName: doorName,
          collectibleMinted: false,
        };
      }
      ctx.invalidateQueries();
      return {
        result: "valid",
        holderName: doorName,
        collectibleMinted: outcome.minted,
      };
    },
  },

  syncOfflineQueue: {
    description: "Reconciles queued offline door scans against the saved tickets and reports each result.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      results: z.array(
        z.object({ ticketCode: z.string(), result: z.string() }),
      ),
    }),
    async handler(db, args, ctx) {
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      if (!evs[0]) throw new Error("That event does not exist.");
      // Security fix chain 2026-11-29 (H11): syncing the door queue
      // is a door action — organiser only.
      await requireEventOrganiser(db, ctx, evs[0]);
      const queued = await db
        .select()
        .from(schema.offlineQueue)
        .where(
          and(
            eq(schema.offlineQueue.eventId, args.eventId),
            eq(schema.offlineQueue.result, "queued"),
          ),
        )
        .orderBy(asc(schema.offlineQueue.id));
      const results: { ticketCode: string; result: string }[] = [];
      for (const q of queued) {
        const rows = await db
          .select()
          .from(schema.tickets)
          .where(
            and(
              eq(schema.tickets.eventId, args.eventId),
              eq(schema.tickets.code, q.ticketCode),
            ),
          );
        const t = rows[0];
        let result = "invalid";
        if (t && (t.status === "valid" || t.status === "resold")) {
          // Security fix chain 2026-11-29 (M6): the status update and
          // the collectible insert run in ONE transaction with the
          // same dup guard as checkIn, so a crash between them cannot
          // lose the collectible or mint a second one.
          result = await db.transaction(async (tx) => {
            const synced = await tx
              .update(schema.tickets)
              .set({ status: "checked_in", checkedInAt: new Date() })
              .where(
                and(
                  eq(schema.tickets.id, t.id),
                  inArray(schema.tickets.status, ["valid", "resold"]),
                ),
              )
              .returning({ id: schema.tickets.id });
            if (synced.length === 0) return "already used";
            const existing = await tx
              .select()
              .from(schema.collectibles)
              .where(eq(schema.collectibles.ticketId, t.id));
            if (existing.length === 0) {
              await tx.insert(schema.collectibles).values({
                ticketId: t.id,
                eventId: args.eventId,
                name: `${evs[0]?.title ?? "Event"} · Proof of Attendance`,
              });
            }
            return "valid, checked in on sync, collectible minted";
          });
        } else if (t && t.status === "checked_in") {
          result = "already used";
        } else if (t && t.status === "refunded") {
          result = "invalid, refunded";
        }
        await db
          .update(schema.offlineQueue)
          .set({ result, syncedAt: new Date() })
          .where(eq(schema.offlineQueue.id, q.id));
        results.push({ ticketCode: q.ticketCode, result });
      }
      ctx.invalidateQueries();
      return { results };
    },
  },

  listOfflineQueue: {
    description: "Lists offline door scans for an event, queued and synced.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      items: z.array(
        z.object({
          id: z.number(),
          ticketCode: z.string(),
          result: z.string(),
          queuedAt: z.string(),
        }),
      ),
    }),
    async handler(db, args, ctx) {
      // Security fix chain 2026-11-29 (H11): the offline queue is a
      // door record — organiser only.
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      if (!evs[0]) throw new Error("That event does not exist.");
      await requireEventOrganiser(db, ctx, evs[0]);
      const rows = await db
        .select()
        .from(schema.offlineQueue)
        .where(eq(schema.offlineQueue.eventId, args.eventId))
        .orderBy(desc(schema.offlineQueue.id));
      return {
        items: rows.map((r) => ({
          id: r.id,
          ticketCode: r.ticketCode,
          result: r.result,
          queuedAt: r.queuedAt.toISOString(),
        })),
      };
    },
  },

  listCollectibles: {
    description: "Lists proof of attendance collectibles minted at the door.",
    input: z.object({}),
    response: z.object({
      collectibles: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          eventId: z.number(),
          mintedAt: z.string(),
        }),
      ),
    }),
    async handler(db, _args, _ctx) {
      const rows = await db
        .select()
        .from(schema.collectibles)
        .orderBy(desc(schema.collectibles.id));
      return {
        collectibles: rows.map((r) => ({
          id: r.id,
          name: r.name,
          eventId: r.eventId,
          mintedAt: r.mintedAt.toISOString(),
        })),
      };
    },
  },

  getGameProgress: {
    description: "The gaming layer with Soon, worked out only from real door check ins in the tickets table: your XP, check in count and streaks, the Soon quests with your progress towards each avatar frame, and the leaderboard of top holders by XP.",
    input: z.object({}),
    response: z.object({
      me: z.object({
        name: z.string(),
        xp: z.number(),
        checkIns: z.number(),
        currentStreak: z.number(),
        bestStreak: z.number(),
        frame: z.enum(["none", "bronze", "silver", "gold", "vip"]),
      }),
      quests: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          detail: z.string(),
          target: z.number(),
          progress: z.number(),
          done: z.boolean(),
          frame: z.enum(["bronze", "silver", "gold", "vip"]),
          claimed: z.boolean(),
        }),
      ),
      leaderboard: z.array(
        z.object({
          name: z.string(),
          xp: z.number(),
          checkIns: z.number(),
          bestStreak: z.number(),
        }),
      ),
    }),
    async handler(db, _args, ctx) {
      const tix = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.status, "checked_in"));
      // Security fix chain 2026-11-29 (H10): holders are keyed by
      // ACCOUNT id, not by display name. A display name is
      // user-controlled and non-unique, so renaming to a victim's name
      // used to claim their XP, quests and Soon. Tickets with no
      // signed-in owner (guest/claim/split mints from before this
      // fix) keep the legacy name key.
      const byHolder = new Map<
        string,
        { name: string; dates: Date[]; accountId: number | null }
      >();
      for (const t of tix) {
        if (!t.checkedInAt) continue;
        const key =
          t.buyerAccountId !== null
            ? `acc:${t.buyerAccountId}`
            : `name:${t.holderName.trim().toLowerCase()}`;
        if (t.buyerAccountId === null && !t.holderName.trim()) continue;
        const entry = byHolder.get(key) ?? {
          name: t.holderName.trim(),
          dates: [],
          accountId: t.buyerAccountId,
        };
        entry.dates.push(t.checkedInAt);
        byHolder.set(key, entry);
      }
      // Resolve account-keyed rows to the member's current profile
      // name, so a rename neither splits nor steals a leaderboard row.
      for (const entry of byHolder.values()) {
        if (entry.accountId !== null) {
          const prof = await getProfileRowForAccount(db, entry.accountId);
          if (prof && prof.displayName.trim()) {
            entry.name = prof.displayName.trim();
          }
        }
      }
      const board = Array.from(byHolder.values())
        .map((e) => ({ name: e.name, ...holderGameStats(e.dates) }))
        .sort((a, b) => b.xp - a.xp || b.checkIns - a.checkIns)
        .slice(0, 10);
      // Audit 2026-11-25: "me" is only filled in for the device
      // holding this profile's session token. Without it the caller
      // is anonymous and sees an empty "me", never another member's.
      let profile: Awaited<ReturnType<typeof getProfileRow>> = null;
      try {
        profile = await requireSessionProfile(db, ctx);
      } catch {
        profile = null;
      }
      const myKey = profile
        ? profile.accountId !== null
          ? `acc:${profile.accountId}`
          : `name:${profile.displayName.trim().toLowerCase()}`
        : null;
      const mine = myKey ? byHolder.get(myKey) : undefined;
      const myStats = holderGameStats(mine?.dates ?? []);
      const myFrame = profile?.frame ?? "none";
      const myRank = FRAME_RANK[myFrame] ?? 0;
      return {
        me: {
          name: profile?.displayName ?? "",
          xp: myStats.xp,
          checkIns: myStats.checkIns,
          currentStreak: myStats.currentStreak,
          bestStreak: myStats.bestStreak,
          frame: myFrame,
        },
        quests: QUESTS.map((q) => {
          const progress =
            q.metric === "checkIns" ? myStats.checkIns : myStats.bestStreak;
          return {
            id: q.id,
            title: q.title,
            detail: q.detail,
            target: q.target,
            progress: Math.min(progress, q.target),
            done: progress >= q.target,
            frame: q.frame,
            claimed: myRank >= (FRAME_RANK[q.frame] ?? 0),
          };
        }),
        leaderboard: board.map((b) => ({
          name: b.name,
          xp: b.xp,
          checkIns: b.checkIns,
          bestStreak: b.bestStreak,
        })),
      };
    },
  },

  claimQuestReward: {
    description: "Claims a finished Soon quest: checks the quest is truly done from real door check ins, then sets the avatar frame it unlocks on the profile. A quest that is not done is refused, and a frame you already outrank is left alone.",
    input: z.object({ questId: z.string().trim().min(1).max(40) }),
    response: z.object({
      ok: z.literal(true),
      frame: z.enum(["none", "bronze", "silver", "gold", "vip"]),
    }),
    async handler(db, args, ctx): Promise<{
      ok: true;
      frame: "none" | "bronze" | "silver" | "gold" | "vip";
    }> {
      // Security fix chain 2026-11-29 (H10): progress is counted from
      // the CLAIMANT's own check-ins, by account id — the old code
      // read the shared profile row and matched by display name, so
      // renaming to a frequent attendee's name claimed their rewards.
      // The frame is set on the caller's OWN profile row, not id 1.
      const quest = QUESTS.find((q) => q.id === args.questId);
      if (!quest) throw new Error("That quest is not on the board.");
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      if (!profile || !profile.displayName || profile.accountId === null) {
        throw new Error("Join first, then your check ins start counting.");
      }
      const tix = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.status, "checked_in"));
      const dates = tix
        .filter(
          (t) =>
            t.checkedInAt !== null &&
            (t.buyerAccountId !== null
              ? t.buyerAccountId === profile.accountId
              : t.holderName.trim().toLowerCase() ===
                profile.displayName.trim().toLowerCase()),
        )
        .map((t) => t.checkedInAt as Date);
      const stats = holderGameStats(dates);
      const progress =
        quest.metric === "checkIns" ? stats.checkIns : stats.bestStreak;
      if (progress < quest.target) {
        throw new Error(
          `Not yet. ${quest.title} needs ${quest.target}, and your real door check ins stand at ${progress}.`,
        );
      }
      const currentRank = FRAME_RANK[profile.frame] ?? 0;
      const rewardRank = FRAME_RANK[quest.frame] ?? 0;
      if (currentRank < rewardRank) {
        await db
          .update(schema.profiles)
          .set({ frame: quest.frame, updatedAt: new Date() })
          .where(eq(schema.profiles.id, profile.id));
        ctx.invalidateQueries();
        return { ok: true, frame: quest.frame };
      }
      return { ok: true, frame: profile.frame };
    },
  },

  getSoonStatus: {
    description: "Reads the limited edition Soon collectible state for the signed in holder: whether they hold a real ticket and so can claim, whether they already claimed their one, and how many holders have claimed in total.",
    input: z.object({}),
    response: z.object({
      eligible: z.boolean(),
      claimed: z.boolean(),
      claimedAt: z.string().nullable(),
      totalClaimed: z.number(),
    }),
    async handler(db, _args, ctx) {
      const claims = await db.select().from(schema.soonCollectibles);
      // Security fix chain 2026-11-29 (H10 + L5): Soon state is read
      // for the CALLER's session, by account id — the old code read
      // the shared profile row, so an anonymous caller saw another
      // member's eligibility and claim state, and a rename could
      // steal a claim.
      const resolved = await resolveSession(db, ctx);
      if (!resolved || resolved.profile.accountId === null) {
        return {
          eligible: false,
          claimed: false,
          claimedAt: null,
          totalClaimed: claims.length,
        };
      }
      const profile = resolved.profile;
      const myClaim = claims.find(
        (c) => c.accountId === profile.accountId,
      );
      const tix = await db.select().from(schema.tickets);
      const eligible = tix.some(
        (t) =>
          t.status !== "refunded" &&
          (t.buyerAccountId !== null
            ? t.buyerAccountId === profile.accountId
            : t.holderName.trim().toLowerCase() ===
              profile.displayName.trim().toLowerCase()),
      );
      return {
        eligible,
        claimed: myClaim !== undefined,
        claimedAt: myClaim ? myClaim.claimedAt.toISOString() : null,
        totalClaimed: claims.length,
      };
    },
  },

  claimSoonCollectible: {
    description: "Claims the one limited edition Soon collectible for a ticket holder. The holder must hold at least one real, unrefunded ticket under their name, and each holder gets exactly one, ever.",
    input: z.object({}),
    response: z.object({
      ok: z.literal(true),
      name: z.string(),
      claimedAt: z.string(),
    }),
    async handler(db, _args, ctx): Promise<{ ok: true; name: string; claimedAt: string }> {
      // Security fix chain 2026-11-29 (H10): eligibility and the
      // one-claim check are by account id — the old code matched by
      // display name, so renaming to a holder's name claimed their
      // Soon. Ownerless tickets keep the legacy name fallback.
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      if (!profile || profile.accountId === null) {
        throw new Error("Join first, hold a ticket, then Soon is yours to claim.");
      }
      const myKey = profile.displayName.trim().toLowerCase();
      const claims = await db.select().from(schema.soonCollectibles);
      const already = claims.find(
        (c) =>
          c.accountId === profile.accountId ||
          (c.accountId === null &&
            c.holderName.trim().toLowerCase() === myKey),
      );
      if (already) {
        throw new Error("You already hold your Soon. One each, that is the whole point of a limited edition.");
      }
      const tix = await db.select().from(schema.tickets);
      const mine = tix.find(
        (t) =>
          t.status !== "refunded" &&
          (t.buyerAccountId !== null
            ? t.buyerAccountId === profile.accountId
            : t.holderName.trim().toLowerCase() === myKey),
      );
      if (!mine) {
        throw new Error("Soon goes to ticket holders. Buy, claim or split a ticket first, then come back and claim.");
      }
      const inserted = await db
        .insert(schema.soonCollectibles)
        .values({
          accountId: profile.accountId,
          holderName: profile.displayName,
          ticketId: mine.id,
        })
        .returning({ claimedAt: schema.soonCollectibles.claimedAt });
      const row = inserted[0];
      ctx.invalidateQueries();
      return {
        ok: true,
        name: "Soon · Limited Edition",
        claimedAt: row ? row.claimedAt.toISOString() : new Date().toISOString(),
      };
    },
  },

  listFriends: {
    description: "Lists friends and pending requests with avatar settings.",
    input: z.object({}),
    response: z.object({
      friends: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          handle: z.string(),
          avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]),
          avatarGender: z.enum(["male", "female"]),
          avatarHue: z.number(),
          avatarImageUrl: z.string(),
          status: z.enum(["friend", "requested"]),
          showOnMap: z.boolean(),
        }),
      ),
    }),
    async handler(db, _args, ctx) {
      const rows = await db
        .select()
        .from(schema.friends)
        .orderBy(asc(schema.friends.name));
      const friends: {
        id: number; name: string; handle: string;
        avatarStyle: typeof rows[number]["avatarStyle"];
        avatarGender: typeof rows[number]["avatarGender"];
        avatarHue: number; avatarImageUrl: string;
        status: typeof rows[number]["status"]; showOnMap: boolean;
      }[] = [];
      for (const r of rows) {
        friends.push({
          id: r.id,
          name: r.name,
          handle: r.handle,
          avatarStyle: r.avatarStyle,
          avatarGender: r.avatarGender,
          avatarHue: r.avatarHue,
          avatarImageUrl: await avatarImageUrlOf(ctx, r.avatarImageKey),
          status: r.status,
          showOnMap: r.showOnMap === 1,
        });
      }
      return { friends };
    },
  },

  addFriend: {
    description: "Adds a friend by name and handle, or records an incoming request to accept.",
    input: z.object({
      name: z.string().trim().min(1).max(40),
      handle: z.string().trim().max(30),
      avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]),
      avatarGender: z.enum(["male", "female"]),
      avatarHue: z.number().int().min(0).max(360),
      status: z.enum(["friend", "requested"]),
      showOnMap: z.boolean(),
      ...avatarImageFields,
    }),
    response: z.object({ id: z.number() }),
    async handler(db, args, ctx) {
      await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      let avatarImageKey = "";
      if (args.avatarStyle === "upload") {
        if (!args.avatarImageDataBase64) {
          throw new Error("Pick a photo for this friend first, or choose a drawn look instead.");
        }
        avatarImageKey = await storeAvatarImage(ctx, args.avatarImageDataBase64, args.avatarImageMimeType || "image/jpeg", args.handle || args.name);
      }
      const inserted = await db
        .insert(schema.friends)
        .values({
          name: args.name,
          handle: args.handle,
          avatarStyle: args.avatarStyle,
          avatarGender: args.avatarGender,
          avatarHue: args.avatarHue,
          avatarImageKey,
          status: args.status,
          showOnMap: args.showOnMap ? 1 : 0,
        })
        .returning({ id: schema.friends.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not add that friend.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  },

  updateFriend: {
    description: "Accepts a friend request, removes a friend, or toggles their map visibility.",
    input: z.object({
      friendId: z.number().int().positive(),
      action: z.enum(["accept", "remove", "toggle_map"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      if (args.action === "remove") {
        await db
          .delete(schema.friends)
          .where(eq(schema.friends.id, args.friendId));
        await db
          .delete(schema.going)
          .where(eq(schema.going.friendId, args.friendId));
      } else if (args.action === "accept") {
        await db
          .update(schema.friends)
          .set({ status: "friend" })
          .where(eq(schema.friends.id, args.friendId));
      } else {
        const rows = await db
          .select()
          .from(schema.friends)
          .where(eq(schema.friends.id, args.friendId));
        const f = rows[0];
        if (f) {
          await db
            .update(schema.friends)
            .set({ showOnMap: f.showOnMap === 1 ? 0 : 1 })
            .where(eq(schema.friends.id, f.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  listGoing: {
    description: "Lists who is marked as going to an event (self and friends, opt in only).",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      going: z.array(
        z.object({
          friendId: z.number().nullable(),
          isSelf: z.boolean(),
          name: z.string(),
        }),
      ),
    }),
    async handler(db, args, ctx) {
      const rows = await db
        .select()
        .from(schema.going)
        .where(eq(schema.going.eventId, args.eventId));
      // Security fix chain 2026-11-29 (H7): a "going" row is labelled
      // with ITS owner's name, not the shared profile row's — the old
      // code showed every self-going row under whoever last signed in
      // on this device. Rows written before this fix carry no account
      // id and keep the legacy shared-row name.
      const resolved = await resolveSession(db, ctx);
      const profile = await getProfileRow(db);
      const out: { friendId: number | null; isSelf: boolean; name: string }[] =
        [];
      for (const g of rows) {
        if (g.isSelf === 1) {
          if (g.accountId !== null) {
            const owner = await getProfileRowForAccount(db, g.accountId);
            out.push({
              friendId: null,
              isSelf:
                resolved !== null &&
                resolved.profile.accountId === g.accountId,
              name: owner?.displayName?.trim() || "A member",
            });
          } else {
            out.push({
              friendId: null,
              isSelf: true,
              name: profile?.displayName || "You",
            });
          }
        } else if (g.friendId != null) {
          const fr = await db
            .select()
            .from(schema.friends)
            .where(eq(schema.friends.id, g.friendId));
          if (fr[0]) {
            out.push({ friendId: fr[0].id, isSelf: false, name: fr[0].name });
          }
        }
      }
      return { going: out };
    },
  },

  setGoing: {
    description: "Marks or unmarks you or a friend as going to an event (Going Together).",
    input: z.object({
      eventId: z.number().int().positive(),
      friendId: z.number().int().positive().nullable(),
      isSelf: z.boolean(),
      going: z.boolean(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const rows = await db
        .select()
        .from(schema.going)
        .where(eq(schema.going.eventId, args.eventId));
      // Security fix chain 2026-11-29 (M8 follow-on, found by the
      // regression test): a going row belongs to the member who set
      // it. The old match ignored the account entirely, so two
      // members' self-going rows collided and new rows carried no
      // account id at all — deleteAccount could never attribute them.
      // Rows written before this fix have accountId NULL and cannot
      // be attributed, so they never match anyone; the caller gets
      // their own stamped row instead.
      const match = rows.find((g) =>
        args.isSelf
          ? g.isSelf === 1 && g.accountId === profile.accountId
          : g.isSelf === 0 &&
              g.friendId === args.friendId &&
              g.accountId === profile.accountId,
      );
      if (args.going && !match) {
        await db.insert(schema.going).values({
          eventId: args.eventId,
          friendId: args.isSelf ? null : args.friendId,
          isSelf: args.isSelf ? 1 : 0,
          accountId: profile.accountId,
        });
      } else if (!args.going && match) {
        await db.delete(schema.going).where(eq(schema.going.id, match.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  chatAccess: {
    description: "Checks whether the user may open an event's group chat (ticket holder or organiser) and whether they hold a ticket.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      canChat: z.boolean(),
      isOrganiser: z.boolean(),
      holdsTicket: z.boolean(),
    }),
    async handler(db, args, ctx) {
      return checkChatAccess(db, args.eventId, ctx);
    },
  },

  listMessages: {
    description: "Lists group chat messages for an event, oldest first.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          author: z.string(),
          authorKind: z.enum(["you", "friend", "organiser"]),
          body: z.string(),
          kind: z.enum(["text", "announcement", "ticket", "location"]),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(db, args, ctx) {
      // Security fix chain 2026-11-29 (H3): the group chat is
      // holders-only — an anonymous caller reads nothing.
      const access = await checkChatAccess(db, args.eventId, ctx);
      if (!access.canChat) {
        throw new Error("That chat is for ticket holders and the organiser only.");
      }
      const rows = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.eventId, args.eventId))
        .orderBy(asc(schema.messages.id));
      return {
        messages: rows.map((r) => ({
          id: r.id,
          author: r.author,
          authorKind: r.authorKind,
          body: r.body,
          kind: r.kind,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  },

  postMessage: {
    description: "Posts a message, announcement, ticket share or location share to an event group chat.",
    input: z.object({
      eventId: z.number().int().positive(),
      body: z.string().trim().min(1).max(500),
      kind: z.enum(["text", "announcement", "ticket", "location"]),
      asOrganiser: z.boolean(),
    }),
    response: z.object({ id: z.number() }),
    async handler(db, args, ctx) {
      // Security fix chain 2026-11-29 (H3): posting needs chat
      // access too — a signed-in non-holder cannot post — and the
      // organiser flag is derived server-side. The old code trusted
      // the client's `asOrganiser`, so anyone could post as organiser.
      // The author is the CALLER's own profile, not the shared row.
      const profile = await requireSessionProfile(db, ctx); // Audit 2026-11-25: signed in members only.
      const access = await checkChatAccess(db, args.eventId, ctx);
      if (!access.canChat) {
        throw new Error("That chat is for ticket holders and the organiser only.");
      }
      if (!profile.displayName) {
        throw new Error("Set up your profile first so the chat knows your name.");
      }
      const inserted = await db
        .insert(schema.messages)
        .values({
          eventId: args.eventId,
          author: profile.displayName,
          authorKind: access.isOrganiser ? "organiser" : "you",
          body: args.body,
          kind: args.kind,
        })
        .returning({ id: schema.messages.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not post that message.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  },

  createSplit: {
    description: "Creates a group split buy: friends split one ticket order, all or nothing, and the split runs out when its expiry passes.",
    input: z.object({
      eventId: z.number().int().positive(),
      ticketTypeId: z.number().int().positive(),
      title: z.string().trim().max(60),
      quantity: z.number().int().min(1).max(20),
      payerNames: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
      expiresInHours: z.number().int().min(1).max(720).default(48),
    }),
    response: z.object({ id: z.number() }),
    async handler(db, args, ctx) {
      // Security fix chain 2026-11-29 (C4): creating a split used to
      // need no session and never checked the event existed. Only a
      // signed-in member can create one, for a real live event, and
      // the ticket type must belong to that event.
      await requireSessionProfile(db, ctx);
      const types = await db
        .select()
        .from(schema.ticketTypes)
        .where(eq(schema.ticketTypes.id, args.ticketTypeId));
      const type = types[0];
      if (!type) throw new Error("That ticket type no longer exists.");
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      const ev = evs[0];
      if (!ev) throw new Error("That event does not exist.");
      if (type.eventId !== ev.id) throw new Error("That ticket type does not belong to that event.");
      if (ev.status !== "live") throw new Error("That event is not on sale right now.");
      if ((ev.componentAddress ?? "") !== "") {
        throw new Error("That event lives on Tari, so its tickets can only come from a real on-chain payment, not a split.");
      }
      const total = type.priceTari * args.quantity;
      const per = total / args.payerNames.length;
      const inserted = await db
        .insert(schema.splits)
        .values({
          eventId: args.eventId,
          ticketTypeId: type.id,
          title: args.title || `${args.quantity} × ${type.name}`,
          totalTari: total,
          status: "open",
          expiresAt: new Date(Date.now() + args.expiresInHours * 3600_000),
        })
        .returning({ id: schema.splits.id });
      const split = inserted[0];
      if (!split) throw new Error("Could not create the split.");
      for (const name of args.payerNames) {
        await db.insert(schema.splitShares).values({
          splitId: split.id,
          payerName: name,
          amountTari: per,
          paid: 0,
        });
      }
      ctx.invalidateQueries();
      return { id: split.id };
    },
  },

  listSplits: {
    description: "Lists split buys for an event with per person shares, paid state and expiry. An open split past its expiry reads as expired.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      splits: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          totalTari: z.number(),
          status: z.enum(["open", "complete", "expired"]),
          expiresAt: z.string().nullable(),
          shares: z.array(
            z.object({
              id: z.number(),
              payerName: z.string(),
              amountTari: z.number(),
              paid: z.boolean(),
            }),
          ),
        }),
      ),
    }),
    async handler(db, args, _ctx) {
      const rows = await db
        .select()
        .from(schema.splits)
        .where(eq(schema.splits.eventId, args.eventId))
        .orderBy(desc(schema.splits.id));
      const now = Date.now();
      const out = [];
      for (const s of rows) {
        const shares = await db
          .select()
          .from(schema.splitShares)
          .where(eq(schema.splitShares.splitId, s.id))
          .orderBy(asc(schema.splitShares.id));
        const effectiveStatus =
          s.status === "open" &&
          s.expiresAt !== null &&
          s.expiresAt.getTime() < now
            ? ("expired" as const)
            : s.status;
        out.push({
          id: s.id,
          title: s.title,
          totalTari: s.totalTari,
          status: effectiveStatus,
          expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
          shares: shares.map((sh) => ({
            id: sh.id,
            payerName: sh.payerName,
            amountTari: sh.amountTari,
            paid: sh.paid === 1,
          })),
        });
      }
      return { splits: out };
    },
  },

  payShare: {
    description: "Pays one person's share of a split buy; when every share is paid, tickets mint for each payer (all or nothing).",
    input: z.object({ shareId: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      completed: z.boolean(),
    }),
    async handler(db, args, ctx): Promise<{ ok: true; completed: boolean }> {
      // Security fix chain 2026-11-29 (C4): paying a share used to
      // need no session — any enumerable share id could be flipped to
      // paid by anyone, minting tickets with no payment. Only the
      // named payer, signed in as that name, can pay their own share.
      // Split shares are app-ledger promises, not verified Tari
      // payments: no payment rail exists for them, so this fix binds
      // the payer and enforces capacity and event-live — it does not
      // pretend a payment was verified. See the fix-chain report.
      const profile = await requireSessionProfile(db, ctx);
      if (profile.accountId === null) {
        throw new Error("Sign in first, then pay a share.");
      }
      const shares = await db
        .select()
        .from(schema.splitShares)
        .where(eq(schema.splitShares.id, args.shareId));
      const share = shares[0];
      if (!share) throw new Error("That share was not found.");
      if (
        share.payerName.trim().toLowerCase() !==
        profile.displayName.trim().toLowerCase()
      ) {
        throw new Error("That share belongs to another member.");
      }
      if (share.paid === 1) return { ok: true, completed: false };
      const splitsRows = await db
        .select()
        .from(schema.splits)
        .where(eq(schema.splits.id, share.splitId));
      const split = splitsRows[0];
      if (!split) throw new Error("That split buy no longer exists.");
      if (split.status === "complete") return { ok: true, completed: true };
      if (
        split.status === "expired" ||
        (split.expiresAt !== null && split.expiresAt.getTime() < Date.now())
      ) {
        if (split.status !== "expired") {
          await db
            .update(schema.splits)
            .set({ status: "expired" })
            .where(eq(schema.splits.id, split.id));
        }
        throw new Error(
          "This split buy has run out of time. No ticket was made and no share counts. Start a new split buy instead.",
        );
      }
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, split.eventId));
      const ev = evs[0];
      if (!ev || ev.status !== "live") {
        throw new Error("That event is not on sale right now.");
      }
      if ((ev.componentAddress ?? "") !== "") {
        throw new Error("That event lives on Tari, so its tickets can only come from a real on-chain payment, not a split.");
      }
      await db
        .update(schema.splitShares)
        .set({ paid: 1, paidByAccountId: profile.accountId })
        .where(
          and(eq(schema.splitShares.id, share.id), eq(schema.splitShares.paid, 0)),
        );
      const all = await db
        .select()
        .from(schema.splitShares)
        .where(eq(schema.splitShares.splitId, share.splitId));
      let completed = false;
      if (split && all.every((s) => s.paid === 1) && split.status === "open") {
        const types = await db
          .select()
          .from(schema.ticketTypes)
          .where(eq(schema.ticketTypes.id, split.ticketTypeId));
        const type = types[0];
        if (type) {
          // One transaction, owned by whoever flips the split to
          // complete first: the conditional flip runs before any
          // ticket is minted, so two simultaneous final payments
          // cannot mint twice, and the capacity check runs inside
          // the same transaction.
          completed = await db.transaction(async (tx) => {
            const flipped = await tx
              .update(schema.splits)
              .set({ status: "complete" })
              .where(
                and(
                  eq(schema.splits.id, split.id),
                  eq(schema.splits.status, "open"),
                ),
              )
              .returning({ id: schema.splits.id });
            if (flipped.length === 0) return false;
            const sold = await tx
              .select()
              .from(schema.tickets)
              .where(eq(schema.tickets.ticketTypeId, type.id));
            if (
              sold.filter((t) => t.status !== "refunded").length + all.length >
              type.quantity
            ) {
              throw new Error("That ticket type is sold out.");
            }
            for (const s of all) {
              await tx.insert(schema.tickets).values({
                eventId: split.eventId,
                ticketTypeId: type.id,
                code: code("DL"),
                holderName: s.payerName,
                source: "split",
                priceLockedTari: s.amountTari,
                fiatLocked: type.fiatLabel,
                status: "valid",
                // Shares paid before this fix carry no payer account;
                // those tickets keep a null owner like before.
                buyerAccountId: s.paidByAccountId ?? null,
              });
            }
            return true;
          });
        }
      }
      ctx.invalidateQueries();
      return { ok: true, completed };
    },
  },

  organiserStats: {
    description: "Organiser dashboard numbers for one event: sales, revenue, refunds, check ins and the settle split.",
    input: z.object({ eventId: z.number().int().positive() }),
    response: z.object({
      sold: z.number(),
      revenueTari: z.number(),
      refundedCount: z.number(),
      refundedTari: z.number(),
      checkedIn: z.number(),
      organiserDueTari: z.number(),
      venueDueTari: z.number(),
      status: z.enum(["live", "settled", "cancelled"]),
    }),
    async handler(db, args, _ctx) {
      const evs = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.id, args.eventId));
      const ev = evs[0];
      if (!ev) throw new Error("Event not found.");
      const tix = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.eventId, args.eventId));
      const active = tix.filter((t) => t.status !== "refunded");
      const refunded = tix.filter((t) => t.status === "refunded");
      const revenue = active.reduce((s, t) => s + t.priceLockedTari, 0);
      return {
        sold: active.length,
        revenueTari: revenue,
        refundedCount: refunded.length,
        refundedTari: refunded.reduce((s, t) => s + t.priceLockedTari, 0),
        checkedIn: tix.filter((t) => t.status === "checked_in").length,
        organiserDueTari: (revenue * ev.organiserBps) / 10000,
        venueDueTari: (revenue * ev.venueBps) / 10000,
        status: ev.status,
      };
    },
  },

  getDeFiOverview: {
    description: "The DeFi hub numbers, all from real ticket rows: the revenue vault for every event (taken in, paid back in refunds, sitting in the vault), the organiser and venue settle split in basis points, plus how many resale listings and split buys are open.",
    input: z.object({}),
    response: z.object({
      vaults: z.array(
        z.object({
          eventId: z.number(),
          title: z.string(),
          status: z.enum(["live", "settled", "cancelled"]),
          collectedTari: z.number(),
          refundedTari: z.number(),
          inVaultTari: z.number(),
          sold: z.number(),
          checkedIn: z.number(),
          organiserBps: z.number(),
          venueBps: z.number(),
          organiserDueTari: z.number(),
          venueDueTari: z.number(),
        }),
      ),
      totals: z.object({
        collectedTari: z.number(),
        refundedTari: z.number(),
        inVaultTari: z.number(),
      }),
      openListings: z.number(),
      openSplits: z.number(),
    }),
    async handler(db, _args, _ctx) {
      const evs = await db
        .select()
        .from(schema.events)
        .orderBy(asc(schema.events.startsAt));
      const round2 = (n: number) => Math.round(n * 100) / 100;
      const vaults = [];
      let totalCollected = 0;
      let totalRefunded = 0;
      for (const ev of evs) {
        const tix = await db
          .select()
          .from(schema.tickets)
          .where(eq(schema.tickets.eventId, ev.id));
        const collected = tix.reduce((s, t) => s + t.priceLockedTari, 0);
        const refunded = tix
          .filter((t) => t.status === "refunded")
          .reduce((s, t) => s + t.priceLockedTari, 0);
        const inVault = collected - refunded;
        totalCollected += collected;
        totalRefunded += refunded;
        vaults.push({
          eventId: ev.id,
          title: ev.title,
          status: ev.status,
          collectedTari: round2(collected),
          refundedTari: round2(refunded),
          inVaultTari: round2(inVault),
          sold: tix.filter((t) => t.status !== "refunded").length,
          checkedIn: tix.filter((t) => t.status === "checked_in").length,
          organiserBps: ev.organiserBps,
          venueBps: ev.venueBps,
          organiserDueTari: round2((inVault * ev.organiserBps) / 10000),
          venueDueTari: round2((inVault * ev.venueBps) / 10000),
        });
      }
      const listings = await db
        .select()
        .from(schema.resaleListings)
        .where(eq(schema.resaleListings.status, "open"));
      const splitsRows = await db
        .select()
        .from(schema.splits)
        .where(eq(schema.splits.status, "open"));
      const now = Date.now();
      const openSplits = splitsRows.filter(
        (s) => s.expiresAt === null || s.expiresAt.getTime() >= now,
      ).length;
      return {
        vaults,
        totals: {
          collectedTari: round2(totalCollected),
          refundedTari: round2(totalRefunded),
          inVaultTari: round2(totalCollected - totalRefunded),
        },
        openListings: listings.length,
        openSplits,
      };
    },
  },

  listChecklist: {
    description: "Lists the event night checklist items the user has started.",
    input: z.object({}),
    response: z.object({
      items: z.array(
        z.object({
          itemKey: z.string(),
          label: z.string(),
          done: z.boolean(),
          note: z.string(),
        }),
      ),
    }),
    async handler(db, _args, _ctx) {
      const rows = await db
        .select()
        .from(schema.checklist)
        .orderBy(asc(schema.checklist.id));
      return {
        items: rows.map((r) => ({
          itemKey: r.itemKey,
          label: r.label,
          done: r.done === 1,
          note: r.note,
        })),
      };
    },
  },

  setChecklistItem: {
    description: "Creates or updates one event night checklist item with its done state and note.",
    input: z.object({
      itemKey: z.string().trim().min(1).max(40),
      label: z.string().trim().min(1).max(120),
      done: z.boolean(),
      note: z.string().trim().max(300),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      // Security fix chain 2026-11-29 (L9): the shared checklist is
      // a write — it needs a session, like every other write.
      await requireSessionProfile(db, ctx);
      const rows = await db
        .select()
        .from(schema.checklist)
        .where(eq(schema.checklist.itemKey, args.itemKey));
      const existing = rows[0];
      if (existing) {
        await db
          .update(schema.checklist)
          .set({ done: args.done ? 1 : 0, note: args.note, updatedAt: new Date() })
          .where(eq(schema.checklist.id, existing.id));
      } else {
        await db.insert(schema.checklist).values({
          itemKey: args.itemKey,
          label: args.label,
          done: args.done ? 1 : 0,
          note: args.note,
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  getIndexerStatus: {
    description: "Reads live info from the public Tari Ootle indexers for mainnet and Esmeralda.",
    input: z.object({}),
    response: z.object({
      checkedAt: z.string(),
      networks: z.array(
        z.object({
          network: z.string(),
          baseUrl: z.string(),
          ok: z.boolean(),
          version: z.string(),
          networkByte: z.number().nullable(),
          currentEpoch: z.number().nullable(),
          error: z.string(),
        }),
      ),
    }),
    async handler(_db, _args, _ctx) {
      // Security fix chain 2026-11-29 (M10): the server is an
      // unauthenticated proxy to the Tari indexer here, with a 9s
      // timeout per fetch — without a cap one caller can hold the
      // server's outbound capacity. Best-effort in-memory global cap
      // (see checkActionRateLimit).
      checkActionRateLimit(
        "indexer-status:global",
        30,
        60 * 1000,
        "Too many status checks. Wait a minute and try again.",
      );
      const bases: { network: string; baseUrl: string }[] = [
        { network: "mainnet", baseUrl: "https://indexer-a.ootle.tari.com" },
        { network: "esmeralda", baseUrl: "https://ootle-indexer-a.tari.com" },
      ];
      const networks: {
        network: string;
        baseUrl: string;
        ok: boolean;
        version: string;
        networkByte: number | null;
        currentEpoch: number | null;
        error: string;
      }[] = [];
      for (const b of bases) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 9000);
          const res = await fetch(`${b.baseUrl}/info`, {
            signal: ctrl.signal,
            headers: { accept: "application/json" },
          });
          clearTimeout(timer);
          if (!res.ok) throw new Error(`Indexer returned ${res.status}`);
          const j = (await res.json()) as Record<string, unknown>;
          networks.push({
            network: b.network,
            baseUrl: b.baseUrl,
            ok: true,
            version: typeof j.version === "string" ? j.version : "",
            networkByte:
              typeof j.network_byte === "number" ? j.network_byte : null,
            currentEpoch:
              typeof j.current_epoch === "number" ? j.current_epoch : null,
            error: "",
          });
        } catch (e) {
          networks.push({
            network: b.network,
            baseUrl: b.baseUrl,
            ok: false,
            version: "",
            networkByte: null,
            currentEpoch: null,
            error: e instanceof Error ? e.message : "Indexer unreachable",
          });
        }
      }
      return { checkedAt: new Date().toISOString(), networks };
    },
  },

  // Pre-flight for "Create demo event on chain", run on the server
  // before the wallet is asked for anything.
  //
  // Why this exists, and what it honestly is: on 2026-11-25 the wallet's
  // own dry run (tari_signAndSubmitTransaction with dryRun: true) failed
  // in the browser with "Could not reach the Tari indexer at
  // https://ootle-indexer-a.tari.com. (Failed to fetch)", and on the next
  // tap the request never settled at all, leaving the button stuck on
  // "Creating on chain…". The dry run is built, signed and sealed inside
  // the wallet (Sapient): the indexer's /transactions/dry-run endpoint
  // only accepts a signed, sealed envelope, and sealing needs the
  // wallet's private key, which the server never has and must never ask
  // for. So a faithful execution dry run cannot move server-side, and
  // this action does not pretend to be one.
  //
  // What it does check, from the server that can reach the indexer
  // (the same fetch the Live status check already proves works): the
  // Esmeralda indexer answers, the template is published there, the
  // organiser's account component exists there, the sale window is
  // still open at the current epoch, and the instruction JSON is in
  // the wallet's own shape (CallFunction with a bare 64-hex address
  // and every argument a CBOR { Literal }). Anything that fails here
  // would also fail the wallet dry run, so the client stops with this
  // plain reason instead of asking the wallet. Anything that passes
  // here still goes through the wallet's dry run afterwards — with a
  // timeout, and with a continue-anyway path when the wallet alone
  // cannot reach the indexer.
  dryRunCreateEvent: {
    description:
      "Server-side pre-flight for creating the demo event on chain: checks the Esmeralda indexer, template, account component, sale window and instruction shape. Not a full execution dry run — that needs the wallet's signature.",
    input: z.object({
      templateAddress: z
        .string()
        .regex(/^template_[0-9a-fA-F]{64}$/, "templateAddress must be template_ plus 64 hex"),
      accountComponent: z
        .string()
        .regex(/^component_[0-9a-fA-F]{64}$/, "accountComponent must be component_ plus 64 hex"),
      saleStartEpoch: z.number().int().nonnegative(),
      saleEndEpoch: z.number().int().nonnegative(),
      eventEpoch: z.number().int().nonnegative(),
      refundDeadlineEpoch: z.number().int().nonnegative(),
      maxFee: z.string().regex(/^\d+$/, "maxFee must be a whole number of micro-TARI"),
      instructions: z.array(z.unknown()).min(1).max(1),
    }),
    response: z.object({
      passed: z.boolean(),
      reason: z.string(),
      currentEpoch: z.number().nullable(),
      checkedAt: z.string(),
    }),
    async handler(_db, args, _ctx) {
      // Security fix chain 2026-11-29 (M10): same indexer-proxy cap
      // as getIndexerStatus — one pre-flight per event creation is
      // plenty; 10 a minute leaves headroom for retries.
      checkActionRateLimit(
        "dry-run-create-event:global",
        10,
        60 * 1000,
        "Too many pre-flight checks. Wait a minute and try again.",
      );
      const checkedAt = new Date().toISOString();
      const fail = (reason: string, currentEpoch: number | null = null) => ({
        passed: false,
        reason,
        currentEpoch,
        checkedAt,
      });
      const shapeError = validateCreateEventInstruction(
        args.instructions[0],
        args.templateAddress,
      );
      if (shapeError) {
        return fail(
          `The event instruction is not in the shape the wallet reads: ${shapeError} Nothing was sent.`,
        );
      }
      if (args.saleStartEpoch > args.saleEndEpoch) {
        return fail("The sale window is backwards: it starts after it ends. Nothing was sent.");
      }
      if (args.saleEndEpoch > args.eventEpoch) {
        return fail("The sale must end by the event. Nothing was sent.");
      }
      if (args.refundDeadlineEpoch > args.eventEpoch) {
        return fail("The refund deadline must be by the event. Nothing was sent.");
      }
      const base = "https://ootle-indexer-a.tari.com";
      const timedFetch = async (url: string): Promise<Response> => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10000);
        try {
          return await fetch(url, {
            signal: ctrl.signal,
            headers: { accept: "application/json" },
          });
        } finally {
          clearTimeout(timer);
        }
      };
      let currentEpoch: number | null = null;
      try {
        const res = await timedFetch(`${base}/info`);
        if (!res.ok) {
          return fail(
            `The Esmeralda indexer answered ${res.status} when Doorlist's server asked for the current epoch, so the event was not checked. Try again in a moment.`,
          );
        }
        const j = (await res.json()) as Record<string, unknown>;
        if (typeof j.current_epoch !== "number") {
          return fail(
            "The Esmeralda indexer answered without a current epoch, so the sale window could not be checked. Nothing was sent.",
          );
        }
        currentEpoch = j.current_epoch;
      } catch {
        return fail(
          "Doorlist's server could not reach the Esmeralda indexer, so the event was not checked. The indexer may be down, or the server's network may be blocked. Try again in a moment.",
        );
      }
      if (currentEpoch > args.saleEndEpoch) {
        return fail(
          `Esmeralda is already at epoch ${currentEpoch}, past this demo event's sale end at epoch ${args.saleEndEpoch}, so the template would refuse it. Nothing was sent.`,
          currentEpoch,
        );
      }
      if (currentEpoch < args.saleStartEpoch) {
        return fail(
          `Esmeralda is at epoch ${currentEpoch}, before this demo event's sale start at epoch ${args.saleStartEpoch}. Nothing was sent.`,
          currentEpoch,
        );
      }
      try {
        // The indexer takes the bare 64-hex template address, not
        // the template_ prefixed form.
        const res = await timedFetch(
          `${base}/templates/${encodeURIComponent(args.templateAddress.replace(/^template_/, ""))}`,
        );
        if (!res.ok) {
          return fail(
            `The Doorlist template ${args.templateAddress} was not found on the Esmeralda indexer (it answered ${res.status}), so the event was not checked. Nothing was sent.`,
            currentEpoch,
          );
        }
      } catch {
        return fail(
          "Doorlist's server could not reach the Esmeralda indexer while checking the template. Nothing was sent.",
          currentEpoch,
        );
      }
      try {
        const res = await timedFetch(
          `${base}/substates/${encodeURIComponent(args.accountComponent)}?local_search_only=false&include_proof=false`,
        );
        if (!res.ok) {
          return fail(
            `The connected account ${args.accountComponent} was not found on the Esmeralda indexer (it answered ${res.status}), so the event was not checked. Reconnect the wallet on Esmeralda and try again. Nothing was sent.`,
            currentEpoch,
          );
        }
      } catch {
        return fail(
          "Doorlist's server could not reach the Esmeralda indexer while checking the connected account. Nothing was sent.",
          currentEpoch,
        );
      }
      return {
        passed: true,
        reason: "",
        currentEpoch,
        checkedAt,
      };
    },
  },

  lookupSubstate: {
    description: "Reads one substate by address from the chosen public Tari indexer.",
    input: z.object({
      network: z.enum(["mainnet", "esmeralda"]),
      substateId: z.string().trim().min(3).max(220),
    }),
    response: z.object({
      ok: z.boolean(),
      status: z.number(),
      version: z.number().nullable(),
      verified: z.boolean().nullable(),
      summary: z.string(),
    }),
    async handler(_db, args, _ctx) {
      // Security fix chain 2026-11-29 (M10): indexer-proxy cap.
      checkActionRateLimit(
        "lookup:global",
        30,
        60 * 1000,
        "Too many lookups. Wait a minute and try again.",
      );
      const base =
        args.network === "mainnet"
          ? "https://indexer-a.ootle.tari.com"
          : "https://ootle-indexer-a.tari.com";
      const id = args.substateId.trim();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 9000);
        const res = await fetch(
          `${base}/substates/${encodeURIComponent(id)}?local_search_only=false&include_proof=false`,
          { signal: ctrl.signal, headers: { accept: "application/json" } },
        );
        clearTimeout(timer);
        const text = await res.text();
        let version: number | null = null;
        let verified: boolean | null = null;
        try {
          const j = JSON.parse(text) as Record<string, unknown>;
          if (typeof j.version === "number") version = j.version;
          if (typeof j.verified === "boolean") verified = j.verified;
        } catch {
          version = null;
        }
        return {
          ok: res.ok,
          status: res.status,
          version,
          verified,
          summary: res.ok
            ? `Found on ${args.network}. Version ${version ?? "unknown"}. The full state value is base64 CBOR and needs the template definition to decode.`
            : `Indexer answered ${res.status}. ${text.slice(0, 300)}`,
        };
      } catch (e) {
        return {
          ok: false,
          status: 0,
          version: null,
          verified: null,
          summary: e instanceof Error ? e.message : "Lookup failed",
        };
      }
    },
  },

  lookupTemplate: {
    description: "Reads one template definition and catalogue entry from the chosen public Tari indexer.",
    input: z.object({
      network: z.enum(["mainnet", "esmeralda"]),
      templateAddress: z.string().trim().min(3).max(220),
    }),
    response: z.object({
      ok: z.boolean(),
      status: z.number(),
      name: z.string(),
      codeSize: z.number().nullable(),
      summary: z.string(),
    }),
    async handler(_db, args, _ctx) {
      // Security fix chain 2026-11-29 (M10): indexer-proxy cap.
      checkActionRateLimit(
        "lookup:global",
        30,
        60 * 1000,
        "Too many lookups. Wait a minute and try again.",
      );
      const base =
        args.network === "mainnet"
          ? "https://indexer-a.ootle.tari.com"
          : "https://ootle-indexer-a.tari.com";
      const rawId = args.templateAddress.trim();
      const id = rawId.startsWith("template_")
        ? rawId.slice("template_".length)
        : rawId;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 9000);
        const res = await fetch(
          `${base}/templates/${encodeURIComponent(id)}`,
          { signal: ctrl.signal, headers: { accept: "application/json" } },
        );
        clearTimeout(timer);
        const text = await res.text();
        let name = "";
        let codeSize: number | null = null;
        try {
          const j = JSON.parse(text) as Record<string, unknown>;
          if (typeof j.name === "string") name = j.name;
          if (typeof j.code_size === "number") codeSize = j.code_size;
          if (typeof j.code_size === "string")
            codeSize = Number(j.code_size) || null;
        } catch {
          name = "";
        }
        return {
          ok: res.ok,
          status: res.status,
          name,
          codeSize,
          summary: res.ok
            ? `Template found on ${args.network}${name ? ` named ${name}` : ""}${codeSize !== null ? ` with code size ${codeSize} bytes` : ""}.`
            : `Indexer answered ${res.status}. ${text.slice(0, 300)}`,
        };
      } catch (e) {
        return {
          ok: false,
          status: 0,
          name: "",
          codeSize: null,
          summary: e instanceof Error ? e.message : "Lookup failed",
        };
      }
    },
  },

  lookupTransaction: {
    description: "Reads the authoritative transaction result for one transaction id from the chosen public Tari indexer.",
    input: z.object({
      network: z.enum(["mainnet", "esmeralda"]),
      transactionId: z.string().trim().min(3).max(220),
    }),
    response: z.object({
      ok: z.boolean(),
      status: z.number(),
      summary: z.string(),
    }),
    async handler(_db, args, _ctx) {
      // Security fix chain 2026-11-29 (M10): indexer-proxy cap.
      checkActionRateLimit(
        "lookup:global",
        30,
        60 * 1000,
        "Too many lookups. Wait a minute and try again.",
      );
      const base =
        args.network === "mainnet"
          ? "https://indexer-a.ootle.tari.com"
          : "https://ootle-indexer-a.tari.com";
      const id = args.transactionId.trim();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 9000);
        const res = await fetch(
          `${base}/transactions/${encodeURIComponent(id)}/result?include_proof=false`,
          { signal: ctrl.signal, headers: { accept: "application/json" } },
        );
        clearTimeout(timer);
        const text = await res.text();
        return {
          ok: res.ok,
          status: res.status,
          summary: res.ok
            ? `Result found on ${args.network}. The receipt and result values are base64 CBOR. Verify every chain value against its commitment before showing it as settled.`
            : `Indexer answered ${res.status}. A missing result can mean the transaction never committed or is outside the local store. ${text.slice(0, 240)}`,
        };
      } catch (e) {
        return {
          ok: false,
          status: 0,
          summary: e instanceof Error ? e.message : "Lookup failed",
        };
      }
    },
  },

  requestEmailCode: {
    description: "Starts email verification for a new signup: creates a single use six digit code for the email (only its hash is stored in the database, it expires in 10 minutes) and emails it immediately through Gmail SMTP (Resend fallback) with the branded verification email. The code is never returned to the client.",
    input: z.object({
      email: z.string().trim().email().max(120),
    }),
    response: codeSentResponse,
    async handler(db, args, _ctx): Promise<z.infer<typeof codeSentResponse>> {
      if (selectEmailProvider() === "none") {
        throw new Error("Email is not configured yet");
      }
      const email = args.email.toLowerCase();
      // Security fix chain 2026-11-29 (M5): whether an email has an
      // account is NOT leaked. An address that already has an account
      // gets the same ok answer with no code sent, so an attacker
      // cannot enumerate members by trying addresses.
      const existingEmail = await db.select().from(schema.accounts).where(eq(schema.accounts.email, email));
      if (existingEmail[0]) return { ok: true, expiresInMinutes: 10 };
      // Audit 2026-11-25: no limit here meant anyone could flood any
      // inbox and drain the 300/day Brevo allowance in minutes.
      checkEmailCodeRateLimit(email);
      // M5: the global daily cap is checked before sending.
      checkEmailSendCap();
      const value = sixDigitCode();
      const codeHash = await hashEmailCode(email, value);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      await db.delete(schema.emailVerifications).where(eq(schema.emailVerifications.email, email));
      await db.insert(schema.emailVerifications).values({
        email,
        codeHash,
        expiresAt,
      });
      // The code is emailed immediately through Gmail SMTP (Resend
      // fallback, see sendVerificationEmail). If delivery fails the
      // so no code the member never received is left waiting, and the
      // member can simply ask for a fresh code.
      try {
        await sendVerificationEmail(email, value, 10);
      } catch (e) {
        await db
          .delete(schema.emailVerifications)
          .where(eq(schema.emailVerifications.email, email));
        throw e;
      }
      // M5: the request is only recorded AFTER the email actually
      // went out. The old code recorded it before sending, so a
      // failed send still burned one of the 3 hourly tries.
      recordEmailCodeRequest(email);
      recordEmailSend();
      return { ok: true, expiresInMinutes: 10 };
    },
  },

  // NO AGENT FETCH ON THIS DEPLOYMENT. On the original Muse
// deployment this action handed the pending code to the member's own
// Muse agent exactly once, gated by a viewer check that refused every
// page client. There is no Muse agent on Vercel, so the gate cannot
// exist and the code must never be returned to a caller: the handler
// below refuses every call, unconditionally. Codes are emailed
// immediately by requestEmailCode through Gmail SMTP (Resend
// fallback) instead. The action
// entry, its request/response shapes and its description are kept so
// clients that still call it get a clear refusal instead of an
// unknown action error, and so the removal is visible, not silent.
  fetchPendingEmailCode: {
    description: "Always refuses. No Muse agent exists on this deployment, so a pending sign up code can never be handed out; requestEmailCode emails the code immediately through Gmail SMTP (Resend fallback) instead.",
    input: z.object({
      email: z.string().trim().email().max(120),
    }),
    response: pendingCodeResponse,
    async handler(_db, _args, _ctx): Promise<z.infer<typeof pendingCodeResponse>> {
      // No agent exists on this deployment to receive a code, and
      // the plain code must never be returned to a client.
      throw new Error("That step no longer exists on this deployment: sign up codes are emailed immediately when you ask for one, so there is no pending code to fetch.");
    },
  },

  verifyEmailCode: {
    description: "Checks a six digit email verification code against its stored hash. A correct code marks the email verified for signup; wrong codes count towards a five try limit and expired codes are refused.",
    input: z.object({
      email: z.string().trim().email().max(120),
      code: z.string().trim().regex(/^\d{6}$/, "Enter the six digit code."),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const email = args.email.toLowerCase();
      const rows = await db
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email))
        .orderBy(desc(schema.emailVerifications.id));
      const row = rows.find((r) => r.consumed === 0);
      if (!row) throw new Error("No code is waiting for that email. Go back and send a new code.");
      if (row.expiresAt.getTime() < Date.now()) throw new Error("That code has expired. Send a new one and try again.");
      if (row.attempts >= 5) throw new Error("Too many wrong tries for that code. Send a new one and try again.");
      // Security fix chain 2026-11-29 (M4): the attempt is counted
      // ATOMICALLY — `attempts = attempts + 1 WHERE attempts < 5` —
      // before the code is checked, so two simultaneous guesses cannot
      // both slip under the 5-try limit. The old code read the count,
      // compared, then wrote it back, which raced.
      const counted = await db
        .update(schema.emailVerifications)
        .set({ attempts: sql`${schema.emailVerifications.attempts} + 1` })
        .where(
          and(
            eq(schema.emailVerifications.id, row.id),
            sql`${schema.emailVerifications.attempts} < 5`,
          ),
        )
        .returning({ id: schema.emailVerifications.id });
      if (counted.length === 0) {
        throw new Error("Too many wrong tries for that code. Send a new one and try again.");
      }
      const hash = await hashEmailCode(email, args.code);
      // M4: constant-time compare, so the time a wrong guess takes
      // does not leak how many leading digits matched. Both hashes
      // are 64 hex chars; anything else is a plain mismatch.
      const a = Buffer.from(hash, "hex");
      const b = Buffer.from(row.codeHash, "hex");
      const matches =
        a.length === 32 && b.length === 32 && timingSafeEqual(a, b);
      if (!matches) {
        throw new Error("That code does not match. Check the six digits and try again.");
      }
      await db
        .update(schema.emailVerifications)
        .set({ verified: 1 })
        .where(eq(schema.emailVerifications.id, row.id));
      // The member has the code now, so the held plain copy is wiped:
      // nothing is left for a later agent fetch to hand out.
      dropPendingEmailCode(email);
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  signUp: {
    description: "Creates a real member account in the database and sets it as the current profile. Handles and emails are unique, the email must carry a verified, unconsumed verification code first, and the chosen sign in PIN is stored only as a hash.",
    input: z.object({
      displayName: z.string().trim().min(1).max(40),
      handle: z.string().trim().min(2).max(30),
      email: z.string().trim().email().max(120),
      pin: z.string().regex(/^\d{4,6}$/, "Your sign in PIN must be 4 to 6 digits."),
      avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]),
      avatarGender: z.enum(["male", "female"]),
      avatarHue: z.number().int().min(0).max(360),
      walletAddress: z.string().trim().max(220),
      deviceLabel: z.string().trim().max(40).optional().default(""),
      ...avatarImageFields,
    }),
    response: z.object({ ok: z.literal(true), id: z.number(), memberCount: z.number(), sessionToken: z.string() }),
    async handler(db, args, ctx): Promise<{ ok: true; id: number; memberCount: number; sessionToken: string }> {
      const handle = args.handle.replace(/^@/, "").toLowerCase();
      const email = args.email.toLowerCase();
      let avatarImageKey = "";
      if (args.avatarStyle === "upload") {
        if (!args.avatarImageDataBase64) {
          throw new Error("Pick your photo first. Tap Upload, choose a photo, check the preview, then create your account.");
        }
        avatarImageKey = await storeAvatarImage(ctx, args.avatarImageDataBase64, args.avatarImageMimeType || "image/jpeg", handle);
      }
      const existingHandle = await db.select().from(schema.accounts).where(eq(schema.accounts.handle, handle));
      if (existingHandle[0]) throw new Error("That user tag is already taken. Pick another one.");
      const existingEmail = await db.select().from(schema.accounts).where(eq(schema.accounts.email, email));
      if (existingEmail[0]) throw new Error("That email already has an account. Use Login with your user tag instead.");
      const verRows = await db
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email))
        .orderBy(desc(schema.emailVerifications.id));
      const ver = verRows.find((r) => r.consumed === 0);
      if (!ver || ver.verified !== 1) {
        throw new Error("Verify your email first. We send a six digit code to it, and your account is created once the code checks out.");
      }
      if (Date.now() - ver.createdAt.getTime() > 30 * 60 * 1000) {
        throw new Error("Your email verification has expired. Verify your email again to finish joining.");
      }
      const inserted = await db.insert(schema.accounts).values({ displayName: args.displayName, handle, email, avatarStyle: args.avatarStyle, avatarGender: args.avatarGender, avatarHue: args.avatarHue, avatarImageKey, walletAddress: args.walletAddress, signInPinHash: hashSignInPinV2(handle, args.pin) }).returning({ id: schema.accounts.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not create your account.");
      // Security fix chain 2026-11-29 (H9): the PIN hash is bound to
      // the immutable account id (V3), not the changeable handle. The
      // insert needs a placeholder first because the id only exists
      // after it; it is replaced here, before any session is issued,
      // so no sign-in can ever see the V2 hash.
      await db
        .update(schema.accounts)
        .set({ signInPinHash: await hashSignInPinV3(row.id, args.pin) })
        .where(eq(schema.accounts.id, row.id));
      await db
        .update(schema.emailVerifications)
        .set({ consumed: 1 })
        .where(eq(schema.emailVerifications.id, ver.id));
      const sessionToken = await issueProfileSession(db, { accountId: row.id, displayName: args.displayName, handle, avatarStyle: args.avatarStyle, avatarGender: args.avatarGender, avatarHue: args.avatarHue, avatarImageKey, deviceLabel: args.deviceLabel });
      const all = await db.select().from(schema.accounts);
      ctx.invalidateQueries();
      return { ok: true, id: row.id, memberCount: all.length, sessionToken };
    },
  },

  signUpWithWallet: {
    description: "Creates a member account from a connected Tari wallet (the Web3 path): no email needed, the wallet address is the account key and starts out linked, so wallet sign in and the 25% wallet ticket discount apply from day one. The chosen sign in PIN is stored only as a hash and works as a second way back in.",
    input: z.object({
      displayName: z.string().trim().min(1).max(40),
      handle: z.string().trim().min(2).max(30),
      pin: z.string().regex(/^\d{4,6}$/, "Your sign in PIN must be 4 to 6 digits."),
      walletAddress: z.string().trim().min(8).max(220),
      network: z.string().trim().max(40),
      deviceLabel: z.string().trim().max(40).optional().default(""),
      avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]),
      avatarGender: z.enum(["male", "female"]),
      avatarHue: z.number().int().min(0).max(360),
      ...avatarImageFields,
      // Security fix chain 2026-11-29 (C2): a wallet signup must prove
      // the wallet. A bare address used to be enough to open an
      // account on anyone's public address.
      ...walletProofFields,
    }),
    response: z.object({ ok: z.literal(true), id: z.number(), memberCount: z.number(), sessionToken: z.string() }),
    async handler(db, args, ctx): Promise<{ ok: true; id: number; memberCount: number; sessionToken: string }> {
      const handle = args.handle.replace(/^@/, "").toLowerCase();
      const existingHandle = await db.select().from(schema.accounts).where(eq(schema.accounts.handle, handle));
      if (existingHandle[0]) throw new Error("That user tag is already taken. Pick another one.");
      const existingWallet = await db.select().from(schema.accounts).where(eq(schema.accounts.walletAddress, args.walletAddress));
      if (existingWallet[0]) throw new Error("That wallet already has a Doorlist account. Use Connect wallet to sign in instead.");
      // C2: the proof is checked before anything is written.
      await verifyWalletProof(db, args.walletAddress, {
        challenge: args.challenge,
        publicNonce: args.publicNonce,
        signature: args.signature,
      });
      let avatarImageKey = "";
      if (args.avatarStyle === "upload") {
        if (!args.avatarImageDataBase64) {
          throw new Error("Pick your photo first. Tap Upload, choose a photo, check the preview, then create your account.");
        }
        avatarImageKey = await storeAvatarImage(ctx, args.avatarImageDataBase64, args.avatarImageMimeType || "image/jpeg", handle);
      }
      const inserted = await db.insert(schema.accounts).values({ displayName: args.displayName, handle, email: "", avatarStyle: args.avatarStyle, avatarGender: args.avatarGender, avatarHue: args.avatarHue, avatarImageKey, walletAddress: args.walletAddress, walletConnected: 1, walletNetwork: args.network, signInPinHash: hashSignInPinV2(handle, args.pin) }).returning({ id: schema.accounts.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not create your account.");
      // H9: re-hash the PIN to V3 (bound to the account id) before
      // any session is issued. See signUp.
      await db
        .update(schema.accounts)
        .set({ signInPinHash: await hashSignInPinV3(row.id, args.pin) })
        .where(eq(schema.accounts.id, row.id));
      const sessionToken = await issueProfileSession(db, { accountId: row.id, displayName: args.displayName, handle, avatarStyle: args.avatarStyle, avatarGender: args.avatarGender, avatarHue: args.avatarHue, avatarImageKey, deviceLabel: args.deviceLabel });
      const all = await db.select().from(schema.accounts);
      ctx.invalidateQueries();
      return { ok: true, id: row.id, memberCount: all.length, sessionToken };
    },
  },

  signInByHandle: {
    description: "Signs in an existing member with their user tag plus the sign in PIN they chose at signup (checked against its stored hash) and restores their profile from the database. A tag on its own is never enough.",
    input: z.object({
      handle: z.string().trim().min(2).max(30),
      pin: z.string().regex(/^\d{4,6}$/, "Enter the 4 to 6 digit PIN you chose when you joined."),
      deviceLabel: z.string().trim().max(40).optional().default(""),
    }),
    response: z.object({ ok: z.literal(true), displayName: z.string(), sessionToken: z.string() }),
    async handler(db, args, ctx): Promise<{ ok: true; displayName: string; sessionToken: string }> {
      const handle = args.handle.replace(/^@/, "").toLowerCase();
      // Audit 2026-11-25: 5 wrong PINs lock the tag for 15 minutes.
      // A 4 digit PIN has only 10,000 values, so unlimited guessing
      // was a real brute-force hole.
      checkSignInRateLimit(handle);
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.handle, handle));
      const acc = rows[0];
      if (!acc) throw new Error("No account with that user tag yet. Join first.");
      if (!acc.signInPinHash) {
        throw new Error("That account was created before sign in PINs. Sign in with its Tari wallet if it has one linked, or join again with a new tag.");
      }
      const check = await verifySignInPin(acc.id, handle, args.pin, acc.signInPinHash);
      if (!check.ok) {
        recordSignInFailure(handle);
        throw new Error("That PIN does not match this account. Check the digits and try again.");
      }
      recordSignInSuccess(handle);
      if (check.needsUpgrade) {
        // Legacy or V2 hash: re-hash to V3 (bound to the account id,
        // not the changeable handle) now that the PIN is proven
        // correct, so the weak hash stops existing.
        await db
          .update(schema.accounts)
          .set({ signInPinHash: await hashSignInPinV3(acc.id, args.pin) })
          .where(eq(schema.accounts.id, acc.id));
      }
      const sessionToken = await issueProfileSession(db, { accountId: acc.id, displayName: acc.displayName, handle: acc.handle, avatarStyle: acc.avatarStyle, avatarGender: acc.avatarGender, avatarHue: acc.avatarHue, avatarImageKey: acc.avatarImageKey, deviceLabel: args.deviceLabel });
      ctx.invalidateQueries();
      return { ok: true, displayName: acc.displayName, sessionToken };
    },
  },

  // Security fix chain 2026-11-29 (C1/C2): the wallet-ownership
  // proof starts here. The server issues a one-time challenge for the
  // wallet address; Sapient signs it with the wallet's key
  // (tari_signWalletOwnershipChallenge); the signature comes back with
  // signInWithWallet, signUpWithWallet or connectWallet and is
  // verified server-side before anything is linked or signed in.
  requestWalletChallenge: {
    description: "Issues a one-time challenge for a Tari wallet address. Sapient signs this challenge to prove the wallet, and the signature comes back with sign in, sign up or connect wallet.",
    input: z.object({ walletAddress: z.string().trim().min(8).max(220) }),
    response: z.object({ challenge: z.string() }),
    async handler(db, args, _ctx): Promise<{ challenge: string }> {
      const challenge = await issueWalletChallenge(db, args.walletAddress);
      return { challenge };
    },
  },

  signInWithWallet: {
    description: "Signs in the member whose account is linked to the connected Tari wallet address and restores their profile. The wallet must prove it holds the address by signing a challenge the server issued first — a bare address is never enough.",
    input: z.object({
      walletAddress: z.string().trim().min(8).max(220),
      deviceLabel: z.string().trim().max(40).optional().default(""),
      ...walletProofFields,
    }),
    response: z.object({ ok: z.literal(true), displayName: z.string(), sessionToken: z.string() }),
    async handler(db, args, ctx): Promise<{ ok: true; displayName: string; sessionToken: string }> {
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.walletAddress, args.walletAddress));
      const acc = rows[0];
      if (!acc) throw new Error("No Doorlist account is linked to that wallet yet. Create an account first, then link your wallet in your profile.");
      // Security fix chain 2026-11-29 (C1): a public wallet address
      // used to be enough to sign in as anyone. The signature over
      // the server-issued challenge is checked before the session.
      await verifyWalletProof(db, args.walletAddress, {
        challenge: args.challenge,
        publicNonce: args.publicNonce,
        signature: args.signature,
      });
      const sessionToken = await issueProfileSession(db, { accountId: acc.id, displayName: acc.displayName, handle: acc.handle, avatarStyle: acc.avatarStyle, avatarGender: acc.avatarGender, avatarHue: acc.avatarHue, avatarImageKey: acc.avatarImageKey, deviceLabel: args.deviceLabel });
      ctx.invalidateQueries();
      return { ok: true, displayName: acc.displayName, sessionToken };
    },
  },

  connectWallet: {
    description: "Links a connected Tari wallet (Sapient) to a member account and marks it connected with its network. The wallet must prove it holds the address by signing a challenge the server issued first.",
    input: z.object({
      accountId: z.number().int().positive(),
      walletAddress: z.string().trim().min(8).max(220),
      network: z.string().trim().max(40),
      ...walletProofFields,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const profile = await requireSessionProfile(db, ctx);
      if (profile.accountId !== args.accountId) {
        throw new Error("That account belongs to another member.");
      }
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, args.accountId));
      if (!rows[0]) throw new Error("That account no longer exists.");
      // Security fix chain 2026-11-29 (C2): linking a wallet used to
      // take any address on trust, so any member could claim any
      // public address and its 25% discount. The signature over the
      // server-issued challenge is checked before the link is saved.
      await verifyWalletProof(db, args.walletAddress, {
        challenge: args.challenge,
        publicNonce: args.publicNonce,
        signature: args.signature,
      });
      await db
        .update(schema.accounts)
        .set({ walletAddress: args.walletAddress, walletConnected: 1, walletNetwork: args.network })
        .where(eq(schema.accounts.id, args.accountId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  disconnectWallet: {
    description: "Unlinks the Sapient wallet from a member account: clears the saved wallet address, the connected flag and the network, so the wallet discount stops applying until a wallet is connected again.",
    input: z.object({
      accountId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const profile = await requireSessionProfile(db, ctx);
      if (profile.accountId !== args.accountId) {
        throw new Error("That account belongs to another member.");
      }
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, args.accountId));
      if (!rows[0]) throw new Error("That account no longer exists.");
      await db
        .update(schema.accounts)
        .set({ walletAddress: "", walletConnected: 0, walletNetwork: "" })
        .where(eq(schema.accounts.id, args.accountId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  signOut: {
    description: "Signs out on this device only: deletes this device's sessions row and, when this device was signed in before multi-session, clears the legacy profile hash it matched. Other signed-in devices stay signed in, and the member account and profile stay in the database.",
    input: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, _args, ctx): Promise<{ ok: true }> {
      const hash = ctx.sessionTokenHash ?? null;
      if (hash) {
        await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hash));
        // Security fix chain 2026-11-29 (H7): the legacy hash is
        // cleared only on the CALLER's own profile row, not on the
        // shared id-1 row. Signing out used to clear id 1 whoever
        // you were.
        const resolved = await resolveSession(db, ctx);
        const row = resolved ? resolved.profile : null;
        if (row && sessionHashesMatch(row.sessionTokenHash ?? null, hash)) {
          await db
            .update(schema.profiles)
            .set({ sessionTokenHash: null })
            .where(eq(schema.profiles.id, row.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  listMySessions: {
    description: "Lists the devices signed in to the signed in member's account, newest first, with the label each device sent and when it was last seen. The device calling is marked as this device.",
    input: z.object({}),
    response: z.object({
      sessions: z.array(
        z.object({
          id: z.string(),
          deviceLabel: z.string(),
          createdAt: z.string(),
          lastSeenAt: z.string(),
          current: z.boolean(),
        }),
      ),
    }),
    async handler(db, _args, ctx) {
      const profile = await requireSessionProfile(db, ctx);
      if (profile.accountId === null) return { sessions: [] };
      const rows = await db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.accountId, profile.accountId))
        .orderBy(desc(schema.sessions.createdAt));
      return {
        sessions: rows.map((r) => ({
          id: r.id,
          deviceLabel: r.deviceLabel || "This phone",
          createdAt: r.createdAt.toISOString(),
          lastSeenAt: r.lastSeenAt.toISOString(),
          current: sessionHashesMatch(r.tokenHash, ctx.sessionTokenHash ?? null),
        })),
      };
    },
  },

  revokeSession: {
    description: "Signs out one device from the signed in member's account by deleting that device's sessions row. A device signed in before multi-session has no row, so it is signed out from Log out on that device instead.",
    input: z.object({ sessionId: z.string().min(1).max(64) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      const profile = await requireSessionProfile(db, ctx);
      const rows = await db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, args.sessionId));
      const row = rows[0];
      if (!row || profile.accountId === null || row.accountId !== profile.accountId) {
        throw new Error("That device sign in was not found.");
      }
      await db.delete(schema.sessions).where(eq(schema.sessions.id, args.sessionId));
      // If the revoked device was the last one to sign in, its token
      // is also the legacy hash on the profile row: clear that hash
      // too, or the revoked token would still be accepted through
      // the fallback. Other devices keep their own sessions rows.
      // Security fix chain 2026-11-29 (H7): the caller's OWN row, not
      // the shared id-1 row.
      if (sessionHashesMatch(profile.sessionTokenHash ?? null, row.tokenHash)) {
        await db
          .update(schema.profiles)
          .set({ sessionTokenHash: null })
          .where(eq(schema.profiles.id, profile.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  deleteAccount: {
    description: "Permanently deletes the signed in member account, its profile rows, its own going rows and its email verification rows, and signs this device out. Tickets already issued stay on their events' door records under the nickname they were bought with, because those rows carry no account link.",
    input: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, _args, ctx): Promise<{ ok: true }> {
      const prof = await requireSessionProfile(db, ctx);
      if (prof.accountId === null) {
        throw new Error("You are not signed in, so there is no account to delete here.");
      }
      const accs = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, prof.accountId));
      const acc = accs[0];
      // Security fix chain 2026-11-29 (M8): every delete is scoped
      // to the CALLER's account. The old code deleted the shared
      // profile row (id 1) and every member's self-going rows, so one
      // member deleting their account wiped other members' data.
      // Going rows written before this fix carry no account id and
      // cannot be attributed, so they are left alone.
      const statements: BatchItem<"sqlite">[] = [
        db.delete(schema.accounts).where(eq(schema.accounts.id, prof.accountId)),
        db.delete(schema.profiles).where(eq(schema.profiles.accountId, prof.accountId)),
        db.delete(schema.sessions).where(eq(schema.sessions.accountId, prof.accountId)),
        db.delete(schema.going).where(
          and(
            eq(schema.going.isSelf, 1),
            eq(schema.going.accountId, prof.accountId),
          ),
        ),
      ];
      if (acc && acc.email) {
        statements.push(
          db.delete(schema.emailVerifications).where(eq(schema.emailVerifications.email, acc.email)),
        );
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  listMembers: {
    description: "Lists real signed up members from the database, newest first, with the total count.",
    input: z.object({}),
    response: z.object({ count: z.number(), members: z.array(z.object({ id: z.number(), displayName: z.string(), handle: z.string(), avatarStyle: z.enum(["upload", "m-classic", "m-waves", "m-cap", "m-locs", "f-bob", "f-curls", "f-ponytail", "f-braids"]), avatarGender: z.enum(["male", "female"]), avatarHue: z.number(), avatarImageUrl: z.string(), createdAt: z.string() })) }),
    async handler(db, _args, ctx) {
      const rows = await db.select().from(schema.accounts).orderBy(desc(schema.accounts.id));
      const members: { id: number; displayName: string; handle: string; avatarStyle: typeof rows[number]["avatarStyle"]; avatarGender: typeof rows[number]["avatarGender"]; avatarHue: number; avatarImageUrl: string; createdAt: string }[] = [];
      for (const r of rows.slice(0, 50)) {
        members.push({ id: r.id, displayName: r.displayName, handle: r.handle, avatarStyle: r.avatarStyle, avatarGender: r.avatarGender, avatarHue: r.avatarHue, avatarImageUrl: await avatarImageUrlOf(ctx, r.avatarImageKey), createdAt: r.createdAt.toISOString() });
      }
      return { count: rows.length, members };
    },
  },

  getHealth: {
    description: "Returns a live health snapshot for monitoring: the check time, real row counts from the database, and whether the Tari mainnet indexer answers right now.",
    input: z.object({}),
    response: z.object({
      checkedAt: z.string(),
      database: z.literal("ok"),
      accounts: z.number(),
      events: z.number(),
      tickets: z.number(),
      referenceEvents: z.number(),
      indexerOk: z.boolean(),
      indexerVersion: z.string(),
      epoch: z.number().nullable(),
    }),
    async handler(db, _args, _ctx) {
      const [accounts, events, tickets, referenceEvents] = await Promise.all([
        db.select({ id: schema.accounts.id }).from(schema.accounts),
        db.select({ id: schema.events.id }).from(schema.events),
        db.select({ id: schema.tickets.id }).from(schema.tickets),
        db.select({ id: schema.referenceEvents.id }).from(schema.referenceEvents),
      ]);
      let indexerOk = false;
      let indexerVersion = "";
      let epoch: number | null = null;
      try {
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 6000);
        const r = await fetch("https://indexer-a.ootle.tari.com/info", {
          signal: c.signal,
          headers: { accept: "application/json" },
        });
        clearTimeout(t);
        if (r.ok) {
          const j = (await r.json()) as Record<string, unknown>;
          indexerVersion = typeof j.version === "string" ? j.version : "";
          epoch = typeof j.current_epoch === "number" ? j.current_epoch : null;
          indexerOk = true;
        }
      } catch {
        indexerOk = false;
      }
      return {
        checkedAt: new Date().toISOString(),
        database: "ok" as const,
        accounts: accounts.length,
        events: events.length,
        tickets: tickets.length,
        referenceEvents: referenceEvents.length,
        indexerOk,
        indexerVersion,
        epoch,
      };
    },
  },

  getLiveFeed: {
    description: "Pulls live data from the Tari mainnet indexer: network info, published templates catalogue and recent transactions. This is the live events and activity feed.",
    input: z.object({}),
    response: z.object({
      checkedAt: z.string(),
      ok: z.boolean(),
      version: z.string(),
      epoch: z.number().nullable(),
      templates: z.array(z.object({ name: z.string(), address: z.string(), epoch: z.number(), author: z.string() })),
      recent: z.array(z.object({ id: z.string(), outcome: z.string(), fees: z.number(), at: z.string() })),
    }),
    async handler(_db, _args, _ctx) {
      // Security fix chain 2026-11-29 (M10): same indexer-proxy cap
      // as getIndexerStatus — the live feed fires three 9s fetches.
      checkActionRateLimit(
        "live-feed:global",
        30,
        60 * 1000,
        "Too many live feed checks. Wait a minute and try again.",
      );
      const base = "https://indexer-a.ootle.tari.com";
      let version = ""; let epoch: number | null = null; let ok = false;
      const templates: { name: string; address: string; epoch: number; author: string }[] = [];
      const recent: { id: string; outcome: string; fees: number; at: string }[] = [];
      try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 9000);
        const r = await fetch(`${base}/info`, { signal: c.signal, headers: { accept: "application/json" } }); clearTimeout(t);
        if (r.ok) { const j = (await r.json()) as Record<string, unknown>; version = typeof j.version === "string" ? j.version : ""; epoch = typeof j.current_epoch === "number" ? j.current_epoch : null; ok = true; }
      } catch { ok = false; }
      try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 9000);
        const r = await fetch(`${base}/templates/catalogue?limit=30`, { signal: c.signal, headers: { accept: "application/json" } }); clearTimeout(t);
        if (r.ok) { const j = (await r.json()) as { entries?: { template_name?: string; template_address?: string; at_epoch?: number; author_public_key?: string }[] }; for (const e of j.entries ?? []) { if (e.template_name && e.template_address) templates.push({ name: e.template_name, address: e.template_address, epoch: e.at_epoch ?? 0, author: (e.author_public_key ?? "").slice(0, 12) }); } }
      } catch { /* keep what we have */ }
      try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 9000);
        const r = await fetch(`${base}/transactions/recent`, { signal: c.signal, headers: { accept: "application/json" } }); clearTimeout(t);
        if (r.ok) { const j = (await r.json()) as { transactions?: { transaction_id?: string; created_at?: string; summary?: { outcome?: string; total_fees_paid?: number } }[] }; for (const tx of (j.transactions ?? []).slice(0, 12)) { if (tx.transaction_id) recent.push({ id: tx.transaction_id, outcome: tx.summary?.outcome ?? "Commit", fees: tx.summary?.total_fees_paid ?? 0, at: tx.created_at ?? "" }); } }
      } catch { /* keep what we have */ }
      return { checkedAt: new Date().toISOString(), ok, version, epoch, templates, recent };
    },
  },

  getTariConfig: {
    description: "Returns the saved Tari chain settings.",
    input: z.object({}),
    response: z.object({
      config: z
        .object({
          network: z.enum(["mainnet", "esmeralda"]),
          templateAddress: z.string(),
          componentAddress: z.string(),
          tariPaymentAddress: z.string(),
          codeUrl: z.string(),
          appUrl: z.string(),
          description: z.string(),
          announcementUrl: z.string(),
          announcementPlatform: z.enum([
            "bluesky",
            "reddit",
            "medium",
            "youtube",
            "x",
            "none",
          ]),
          licence: z.string(),
        })
        .nullable(),
    }),
    async handler(db, _args, _ctx) {
      const rows = await db
        .select()
        .from(schema.tariConfig)
        .where(eq(schema.tariConfig.id, 1));
      const r = rows[0];
      if (!r) return { config: null };
      return {
        config: {
          network: r.network,
          templateAddress: r.templateAddress,
          componentAddress: r.componentAddress,
          tariPaymentAddress: r.tariPaymentAddress,
          codeUrl: r.codeUrl,
          appUrl: r.appUrl,
          description: r.description,
          announcementUrl: r.announcementUrl,
          announcementPlatform: r.announcementPlatform,
          licence: r.licence,
        },
      };
    },
  },

  saveTariConfig: {
    description: "Saves the Tari chain settings.",
    input: z.object({
      network: z.enum(["mainnet", "esmeralda"]),
      templateAddress: z.string().trim().max(220),
      componentAddress: z.string().trim().max(220),
      tariPaymentAddress: z.string().trim().max(220),
      codeUrl: z.string().trim().max(500),
      appUrl: z.string().trim().max(500),
      description: z.string().trim().max(1200),
      announcementUrl: z.string().trim().max(500),
      announcementPlatform: z.enum([
        "bluesky",
        "reddit",
        "medium",
        "youtube",
        "x",
        "none",
      ]),
      licence: z.string().trim().min(1).max(60),
      // Security fix chain 2026-11-29 (H2): when a fresh event is
      // created on chain, the component it returns is bound to that
      // event here, so buyTicket can tell on-chain events from app
      // events by the event row instead of trusting the client.
      eventId: z.number().int().positive().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(db, args, ctx): Promise<{ ok: true }> {
      // Security fix chain 2026-11-29 (H2): chain settings are
      // admin-only. Any signed-in member used to be able to point the
      // app at a different template or component.
      await requireAdmin(db, ctx);
      if (args.announcementPlatform === "x") {
        throw new Error(
          "That announcement platform is not supported.",
        );
      }
      const osi = ["MIT", "Apache 2.0", "AGPL 3.0", "BSD 3 Clause", "GPL 3.0"];
      if (!osi.includes(args.licence)) {
        throw new Error(
          "Pick an OSI approved licence such as MIT.",
        );
      }
      if (
        args.templateAddress &&
        !/^template_[0-9a-fA-F]{64}$/.test(args.templateAddress)
      ) {
        throw new Error(
          "Template address must look like template_ plus 64 hex characters.",
        );
      }
      if (
        args.componentAddress &&
        !/^component_[0-9a-fA-F]{64}$/.test(args.componentAddress)
      ) {
        throw new Error(
          "Component address must look like component_ plus 64 hex characters.",
        );
      }
      const rows = await db
        .select()
        .from(schema.tariConfig)
        .where(eq(schema.tariConfig.id, 1));
      const values = {
        network: args.network,
        templateAddress: args.templateAddress,
        componentAddress: args.componentAddress,
        tariPaymentAddress: args.tariPaymentAddress,
        codeUrl: args.codeUrl,
        appUrl: args.appUrl,
        description: args.description,
        announcementUrl: args.announcementUrl,
        announcementPlatform: args.announcementPlatform,
        licence: args.licence,
        updatedAt: new Date(),
      };
      if (rows[0]) {
        await db
          .update(schema.tariConfig)
          .set(values)
          .where(eq(schema.tariConfig.id, 1));
      } else {
        await db.insert(schema.tariConfig).values({ id: 1, ...values });
      }
      // H2: bind the saved component to its event, if one was named.
      if (args.eventId !== undefined && args.componentAddress) {
        await db
          .update(schema.events)
          .set({ componentAddress: args.componentAddress })
          .where(eq(schema.events.id, args.eventId));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  },

  listReferenceEvents: {
    description:
      "Lists the verified third party Web3 reference events shown on Discover with links to their official sites.",
    input: z.object({}),
    response: z.object({ events: z.array(referenceEventShape) }),
    async handler(db, _args, _ctx): Promise<{ events: Array<z.infer<typeof referenceEventShape>> }> {
      const rows = await db
        .select()
        .from(schema.referenceEvents)
        .orderBy(asc(schema.referenceEvents.startsAt));
      return {
        events: rows.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          startsAt: r.startsAt.toISOString(),
          endsAt: r.endsAt ? r.endsAt.toISOString() : null,
          dateNote: r.dateNote,
          city: r.city,
          country: r.country,
          venue: r.venue,
          online: r.online === 1,
          url: r.url,
        })),
      };
    },
  },

  importReferenceEvents: {
    description:
      "Imports the user supplied verified Web3 reference listings once; does nothing when they are already stored.",
    input: z.object({}),
    response: referenceImportResponse,
    async handler(db, _args, ctx): Promise<z.infer<typeof referenceImportResponse>> {
      // Security fix chain 2026-11-29 (L9): importing reference
      // listings is a write — it needs a session. It still no-ops
      // once seeded, so this changes nothing for the live data.
      await requireSessionProfile(db, ctx);
      const existing = await db
        .select({ id: schema.referenceEvents.id })
        .from(schema.referenceEvents)
        .limit(1);
      if (existing.length > 0) {
        return { ok: true, imported: 0 };
      }
      const now = new Date();
      await db.insert(schema.referenceEvents).values(
        REFERENCE_EVENTS.map((e) => ({
          name: e.name,
          kind: e.kind,
          startsAt: e.startsAt,
          endsAt: e.endsAt,
          dateNote: e.dateNote,
          city: e.city,
          country: e.country,
          venue: "",
          online: e.online,
          url: e.url,
          createdAt: now,
        })),
      );
      ctx.invalidateQueries();
      return { ok: true, imported: REFERENCE_EVENTS.length };
    },
  },
} satisfies ActionRegistry;

// The client imports this type only (erased at build) to type its
// action calls against the same registry the server runs.
export type Actions = typeof actions;
