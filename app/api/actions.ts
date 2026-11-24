// Vercel serverless entrypoint for every Doorlist action.
//
// POST /api/actions with JSON { action: string, args: object } returns
// { ok: true, data } or { ok: false, error: string }. All dispatch logic
// lives in server/dispatch.ts (shared with the Netlify entrypoint); this
// file only adapts the Vercel req/res shape to it.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { dispatchAction } from "../server/dispatch";

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
