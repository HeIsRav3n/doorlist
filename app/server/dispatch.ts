// Framework-agnostic dispatch for every Doorlist action.
//
// POST a JSON body { action: string, args: object } and this returns the
// same envelope every host uses: { ok: true, data } or { ok: false, error }.
// The action's zod `input` schema validates args first; the handler runs as
// handler(db, input, ctx) and its return value is checked against the
// action's `response` schema when one is declared, mirroring the validation
// the space-sdk runtime used to do.
//
// Both serverless entrypoints call this — api/actions.ts (Vercel) and
// netlify/functions/actions.ts (Netlify) — so the action logic lives in
// exactly one place and the two hosts cannot drift apart.
import {
  actions,
  hashSessionToken,
  type ActionRegistry,
} from "./actions-ported";
import { getDb } from "./db";
import { createBlobs } from "./blobs";
import { toMemberError } from "./errors";
import type { ActionContext } from "./context";

export type DispatchResult =
  | { status: 200; payload: { ok: true; data: unknown } }
  | { status: number; payload: { ok: false; error: string } };

export async function dispatchAction(body: unknown): Promise<DispatchResult> {
  try {
    const { action, args } = (body ?? {}) as {
      action?: unknown;
      args?: unknown;
    };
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
    // Session token rides alongside args, never inside them: zod strips
    // unknown keys, so the token must be read from the body before the
    // input schema runs. Only its hash ever reaches a handler.
    const rawToken = (body as { sessionToken?: unknown })?.sessionToken;
    const ctx: ActionContext = {
      blobs: createBlobs(),
      invalidateQueries: () => {},
      viewer: null,
      sessionTokenHash:
        typeof rawToken === "string" && rawToken.length > 0
          ? hashSessionToken(rawToken)
          : null,
    };
    const data = await entry.handler(getDb(), parsed.data, ctx);
    if (entry.response) {
      const checked = entry.response.safeParse(data);
      if (!checked.success) {
        throw new Error("Action returned an unexpected shape");
      }
      return { status: 200, payload: { ok: true, data: checked.data } };
    }
    return { status: 200, payload: { ok: true, data } };
  } catch (e) {
    // A database error reaches the member only as the generic line;
    // toMemberError logs the real error server-side. Validation and
    // plain-worded handler errors keep their own messages.
    return {
      status: 200,
      payload: {
        ok: false,
        error: toMemberError(e),
      },
    };
  }
}
