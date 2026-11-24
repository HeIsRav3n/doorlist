// Netlify Function entrypoint for every Doorlist action.
//
// Modern Netlify handler (.mts): POST /api/actions (see `config` below)
// with JSON { action: string, args: object } returns
// { ok: true, data } or { ok: false, error: string }. All dispatch logic
// lives in server/dispatch.ts (shared with the Vercel entrypoint); this
// file only adapts the Web Request/Response shape to it.
//
// No @netlify/functions dependency: the handler and config are typed
// structurally so the function bundles with plain esbuild and no extra
// package. Env vars (TURSO_*, BREVO_API_KEY, RESEND_API_KEY, EMAIL_FROM, GMAIL_USER,
// GMAIL_APP_PASSWORD) are read from process.env, which Netlify
// populates from the site settings.
import { dispatchAction } from "../../server/dispatch";

export default async function handler(req: Request): Promise<Response> {
  const headers = { "Content-Type": "application/json" };
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ ok: false, error: "Method not allowed" }),
      { status: 405, headers },
    );
  }
  let body: unknown = {};
  try {
    const text = await req.text();
    body = text ? JSON.parse(text) : {};
  } catch (e) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: e instanceof Error ? e.message : "Bad body",
      }),
      { status: 200, headers },
    );
  }
  const result = await dispatchAction(body);
  return new Response(JSON.stringify(result.payload), {
    status: result.status,
    headers,
  });
}

// Serve ONLY at /api/actions — the client posts there, and no redirect
// rule is needed for the API path.
export const config = { path: "/api/actions" };
