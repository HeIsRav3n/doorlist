// Doorlist core tests: the money maths and the auth primitives.
// Run with `npm test` (vitest). Ported from the Muse space; all 24
// tests kept, only the runner import, the module path and the email
// asset path changed.

import { describe, expect, test } from "vitest";
import { readFileSync, statSync } from "node:fs";
import {
  LOGO_EMAIL_PNG_BASE64,
  SOON_EMAIL_PNG_BASE64,
} from "../email-assets";
import {
  WALLET_DISCOUNT_RATE,
  XP_PER_CHECK_IN,
  buildVerificationEmail,
  dropPendingEmailCode,
  hashEmailCode,
  hashSignInPin,
  holderGameStats,
  emailImageBaseUrl,
  hostedImagesForBrevo,
  selectEmailProvider,
  sendVerificationEmail,
  sixDigitCode,
  stashPendingEmailCode,
  takePendingEmailCode,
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
