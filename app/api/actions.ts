// Vercel serverless entrypoint for every Doorlist action.
//
// POST /api/actions with JSON { action: string, args: object } returns
// { ok: true, data } or { ok: false, error: string }. All dispatch logic
// lives in server/dispatch.ts (shared with the Netlify entrypoint); this
// file only adapts the Vercel req/res shape to it.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { dispatchAction } from "../server/dispatch";

// Deep scan 2026-11-29 (M11): the Vercel entrypoint sets the same
// security headers as the Render server (server/render-server.ts).
// No Content-Security-Policy: the Tari connector and Fontshare load
// from external origins, and a wrong CSP would break wallet connect.
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(self)",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cache-Control": "no-store",
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }
  let body: unknown;
  try {
    body =
      typeof req.body === "string" ? JSON.parse(req.body) : (req.body ?? {});
  } catch (e) {
    res
      .status(200)
      .json({ ok: false, error: e instanceof Error ? e.message : "Bad body" });
    return;
  }
  const result = await dispatchAction(body);
  res.status(result.status).json(result.payload);
}
