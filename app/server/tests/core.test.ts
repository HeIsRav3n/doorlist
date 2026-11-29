// Doorlist core tests: the money maths and the auth primitives.
// Run with `npm test` (vitest). Ported from the Muse space; all 24
// tests kept, only the runner import, the module path and the email
// asset path changed.

import { afterEach, describe, expect, test, vi } from "vitest";
import { readFileSync, statSync } from "node:fs";
import {
  LOGO_EMAIL_PNG_BASE64,
  SOON_EMAIL_PNG_BASE64,
} from "../email-assets";
import {
  WALLET_DISCOUNT_RATE,
  XP_PER_CHECK_IN,
  buildVerificationEmail,
  checkEmailCodeRateLimit,
  checkSignInRateLimit,
  dropPendingEmailCode,
  hashEmailCode,
  hashSessionToken,
  hashSignInPin,
  hashSignInPinV2,
  holderGameStats,
  emailImageBaseUrl,
  hostedImagesForBrevo,
  selectEmailProvider,
  sendVerificationEmail,
  issueSessionToken,
  recordEmailCodeRequest,
  recordSignInFailure,
  recordSignInSuccess,
  sixDigitCode,
  stashPendingEmailCode,
  takePendingEmailCode,
  verifySignInPin,
  walletPriceOf,
} from "../actions-ported";

describe("wallet discount pricing", () => {
  test("the discount rate is 25 percent", () => {
    expect(WALLET_DISCOUNT_RATE).toBe(0.25);
  });

  test("wallet buyers pay three quarters of the listed price", () => {
    expect(walletPriceOf(100)).toBe(75);
    expect(walletPriceOf(40)).toBe(30);
    expect(walletPriceOf(200)).toBe(150);
  });

  test("wallet prices round to whole cents and free stays free", () => {
    expect(walletPriceOf(33.33)).toBe(25);
    expect(walletPriceOf(19.99)).toBe(14.99);
    expect(walletPriceOf(0)).toBe(0);
  });
});

describe("email verification codes", () => {
  test("codes are always six digits", () => {
    for (let i = 0; i < 200; i++) {
      expect(sixDigitCode()).toMatch(/^\d{6}$/);
    }
  });

  test("codes are not constant", () => {
    const seen = new Set(Array.from({ length: 50 }, () => sixDigitCode()));
    expect(seen.size).toBeGreaterThan(40);
  });

  test("the stored hash matches only the exact email and code pair", async () => {
    const a = await hashEmailCode("a@example.com", "123456");
    const again = await hashEmailCode("a@example.com", "123456");
    const otherCode = await hashEmailCode("a@example.com", "654321");
    const otherEmail = await hashEmailCode("b@example.com", "123456");
    expect(a).toBe(again);
    expect(a).not.toBe(otherCode);
    expect(a).not.toBe(otherEmail);
  });

  test("the hash never contains the code itself", async () => {
    const hash = await hashEmailCode("a@example.com", "123456");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("123456");
  });

  test("a stashed code can be taken exactly once", () => {
    stashPendingEmailCode("fetch@example.com", "123456", Date.now() + 600000);
    const first = takePendingEmailCode("fetch@example.com");
    expect(first?.code).toBe("123456");
    expect(takePendingEmailCode("fetch@example.com")).toBeNull();
  });

  test("a dropped code can no longer be taken", () => {
    stashPendingEmailCode("drop@example.com", "654321", Date.now() + 600000);
    dropPendingEmailCode("drop@example.com");
    expect(takePendingEmailCode("drop@example.com")).toBeNull();
  });

  test("stashing a fresh code replaces the one before it", () => {
    stashPendingEmailCode("swap@example.com", "111111", Date.now() + 600000);
    stashPendingEmailCode("swap@example.com", "222222", Date.now() + 600000);
    expect(takePendingEmailCode("swap@example.com")?.code).toBe("222222");
  });
});

describe("email sender selection", () => {
  test("Brevo wins when a Brevo key is set, even with Gmail and Resend keys", () => {
    expect(
      selectEmailProvider({
        BREVO_API_KEY: "xkeysib-fake",
        GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
        RESEND_API_KEY: "re_test",
      }),
    ).toBe("brevo");
  });

  test("Brevo wins over Gmail alone", () => {
    expect(
      selectEmailProvider({
        BREVO_API_KEY: "xkeysib-fake",
        GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
      }),
    ).toBe("brevo");
  });

  test("Brevo points the logo and Soon at hosted URLs and leaves no data: or cid: behind", () => {
    const mail = buildVerificationEmail("123456", 10);
    const html = hostedImagesForBrevo(mail.html);
    expect(html).toContain("123456");
    expect(html).toContain("Powered by Tari");
    // Gmail strips data: URIs in HTML email, so Brevo must use hosted
    // absolute URLs (Brevo re-hosts external img URLs on its own CDN).
    expect(html).toContain(
      "https://doorlist-18kn.netlify.app/logo-email.png",
    );
    expect(html).toContain(
      "https://doorlist-18kn.netlify.app/soon-email.png",
    );
    expect(html).not.toContain("data:image");
    expect(html).not.toContain("cid:doorlist-logo");
    expect(html).not.toContain("cid:doorlist-soon");
  });

  test("Brevo image base URL honours EMAIL_IMAGE_BASE_URL and strips a trailing slash", () => {
    expect(
      emailImageBaseUrl({ EMAIL_IMAGE_BASE_URL: "https://example.test/" }),
    ).toBe("https://example.test");
    expect(emailImageBaseUrl({})).toBe(
      "https://doorlist-18kn.netlify.app",
    );
    const mail = buildVerificationEmail("123456", 10);
    expect(
      hostedImagesForBrevo(mail.html, "https://example.test/"),
    ).toContain("https://example.test/logo-email.png");
  });

  test("the hosted email images are the compressed pair, under 50 KB together", () => {
    const logo = statSync(
      new URL("../../public/logo-email.png", import.meta.url),
    );
    const soon = statSync(
      new URL("../../public/soon-email.png", import.meta.url),
    );
    expect(logo.size).toBe(16785);
    expect(soon.size).toBe(32905);
    expect(logo.size + soon.size).toBeLessThan(50000);
  });

  test("Gmail SMTP wins when an app password is set, even with a Resend key", () => {
    expect(
      selectEmailProvider({
        GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
        RESEND_API_KEY: "re_test",
      }),
    ).toBe("gmail");
  });

  test("Resend is the fallback when no Brevo key or Gmail app password is set", () => {
    expect(selectEmailProvider({ RESEND_API_KEY: "re_test" })).toBe(
      "resend",
    );
  });

  test("no sender is configured when no key is set", () => {
    expect(selectEmailProvider({})).toBe("none");
  });

  test("sending with no sender configured refuses before creating anything", async () => {
    const savedBrevo = process.env.BREVO_API_KEY;
    const savedGmail = process.env.GMAIL_APP_PASSWORD;
    const savedResend = process.env.RESEND_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.GMAIL_APP_PASSWORD;
    delete process.env.RESEND_API_KEY;
    try {
      await expect(
        sendVerificationEmail("nobody@example.com", "123456", 10),
      ).rejects.toThrow("Email is not configured yet");
    } finally {
      if (savedBrevo !== undefined) {
        process.env.BREVO_API_KEY = savedBrevo;
      }
      if (savedGmail !== undefined) {
        process.env.GMAIL_APP_PASSWORD = savedGmail;
      }
      if (savedResend !== undefined) {
        process.env.RESEND_API_KEY = savedResend;
      }
    }
  });

  test("sending with a fake Brevo key fails at Brevo, not at the images", async () => {
    const savedBrevo = process.env.BREVO_API_KEY;
    const savedGmail = process.env.GMAIL_APP_PASSWORD;
    const savedResend = process.env.RESEND_API_KEY;
    process.env.BREVO_API_KEY = "xkeysib-fake-key-for-tests-only";
    delete process.env.GMAIL_APP_PASSWORD;
    delete process.env.RESEND_API_KEY;
    try {
      await expect(
        sendVerificationEmail("nobody@example.com", "123456", 10),
      ).rejects.toThrow("Could not send the verification email");
    } finally {
      if (savedBrevo !== undefined) {
        process.env.BREVO_API_KEY = savedBrevo;
      } else {
        delete process.env.BREVO_API_KEY;
      }
      if (savedGmail !== undefined) {
        process.env.GMAIL_APP_PASSWORD = savedGmail;
      }
      if (savedResend !== undefined) {
        process.env.RESEND_API_KEY = savedResend;
      }
    }
  }, 20_000);
});

describe("verification email template", () => {
  const mail = buildVerificationEmail("123456", 10);

  test("the subject is plain and names the code", () => {
    expect(mail.subject).toBe("Your Doorlist code");
  });

  test("the HTML header carries the logo, the wordmark, Soon and the tagline", () => {
    expect(mail.html).toContain('src="cid:doorlist-logo"');
    expect(mail.html).toContain('alt="Doorlist logo"');
    expect(mail.html).toContain('src="cid:doorlist-soon"');
    expect(mail.html).toContain('alt="Soon, the Doorlist mascot"');
    expect(mail.html).toContain("oorlist");
    expect(mail.html).toContain("Find it. Book it. Walk in.");
  });

  test("the code is shown in both bodies and Powered by Tari closes both", () => {
    expect(mail.html).toContain("123456");
    expect(mail.text).toContain("123456");
    expect(mail.html).toContain("Powered by Tari");
    expect(mail.text).toContain("Powered by Tari");
    expect(mail.text).toContain("Find it. Book it. Walk in.");
  });

  test("the copy explains what the code is for and how long it lasts", () => {
    expect(mail.text).toContain("confirm your email address");
    expect(mail.text).toContain("expires in 10 minutes");
    expect(mail.text).toContain("5 tries");
    expect(mail.text).toContain("can be used once");
  });

  test("no visible copy carries a hyphen, in either body or the subject", () => {
    expect(mail.subject).not.toContain("-");
    expect(mail.text).not.toContain("-");
    const visible = mail.html
      .replace(/<head>[\s\S]*?<\/head>/, " ")
      .replace(/<[^>]*>/g, " ");
    expect(visible).not.toContain("-");
  });

  test("no contest or sales copy appears anywhere in the email", () => {
    const all = `${mail.subject}\n${mail.text}\n${mail.html}`.toLowerCase();
    expect(all).not.toContain("contest");
    expect(all).not.toContain("prize");
    expect(all).not.toContain("winner");
    expect(all).not.toContain("discount");
    expect(all).not.toContain("offer");
  });

  test("the two inline email images stay small so the email loads fast", () => {
    // The logo shows at 64 by 64 and Soon at 104 wide in the email.
    // Their files are sized at twice the display size and compressed,
    // so each one stays well under 50 KB and the pair well under
    // 150 KB. If a full size original ever lands here again, this
    // test fails before a slow email ships.
    const assets = new URL("../assets/", import.meta.url);
    const logoBytes = statSync(new URL("logo-email.png", assets)).size;
    const soonBytes = statSync(new URL("soon-email.png", assets)).size;
    expect(logoBytes).toBeLessThan(50_000);
    expect(soonBytes).toBeLessThan(50_000);
    expect(logoBytes + soonBytes).toBeLessThan(150_000);
  });

  test("the embedded email images match the PNG files byte for byte", () => {
    // Regression test for the Netlify ENOENT: the send path no longer
    // reads the images from disk, it uses these embedded bytes, so if
    // the PNGs change without re-embedding, this fails before shipping.
    const assets = new URL("../assets/", import.meta.url);
    const logo = readFileSync(new URL("logo-email.png", assets));
    const soon = readFileSync(new URL("soon-email.png", assets));
    expect(Buffer.from(LOGO_EMAIL_PNG_BASE64, "base64").equals(logo)).toBe(
      true,
    );
    expect(Buffer.from(SOON_EMAIL_PNG_BASE64, "base64").equals(soon)).toBe(
      true,
    );
    expect(logo.length).toBeLessThan(50_000);
    expect(soon.length).toBeLessThan(50_000);
  });

  test("custom image sources replace the inline image defaults", () => {
    const custom = buildVerificationEmail(
      "654321",
      7,
      "https://example.com/logo.png",
      "https://example.com/soon.png",
    );
    expect(custom.html).toContain('src="https://example.com/logo.png"');
    expect(custom.html).toContain('src="https://example.com/soon.png"');
    expect(custom.html).toContain("654321");
    expect(custom.text).toContain("expires in 7 minutes");
  });
});

describe("sign in PINs", () => {
  test("a PIN hash verifies only for the same tag and PIN", async () => {
    const stored = await hashSignInPin("alex_nights", "246810");
    expect(await hashSignInPin("alex_nights", "246810")).toBe(stored);
    expect(await hashSignInPin("alex_nights", "135791")).not.toBe(stored);
    expect(await hashSignInPin("sam_gigs", "246810")).not.toBe(stored);
  });

  test("the stored hash is a digest, never the PIN", async () => {
    const hash = await hashSignInPin("alex_nights", "246810");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("246810");
  });
});

describe("gaming layer from real check ins", () => {
  const day = (y: number, m: number, d: number, h = 20) =>
    new Date(Date.UTC(y, m, d, h));

  test("no check ins means no XP and no streak", () => {
    const s = holderGameStats([]);
    expect(s.checkIns).toBe(0);
    expect(s.xp).toBe(0);
    expect(s.currentStreak).toBe(0);
    expect(s.bestStreak).toBe(0);
  });

  test("XP is exactly the per check in rate times the count", () => {
    const s = holderGameStats([day(2026, 10, 1), day(2026, 10, 3)]);
    expect(s.checkIns).toBe(2);
    expect(s.xp).toBe(2 * XP_PER_CHECK_IN);
  });

  test("two check ins on one day count once towards the streak", () => {
    const s = holderGameStats([day(2026, 10, 1, 12), day(2026, 10, 1, 23)]);
    expect(s.checkIns).toBe(2);
    expect(s.bestStreak).toBe(1);
    expect(s.currentStreak).toBe(1);
  });

  test("consecutive days build a streak and a gap breaks the current one", () => {
    const s = holderGameStats([
      day(2026, 10, 1),
      day(2026, 10, 2),
      day(2026, 10, 3),
      day(2026, 10, 10),
    ]);
    expect(s.bestStreak).toBe(3);
    expect(s.currentStreak).toBe(1);
  });
});

describe("updateEvent", () => {
  // A throwaway in-memory database, migrated with the real drizzle/*.sql
  // files, so the handler runs against the true schema.
  async function freshDb() {
    const { createClient } = await import("@libsql/client");
    const { drizzle } = await import("drizzle-orm/libsql");
    const { readdir, readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const client = createClient({ url: "file::memory:" });
    const db = drizzle(client, { schema: await import("../schema") });
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "drizzle",
    );
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = await readFile(path.join(dir, file), "utf8");
      const statements = sql.includes("--> statement-breakpoint")
        ? sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)
        : [sql.trim()];
      for (const stmt of statements) await client.execute(stmt);
    }
    return db;
  }

  async function seedEvent(db: any) {
    const schema = await import("../schema");
    const inserted = await db
      .insert(schema.events)
      .values({
        title: "Rooftop Sessions Vol. 1",
        description: "Test night.",
        cover: "rooftop",
        category: "nightlife",
        startsAt: new Date("2026-12-07T00:00:00.000Z"),
        timezone: "WAT",
        venueName: "Chicago Isle, Vegas",
        address: "3354, City Of Lights, Las Vegas",
        locality: "Las Vegas",
        lat: null,
        lng: null,
        entrance: "",
        zone: "",
        capacity: 130,
        organiserName: "RAV3N",
        venuePartner: "",
        organiserBps: 8000,
        venueBps: 2000,
        refundCutoffHours: 24,
        status: "live",
      })
      .returning({ id: schema.events.id });
    return inserted[0].id as number;
  }

  // Audit 2026-11-25: updateEvent is a signed-in action now, so the
  // tests sign in first: a profile row carrying the hash of a known
  // test token, and a ctx that presents that token.
  async function signedCtx(db: any) {
    const { hashSessionToken } = await import("../actions-ported");
    const schema = await import("../schema");
    await db.insert(schema.profiles).values({
      id: 1,
      accountId: null,
      displayName: "Test",
      handle: "test",
      avatarStyle: "m-classic",
      avatarGender: "male",
      avatarHue: 0,
      frame: "none",
      showOnMap: 0,
      showInChat: 1,
      sessionTokenHash: hashSessionToken("test-token"),
      updatedAt: new Date(),
    });
    return {
      blobs: {} as any,
      invalidateQueries: () => {},
      viewer: null,
      sessionTokenHash: hashSessionToken("test-token"),
    } as any;
  }

  test("updates venue and capacity when nothing is sold", async () => {
    const db = await freshDb();
    const id = await seedEvent(db);
    const ctx = await signedCtx(db);
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { eq } = await import("drizzle-orm");
    await actions.updateEvent.handler(db, {
      eventId: id,
      venueName: "Skyfall Rooftop Bar & Lounge, W Las Vegas",
      address: "3940 S Las Vegas Blvd, Las Vegas, NV 89119",
      locality: "Las Vegas",
      lat: 36.09314,
      lng: -115.17762,
      entrance: "64th floor, Skyfall Rooftop Bar & Lounge",
      venuePartner: "W Las Vegas",
      capacity: 30,
    }, ctx);
    const rows = await db.select().from(schema.events).where(eq(schema.events.id, id));
    const row = rows[0];
    expect(row).toBeDefined();
    expect(row!.venueName).toBe("Skyfall Rooftop Bar & Lounge, W Las Vegas");
    expect(row!.address).toBe("3940 S Las Vegas Blvd, Las Vegas, NV 89119");
    expect(row!.capacity).toBe(30);
    expect(row!.lat).toBeCloseTo(36.09314);
    expect(row!.title).toBe("Rooftop Sessions Vol. 1");
  });

  test("refuses when tickets have been sold", async () => {
    const db = await freshDb();
    const id = await seedEvent(db);
    const ctx = await signedCtx(db);
    const schema = await import("../schema");
    await db.insert(schema.ticketTypes).values({
      eventId: id,
      name: "General",
      priceTari: 10,
      fiatLabel: "",
      quantity: 30,
    });
    await db.insert(schema.tickets).values({
      eventId: id,
      ticketTypeId: 1,
      code: "DOORLISTTEST1",
      holderName: "Test",
      source: "buy",
      priceLockedTari: 10,
      status: "valid",
    });
    const { actions } = await import("../actions-ported");
    await expect(
      actions.updateEvent.handler(db, { eventId: id, capacity: 30 }, ctx),
    ).rejects.toThrow("already has tickets sold");
  });

  test("refuses an event that does not exist", async () => {
    const db = await freshDb();
    const ctx = await signedCtx(db);
    const { actions } = await import("../actions-ported");
    await expect(
      actions.updateEvent.handler(db, { eventId: 999, capacity: 30 }, ctx),
    ).rejects.toThrow("does not exist");
  });
});

// Security audit 2026-11-25 (internal audit): the fixes for the
// critical and high findings. These tests pin the behaviour so a
// later change cannot silently reopen the holes.
describe("security audit 2026-11-25", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function freshDb() {
    const { createClient } = await import("@libsql/client");
    const { drizzle } = await import("drizzle-orm/libsql");
    const { readdir, readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const client = createClient({ url: "file::memory:" });
    const db = drizzle(client, { schema: await import("../schema") });
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "drizzle",
    );
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = await readFile(path.join(dir, file), "utf8");
      const statements = sql.includes("--> statement-breakpoint")
        ? sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)
        : [sql.trim()];
      for (const stmt of statements) await client.execute(stmt);
    }
    return db;
  }

  function baseCtx() {
    return { blobs: {} as any, invalidateQueries: () => {}, viewer: null } as any;
  }
  function ctxFor(token: string | null) {
    const ctx = baseCtx();
    if (token) ctx.sessionTokenHash = hashSessionToken(token);
    return ctx;
  }

  async function signUpMember(db: any, handle: string, email: string, pin = "2468") {
    const schema = await import("../schema");
    const { actions } = await import("../actions-ported");
    await db.insert(schema.emailVerifications).values({
      email,
      codeHash: "test",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      verified: 1,
      consumed: 0,
      createdAt: new Date(),
    });
    const res = await actions.signUp.handler(db, {
      displayName: handle,
      handle,
      email,
      pin,
      avatarStyle: "m-classic",
      avatarGender: "male",
      avatarHue: 0,
      walletAddress: "",
      avatarImageDataBase64: "",
      avatarImageMimeType: "",
    }, baseCtx());
    return res as { ok: true; id: number; memberCount: number; sessionToken: string };
  }

  async function seedEventWithType(db: any) {
    const schema = await import("../schema");
    const inserted = await db.insert(schema.events).values({
      title: "Audit Demo",
      description: "",
      cover: "summit",
      category: "web3",
      startsAt: new Date("2026-11-29T22:00:00.000Z"),
      timezone: "PST",
      venueName: "Online",
      address: "",
      locality: "",
      lat: null,
      lng: null,
      entrance: "",
      zone: "",
      capacity: 10,
      organiserName: "Doorlist",
      venuePartner: "Doorlist",
      organiserBps: 8000,
      venueBps: 2000,
      refundCutoffHours: 24,
      status: "live",
    }).returning({ id: schema.events.id });
    const eventId = inserted[0].id as number;
    const types = await db.insert(schema.ticketTypes).values({
      eventId,
      name: "General",
      priceTari: 10,
      fiatLabel: "10 TARI",
      quantity: 10,
    }).returning({ id: schema.ticketTypes.id });
    return { eventId, ticketTypeId: types[0].id as number };
  }

  async function seedOnChainConfig(db: any) {
    const schema = await import("../schema");
    await db.insert(schema.tariConfig).values({
      id: 1,
      network: "esmeralda",
      templateAddress: "template_" + "f".repeat(64),
      componentAddress: "component_" + "a".repeat(64),
      tariPaymentAddress: "",
      codeUrl: "",
      appUrl: "",
      description: "",
      announcementUrl: "",
      announcementPlatform: "none",
      licence: "MIT",
    });
  }

  // Stubs the Esmeralda indexer transaction result lookup the way
  // dry-run.test.ts stubs the indexer: a 200 means the payment
  // committed, anything else means it did not.
  function stubTxResult(opts: {
    ok?: boolean;
    status?: number;
    throwFetch?: boolean;
  } = {}) {
    const fetchMock = vi.fn(async (url: string) => {
      if (!url.includes("/transactions/") || !url.includes("/result")) {
        throw new Error(`unexpected fetch: ${url}`);
      }
      if (opts.throwFetch) throw new Error("fetch failed");
      return {
        ok: opts.ok ?? true,
        status: opts.status ?? 200,
        text: async () => "",
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  test("scrypt PIN hash: salted, slow, and verifies only the right PIN", async () => {
    const a = hashSignInPinV2("alex_nights", "2468");
    const b = hashSignInPinV2("alex_nights", "2468");
    expect(a).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(a).not.toBe(b); // random salt: same PIN, different hash
    expect(a).not.toContain("2468");
    expect((await verifySignInPin("alex_nights", "2468", a)).ok).toBe(true);
    expect((await verifySignInPin("alex_nights", "1357", a)).ok).toBe(false);
    expect((await verifySignInPin("sam_gigs", "2468", a)).ok).toBe(false);
  });

  test("legacy SHA-256 PIN hash still verifies once, flagged for upgrade", async () => {
    const legacy = await hashSignInPin("alex_nights", "2468");
    const check = await verifySignInPin("alex_nights", "2468", legacy);
    expect(check.ok).toBe(true);
    expect(check.needsUpgrade).toBe(true);
    expect((await verifySignInPin("alex_nights", "1357", legacy)).ok).toBe(false);
  });

  test("sign in locks after 5 wrong PINs and clears on success", () => {
    const handle = "lockout-test";
    for (let i = 0; i < 5; i++) recordSignInFailure(handle);
    expect(() => checkSignInRateLimit(handle)).toThrow("Too many wrong PINs");
    recordSignInSuccess(handle);
    expect(() => checkSignInRateLimit(handle)).not.toThrow();
  });

  test("email codes: 60 second gap and 3 per hour", () => {
    const email = "rate-limit-test@example.com";
    recordEmailCodeRequest(email);
    expect(() => checkEmailCodeRateLimit(email)).toThrow("Wait a minute");
    const other = "rate-limit-3-per-hour@example.com";
    recordEmailCodeRequest(other);
    recordEmailCodeRequest(other);
    recordEmailCodeRequest(other);
    expect(() => checkEmailCodeRateLimit(other)).toThrow("Too many codes");
  });

  test("sign up issues a session token; getProfile needs it", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const res = await signUpMember(db, "audit_one", "audit-one@example.com");
    expect(res.sessionToken).toMatch(/^[0-9a-f]{64}$/);
    const anon = await actions.getProfile.handler(db, {}, baseCtx());
    expect(anon.profile).toBeNull();
    const mine = await actions.getProfile.handler(db, {}, ctxFor(res.sessionToken));
    expect(mine.profile?.handle).toBe("audit_one");
    const wrong = await actions.getProfile.handler(db, {}, ctxFor(issueSessionToken()));
    expect(wrong.profile).toBeNull();
  });

  test("gated actions refuse anonymous callers and accept the token holder", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const res = await signUpMember(db, "audit_two", "audit-two@example.com");
    const eventArgs = {
      title: "Audit Event",
      description: "",
      cover: "summit" as const,
      category: "web3" as const,
      startsAt: "2026-11-29T22:00:00.000Z",
      timezone: "PST",
      venueName: "Online",
      address: "",
      locality: "",
      lat: null,
      lng: null,
      entrance: "",
      zone: "",
      capacity: 10,
      organiserName: "Doorlist",
      venuePartner: "Doorlist",
      organiserBps: 8000,
      refundCutoffHours: 24,
      types: [{ name: "General", priceTari: 10, fiatLabel: "10 TARI", quantity: 10 }],
    };
    await expect(actions.createEvent.handler(db, eventArgs, baseCtx())).rejects.toThrow(
      "not signed in",
    );
    const created = await actions.createEvent.handler(db, eventArgs, ctxFor(res.sessionToken));
    expect(typeof created.id).toBe("number");
  });

  test("listMyTickets shows only the caller's own tickets", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const one = await signUpMember(db, "audit_a", "audit-a@example.com");
    const two = await signUpMember(db, "audit_b", "audit-b@example.com");
    const { eventId } = await seedEventWithType(db);
    for (const [accountId, code] of [[one.id, "DLAUDIT1"], [two.id, "DLAUDIT2"]] as const) {
      await db.insert(schema.tickets).values({
        eventId,
        ticketTypeId: 1,
        code,
        holderName: "Test",
        source: "buy",
        priceLockedTari: 10,
        status: "valid",
        buyerAccountId: accountId,
      });
    }
    // The profile row holds one signed-in member at a time, so each
    // member signs back in (fresh token) before reading their tickets.
    const oneAgain = await actions.signInByHandle.handler(db, { handle: "audit_a", pin: "2468" }, baseCtx());
    const mine = await actions.listMyTickets.handler(db, {}, ctxFor(oneAgain.sessionToken));
    expect(mine.tickets.map((t: any) => t.code)).toEqual(["DLAUDIT1"]);
    const twoAgain = await actions.signInByHandle.handler(db, { handle: "audit_b", pin: "2468" }, baseCtx());
    const theirs = await actions.listMyTickets.handler(db, {}, ctxFor(twoAgain.sessionToken));
    expect(theirs.tickets.map((t: any) => t.code)).toEqual(["DLAUDIT2"]);
    await expect(actions.listMyTickets.handler(db, {}, baseCtx())).rejects.toThrow("not signed in");
  });

  test("second scan of one ticket is already_used and mints no second collectible", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "audit_door", "audit-door@example.com");
    const { eventId } = await seedEventWithType(db);
    await db.insert(schema.tickets).values({
      eventId,
      ticketTypeId: 1,
      code: "DLDOOR1",
      holderName: "Audit Door",
      source: "buy",
      priceLockedTari: 10,
      status: "valid",
      buyerAccountId: member.id,
    });
    const ctx = ctxFor(member.sessionToken);
    const first = await actions.checkIn.handler(db, { eventId, ticketCode: "DLDOOR1", offline: false }, ctx);
    expect(first.result).toBe("valid");
    expect(first.collectibleMinted).toBe(true);
    const second = await actions.checkIn.handler(db, { eventId, ticketCode: "dldoor1", offline: false }, ctx);
    expect(second.result).toBe("already_used");
    expect(second.collectibleMinted).toBe(false);
    const collectibles = await db.select().from(schema.collectibles);
    expect(collectibles).toHaveLength(1);
  });

  test("door scan of DL3RYP1WZT against the demo event is valid, against another event it is invalid", async () => {
    // Regression, 2026-11-29: the live scan of this real on-chain
    // ticket was checked against the wrong event (Rooftop, id 2)
    // because OrganiserTab hid the demo event, and checkIn returned
    // invalid. Against its own event (id 1) it is valid.
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "audit_door2", "audit-door2@example.com");
    const { eventId } = await seedEventWithType(db);
    const other = await db.insert(schema.events).values({
      title: "Audit Rooftop",
      description: "",
      cover: "rooftop",
      category: "nightlife",
      startsAt: new Date("2026-12-07T00:00:00.000Z"),
      timezone: "WAT",
      venueName: "Skyfall",
      address: "",
      locality: "Las Vegas",
      lat: null,
      lng: null,
      entrance: "",
      zone: "",
      capacity: 30,
      organiserName: "RAV3N",
      venuePartner: "W Las Vegas",
      organiserBps: 8000,
      venueBps: 2000,
      refundCutoffHours: 24,
      status: "live",
    }).returning({ id: schema.events.id });
    await db.insert(schema.tickets).values({
      eventId,
      ticketTypeId: 1,
      code: "DL3RYP1WZT",
      holderName: "RAV3N",
      source: "buy",
      priceLockedTari: 10,
      status: "valid",
      buyerAccountId: member.id,
    });
    const ctx = ctxFor(member.sessionToken);
    const otherEventId = other[0]!.id as number;
    const wrong = await actions.checkIn.handler(db, { eventId: otherEventId, ticketCode: "DL3RYP1WZT", offline: false }, ctx);
    expect(wrong.result).toBe("invalid");
    const right = await actions.checkIn.handler(db, { eventId, ticketCode: "DL3RYP1WZT", offline: false }, ctx);
    expect(right.result).toBe("valid");
    expect(right.collectibleMinted).toBe(true);
  });

  test("signed-in buy stores the member's name, not the client-supplied holder name", async () => {
    // Regression, 2026-11-29: the live door scan greeted the holder
    // as "Welcome in, 1" because buyTicket stored the client-supplied
    // holder name verbatim and a "1" reached it. A signed-in buy is
    // now named after the session profile, so this cannot happen again.
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "RAV3N", "rav3n-name@example.com");
    const { ticketTypeId } = await seedEventWithType(db);
    await actions.buyTicket.handler(db, { ticketTypeId, holderName: "1", buyerAccountId: member.id, txId: "", network: "" }, ctxFor(member.sessionToken));
    const rows = await db.select().from(schema.tickets);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.holderName).toBe("RAV3N");
  });

  test("guest buy keeps the typed holder name", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Guest Name", buyerAccountId: null, txId: "", network: "" }, baseCtx());
    const rows = await db.select().from(schema.tickets);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.holderName).toBe("Guest Name");
  });

  test("door scan greets by the buyer's profile name even when the stored holder name is an account id", async () => {
    // The live ticket DL3RYP1WZT already stores "1"; checkIn resolves
    // the greeting from the buyer account's profile, so the door says
    // the member's name without waiting for the migration.
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "RAV3N", "rav3n-door@example.com");
    const { eventId } = await seedEventWithType(db);
    await db.insert(schema.tickets).values({
      eventId,
      ticketTypeId: 1,
      code: "DL3RYP1WZT",
      holderName: "1",
      source: "buy",
      priceLockedTari: 10,
      status: "valid",
      buyerAccountId: member.id,
    });
    const res = await actions.checkIn.handler(db, { eventId, ticketCode: "DL3RYP1WZT", offline: false }, ctxFor(member.sessionToken));
    expect(res.result).toBe("valid");
    expect(res.holderName).toBe("RAV3N");
    expect(res.collectibleMinted).toBe(true);
  });

  test("migration 0018 backfills numeric holder names and leaves normal names alone", async () => {
    const { createClient } = await import("@libsql/client");
    const { drizzle } = await import("drizzle-orm/libsql");
    const { readdir, readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const schema = await import("../schema");
    const client = createClient({ url: "file::memory:" });
    const db = drizzle(client, { schema });
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "drizzle",
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    const runFile = async (file: string) => {
      const sql = await readFile(path.join(dir, file), "utf8");
      const statements = sql.includes("--> statement-breakpoint")
        ? sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)
        : [sql.trim()];
      for (const stmt of statements) await client.execute(stmt);
    };
    // Apply everything before 0018, seed rows the way live data looks,
    // then run 0018 itself.
    for (const f of files.filter((f) => f < "0018_backfill_ticket_holder_names.sql")) {
      await runFile(f);
    }
    const member = await signUpMember(db, "RAV3N", "rav3n-mig@example.com");
    const { eventId } = await seedEventWithType(db);
    for (const [code, holderName, buyerAccountId] of [
      ["DLMIG1", "1", member.id],
      ["DLMIG2", "Alex", member.id],
      ["DLMIG3", "Guest", null],
    ] as const) {
      await db.insert(schema.tickets).values({
        eventId,
        ticketTypeId: 1,
        code,
        holderName,
        source: "buy",
        priceLockedTari: 10,
        status: "valid",
        buyerAccountId,
      });
    }
    await runFile("0018_backfill_ticket_holder_names.sql");
    const rows = await db.select().from(schema.tickets);
    expect(rows.find((t) => t.code === "DLMIG1")?.holderName).toBe("RAV3N");
    expect(rows.find((t) => t.code === "DLMIG2")?.holderName).toBe("Alex");
    expect(rows.find((t) => t.code === "DLMIG3")?.holderName).toBe("Guest");
  });

  test("wallet discount only applies to the session holder of that account", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { eq } = await import("drizzle-orm");
    const member = await signUpMember(db, "audit_wallet", "audit-wallet@example.com");
    await db.update(schema.accounts).set({ walletAddress: "otl_test_wallet", walletConnected: 1, walletNetwork: "esmeralda" }).where(eq(schema.accounts.id, member.id));
    const { ticketTypeId } = await seedEventWithType(db);
    // A guest buy (no account claimed) pays full price.
    const guest = await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Wallet", buyerAccountId: null, txId: "", network: "" }, baseCtx());
    expect(guest.priceChargedTari).toBe(10);
    expect(guest.walletDiscount).toBe(false);
    // Passing the account id without that member's session is refused:
    // otherwise anyone could attach tickets to someone else's account.
    await expect(actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Wallet", buyerAccountId: member.id, txId: "", network: "" }, baseCtx())).rejects.toThrow("not signed in");
    // The account's own session: 25 percent off, 7.5 charged.
    const mine = await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Wallet", buyerAccountId: member.id, txId: "", network: "" }, ctxFor(member.sessionToken));
    expect(mine.priceChargedTari).toBe(7.5);
    expect(mine.discountTari).toBe(2.5);
    expect(mine.walletDiscount).toBe(true);
  });

  test("on-chain buys charge the full face price, never the wallet discount", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { eq } = await import("drizzle-orm");
    const member = await signUpMember(db, "audit_onchain", "audit-onchain@example.com");
    await db.update(schema.accounts).set({ walletAddress: "otl_test_wallet", walletConnected: 1, walletNetwork: "esmeralda" }).where(eq(schema.accounts.id, member.id));
    const { ticketTypeId } = await seedEventWithType(db);
    const ctx = ctxFor(member.sessionToken);
    // No on-chain event yet: the wallet discount applies (7.5).
    const offChain = await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Chain", buyerAccountId: member.id, txId: "", network: "" }, ctx);
    expect(offChain.priceChargedTari).toBe(7.5);
    expect(offChain.walletDiscount).toBe(true);
    // Now the event is on Tari and the buy carries a wallet payment
    // reference: the template took the full 10, so the ledger must
    // record 10 with no discount — recording 7.5 would say the member
    // paid less than the template took.
    await db.insert(schema.tariConfig).values({
      id: 1,
      network: "esmeralda",
      templateAddress: "template_" + "f".repeat(64),
      componentAddress: "component_" + "a".repeat(64),
      tariPaymentAddress: "",
      codeUrl: "",
      appUrl: "",
      description: "",
      announcementUrl: "",
      announcementPlatform: "none",
      licence: "MIT",
    });
    // Audit 2026-11-29 (item 10a): the buy now checks the payment id
    // against the indexer, so the test stubs a confirmed payment.
    stubTxResult();
    const onChain = await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Chain", buyerAccountId: member.id, txId: "tx_onchain_1", network: "esmeralda" }, ctx);
    expect(onChain.priceChargedTari).toBe(10);
    expect(onChain.discountTari).toBe(0);
    expect(onChain.walletDiscount).toBe(false);
  });

  test("on-chain buy issues the ticket only when the indexer confirms the payment", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    await seedOnChainConfig(db);
    const fetchMock = stubTxResult();
    const bought = await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Chain", buyerAccountId: null, txId: "tx_live_payment_1", network: "esmeralda" }, baseCtx());
    expect(bought.priceChargedTari).toBe(10);
    expect(bought.txId).toBe("tx_live_payment_1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain(
      "https://ootle-indexer-a.tari.com/transactions/tx_live_payment_1/result",
    );
    const tickets = await db.select().from(schema.tickets);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.txId).toBe("tx_live_payment_1");
  });

  test("on-chain buy fails closed when the indexer has no such payment", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    await seedOnChainConfig(db);
    stubTxResult({ ok: false, status: 404 });
    await expect(actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Chain", buyerAccountId: null, txId: "tx_made_up_1", network: "esmeralda" }, baseCtx())).rejects.toThrow(
      "could not be found on Tari",
    );
    expect(await db.select().from(schema.tickets)).toHaveLength(0);
  });

  test("on-chain buy fails closed when the indexer cannot be reached", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    await seedOnChainConfig(db);
    stubTxResult({ throwFetch: true });
    await expect(actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit Chain", buyerAccountId: null, txId: "tx_live_payment_2", network: "esmeralda" }, baseCtx())).rejects.toThrow(
      "could not reach Tari",
    );
    expect(await db.select().from(schema.tickets)).toHaveLength(0);
  });

  test("app tickets need no indexer check and still issue when the indexer is down", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    const fetchMock = stubTxResult({ throwFetch: true });
    const bought = await actions.buyTicket.handler(db, { ticketTypeId, holderName: "Audit App", buyerAccountId: null, txId: "", network: "" }, baseCtx());
    expect(bought.priceChargedTari).toBe(10);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.select().from(schema.tickets)).toHaveLength(1);
  });

  test("buyTicket idempotency: the same key twice returns the same ticket, once", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    const args = {
      ticketTypeId,
      holderName: "Audit Idem",
      buyerAccountId: null,
      txId: "",
      network: "",
      idempotencyKey: "key-first-buy-1",
    };
    const first = await actions.buyTicket.handler(db, args, baseCtx());
    const second = await actions.buyTicket.handler(db, args, baseCtx());
    expect(second.id).toBe(first.id);
    expect(second.code).toBe(first.code);
    expect(second.priceChargedTari).toBe(first.priceChargedTari);
    const tickets = await db.select().from(schema.tickets);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.idempotencyKey).toBe("key-first-buy-1");
  });

  test("buyTicket idempotency: different keys buy two tickets, no key buys as before", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    const base = {
      ticketTypeId,
      holderName: "Audit Idem",
      buyerAccountId: null,
      txId: "",
      network: "",
    };
    const one = await actions.buyTicket.handler(db, { ...base, idempotencyKey: "key-a" }, baseCtx());
    const two = await actions.buyTicket.handler(db, { ...base, idempotencyKey: "key-b" }, baseCtx());
    expect(two.id).not.toBe(one.id);
    expect(two.code).not.toBe(one.code);
    const plain1 = await actions.buyTicket.handler(db, base, baseCtx());
    const plain2 = await actions.buyTicket.handler(db, base, baseCtx());
    expect(plain2.id).not.toBe(plain1.id);
    const tickets = await db.select().from(schema.tickets);
    expect(tickets).toHaveLength(4);
    expect(tickets.filter((t) => t.idempotencyKey === null)).toHaveLength(2);
  });

  test("buyTicket idempotency: the UNIQUE index rejects a second row with the same key", async () => {
    const db = await freshDb();
    const schema = await import("../schema");
    const { eventId } = await seedEventWithType(db);
    const row = {
      eventId,
      ticketTypeId: 1,
      code: "DLIDEM1",
      holderName: "Audit Idem",
      source: "buy" as const,
      priceLockedTari: 10,
      status: "valid" as const,
      idempotencyKey: "key-duplicate",
    };
    await db.insert(schema.tickets).values(row);
    // Drizzle wraps the database error: the SQL is the message and
    // the UNIQUE violation sits on .cause, so check the whole chain.
    let caught: unknown = null;
    try {
      await db.insert(schema.tickets).values({ ...row, code: "DLIDEM2" });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    const chain = `${(caught as Error).message} ${((caught as any).cause?.message ?? "")}`;
    expect(chain).toContain("UNIQUE constraint failed");
    // And many NULL keys are still allowed through the same index.
    await db.insert(schema.tickets).values({ ...row, code: "DLIDEM3", idempotencyKey: null });
    await db.insert(schema.tickets).values({ ...row, code: "DLIDEM4", idempotencyKey: null });
    expect(await db.select().from(schema.tickets)).toHaveLength(3);
  });

  test("buyTicket idempotency: an on-chain replay returns the ticket without a second indexer check", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const { ticketTypeId } = await seedEventWithType(db);
    await seedOnChainConfig(db);
    const fetchMock = stubTxResult();
    const args = {
      ticketTypeId,
      holderName: "Audit Chain",
      buyerAccountId: null,
      txId: "tx_live_payment_9",
      network: "esmeralda",
      idempotencyKey: "key-onchain-replay",
    };
    const first = await actions.buyTicket.handler(db, args, baseCtx());
    expect(first.priceChargedTari).toBe(10);
    const second = await actions.buyTicket.handler(db, args, baseCtx());
    expect(second.id).toBe(first.id);
    expect(second.code).toBe(first.code);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("buyTicket idempotency: a replay is answered even after the type sells out", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const { ticketTypeId } = await seedEventWithType(db);
    const base = {
      ticketTypeId,
      holderName: "Audit Idem",
      buyerAccountId: null,
      txId: "",
      network: "",
    };
    const first = await actions.buyTicket.handler(db, { ...base, idempotencyKey: "key-soldout-1" }, baseCtx());
    for (let i = 2; i <= 10; i++) {
      await actions.buyTicket.handler(db, { ...base, idempotencyKey: `key-soldout-${i}` }, baseCtx());
    }
    expect(await db.select().from(schema.tickets)).toHaveLength(10);
    const replay = await actions.buyTicket.handler(db, { ...base, idempotencyKey: "key-soldout-1" }, baseCtx());
    expect(replay.id).toBe(first.id);
    expect(await db.select().from(schema.tickets)).toHaveLength(10);
  });

  test("check-in never mints a second collectible for a ticket that already has one", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "audit_collect", "audit-collect@example.com");
    const { eventId } = await seedEventWithType(db);
    const inserted = await db.insert(schema.tickets).values({
      eventId,
      ticketTypeId: 1,
      code: "DLDOOR2",
      holderName: "Audit Collect",
      source: "buy",
      priceLockedTari: 10,
      status: "valid",
      buyerAccountId: member.id,
    }).returning({ id: schema.tickets.id });
    const ticketId = inserted[0]!.id as number;
    await db.insert(schema.collectibles).values({
      ticketId,
      eventId,
      name: "Audit Demo · Proof of Attendance",
    });
    const ctx = ctxFor(member.sessionToken);
    const first = await actions.checkIn.handler(db, { eventId, ticketCode: "DLDOOR2", offline: false }, ctx);
    expect(first.result).toBe("valid");
    expect(first.collectibleMinted).toBe(false);
    expect(await db.select().from(schema.collectibles)).toHaveLength(1);
    const tickets = await db.select().from(schema.tickets);
    expect(tickets[0]!.status).toBe("checked_in");
  });

  test("offline check-in refuses an unknown code and queues nothing", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "audit_offline", "audit-offline@example.com");
    const { eventId } = await seedEventWithType(db);
    const ctx = ctxFor(member.sessionToken);
    await expect(actions.checkIn.handler(db, { eventId, ticketCode: "DLNOPE1", offline: true }, ctx)).rejects.toThrow(
      "could not find a ticket",
    );
    expect(await db.select().from(schema.offlineQueue)).toHaveLength(0);
  });

  test("offline check-in queues a real ticket code and leaves the ticket valid", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "audit_offline2", "audit-offline2@example.com");
    const { eventId } = await seedEventWithType(db);
    await db.insert(schema.tickets).values({
      eventId,
      ticketTypeId: 1,
      code: "DLDOOR3",
      holderName: "Audit Offline",
      source: "buy",
      priceLockedTari: 10,
      status: "valid",
      buyerAccountId: member.id,
    });
    const ctx = ctxFor(member.sessionToken);
    const queued = await actions.checkIn.handler(db, { eventId, ticketCode: "dldoor3", offline: true }, ctx);
    expect(queued.result).toBe("queued");
    const queue = await db.select().from(schema.offlineQueue);
    expect(queue).toHaveLength(1);
    expect(queue[0]!.ticketCode).toBe("DLDOOR3");
    const tickets = await db.select().from(schema.tickets);
    expect(tickets[0]!.status).toBe("valid");
  });
});

// Multi-session 2026-11-29 (migration 0017): a second sign in inserts
// a sessions row instead of replacing the profile hash, so the door
// phone and the member's own phone stay signed in at once. The legacy
// profile hash is still accepted, so a device signed in before the
// migration keeps working. A sessions row only works while the
// shared profile row belongs to the same account.
describe("multi-session 2026-11-29", () => {
  async function freshDb() {
    const { createClient } = await import("@libsql/client");
    const { drizzle } = await import("drizzle-orm/libsql");
    const { readdir, readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const client = createClient({ url: "file::memory:" });
    const db = drizzle(client, { schema: await import("../schema") });
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "drizzle",
    );
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = await readFile(path.join(dir, file), "utf8");
      const statements = sql.includes("--> statement-breakpoint")
        ? sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)
        : [sql.trim()];
      for (const stmt of statements) await client.execute(stmt);
    }
    return db;
  }

  function baseCtx() {
    return { blobs: {} as any, invalidateQueries: () => {}, viewer: null } as any;
  }
  function ctxFor(token: string | null) {
    const ctx = baseCtx();
    if (token) ctx.sessionTokenHash = hashSessionToken(token);
    return ctx;
  }

  async function signUpMember(db: any, handle: string, email: string, pin = "2468") {
    const schema = await import("../schema");
    const { actions } = await import("../actions-ported");
    await db.insert(schema.emailVerifications).values({
      email,
      codeHash: "test",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      verified: 1,
      consumed: 0,
      createdAt: new Date(),
    });
    const res = await actions.signUp.handler(db, {
      displayName: handle,
      handle,
      email,
      pin,
      avatarStyle: "m-classic",
      avatarGender: "male",
      avatarHue: 0,
      walletAddress: "",
      deviceLabel: "This phone",
      avatarImageDataBase64: "",
      avatarImageMimeType: "",
    }, baseCtx());
    return res as { ok: true; id: number; memberCount: number; sessionToken: string };
  }

  async function signIn(db: any, handle: string, pin = "2468", deviceLabel = "This phone") {
    const { actions } = await import("../actions-ported");
    const res = await actions.signInByHandle.handler(db, { handle, pin, deviceLabel }, baseCtx());
    return res as { ok: true; displayName: string; sessionToken: string };
  }

  test("two sign-ins for the same account both stay valid", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const first = await signUpMember(db, "multi_one", "multi-one@example.com");
    const door = await signIn(db, "multi_one", "2468", "Door phone");
    const mine = await signIn(db, "multi_one", "2468", "This phone");
    expect(door.sessionToken).not.toBe(mine.sessionToken);
    expect(door.sessionToken).not.toBe(first.sessionToken);
    for (const token of [first.sessionToken, door.sessionToken, mine.sessionToken]) {
      const prof = await actions.getProfile.handler(db, {}, ctxFor(token));
      expect(prof.profile?.handle).toBe("multi_one");
    }
    const listed = await actions.listMySessions.handler(db, {}, ctxFor(mine.sessionToken));
    expect(listed.sessions).toHaveLength(3);
    expect(listed.sessions.map((s: any) => s.deviceLabel).sort()).toEqual(
      ["Door phone", "This phone", "This phone"],
    );
    expect(listed.sessions.filter((s: any) => s.current)).toHaveLength(1);
  });

  test("logging out one device leaves the other signed in", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const first = await signUpMember(db, "multi_two", "multi-two@example.com");
    const door = await signIn(db, "multi_two", "2468", "Door phone");
    await actions.signOut.handler(db, {}, ctxFor(door.sessionToken));
    const gone = await actions.getProfile.handler(db, {}, ctxFor(door.sessionToken));
    expect(gone.profile).toBeNull();
    const kept = await actions.getProfile.handler(db, {}, ctxFor(first.sessionToken));
    expect(kept.profile?.handle).toBe("multi_two");
    const listed = await actions.listMySessions.handler(db, {}, ctxFor(first.sessionToken));
    expect(listed.sessions).toHaveLength(1);
  });

  test("a legacy profile-hash token still works with no sessions row", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const schema = await import("../schema");
    const member = await signUpMember(db, "multi_three", "multi-three@example.com");
    // A device signed in before migration 0017 has only the legacy
    // hash on the profile row: delete every sessions row and the
    // token must still be accepted.
    await db.delete(schema.sessions);
    const prof = await actions.getProfile.handler(db, {}, ctxFor(member.sessionToken));
    expect(prof.profile?.handle).toBe("multi_three");
    const listed = await actions.listMySessions.handler(db, {}, ctxFor(member.sessionToken));
    expect(listed.sessions).toHaveLength(0);
  });

  test("revoking one session kills only that token", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const first = await signUpMember(db, "multi_four", "multi-four@example.com");
    const door = await signIn(db, "multi_four", "2468", "Door phone");
    const listed = await actions.listMySessions.handler(db, {}, ctxFor(first.sessionToken));
    const doorRow = listed.sessions.find((s: any) => s.deviceLabel === "Door phone");
    expect(doorRow).toBeDefined();
    await actions.revokeSession.handler(db, { sessionId: doorRow!.id }, ctxFor(first.sessionToken));
    const gone = await actions.getProfile.handler(db, {}, ctxFor(door.sessionToken));
    expect(gone.profile).toBeNull();
    const kept = await actions.getProfile.handler(db, {}, ctxFor(first.sessionToken));
    expect(kept.profile?.handle).toBe("multi_four");
    // Another member cannot revoke a session that is not theirs:
    // the surviving session from the first member's sign up is
    // still live, but revoking it as the second member is refused.
    const other = await signUpMember(db, "multi_five", "multi-five@example.com");
    const mine = await actions.listMySessions.handler(db, {}, ctxFor(other.sessionToken));
    expect(mine.sessions).toHaveLength(1);
    const firstRow = listed.sessions.find((s: any) => s.deviceLabel === "This phone");
    expect(firstRow).toBeDefined();
    await expect(
      actions.revokeSession.handler(db, { sessionId: firstRow!.id }, ctxFor(other.sessionToken)),
    ).rejects.toThrow("not found");
  });

  test("a session stops working once the profile row belongs to another member", async () => {
    const db = await freshDb();
    const { actions } = await import("../actions-ported");
    const one = await signUpMember(db, "multi_six", "multi-six@example.com");
    await signUpMember(db, "multi_seven", "multi-seven@example.com");
    const gone = await actions.getProfile.handler(db, {}, ctxFor(one.sessionToken));
    expect(gone.profile).toBeNull();
  });
});
