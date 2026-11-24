// Vercel serverless entrypoint for every Doorlist action.
//
// POST /api/actions with JSON { action: string, args: object } returns
// { ok: true, data } or { ok: false, error: string }. The action's zod
// `input` schema validates args first; the handler runs as
// handler(db, input, ctx) and its return value is checked against the
// action's `response` schema when one is declared, mirroring the
// validation the space-sdk runtime used to do.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  actions,
  type ActionContext,
  type ActionRegistry,
} from "../server/actions-ported";
import { getDb } from "../server/db";
import { createBlobs } from "../server/blobs";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }
  try {
    const body =
      typeof req.body === "string" ? JSON.parse(req.body) : (req.body ?? {});
    const { action, args } = body as { action?: unknown; args?: unknown };
    if (typeof action !== "string" || !action) {
      throw new Error("Missing action name");
    }
    const entry = (actions as ActionRegistry)[action];
    if (!entry) {
      throw new Error(`Unknown action: ${action}`);
    }
    const parsed = entry.input.safeParse(args ?? {});
    if (!parsed.success) {
      throw new Error(
        parsed.error.issues.map((i) => i.message).join("; "),
      );
    }
    const ctx: ActionContext = {
      blobs: createBlobs(),
      invalidateQueries: () => {},
      viewer: null,
    };
    const data = await entry.handler(getDb(), parsed.data, ctx);
    if (entry.response) {
      const checked = entry.response.safeParse(data);
      if (!checked.success) {
        throw new Error("Action returned an unexpected shape");
      }
      res.status(200).json({ ok: true, data: checked.data });
      return;
    }
    res.status(200).json({ ok: true, data });
  } catch (e) {
    res
      .status(200)
      .json({ ok: false, error: e instanceof Error ? e.message : "Action failed" });
  }
}
