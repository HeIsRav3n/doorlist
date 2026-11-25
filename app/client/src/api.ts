// Typed RPC client for the Vercel port. The server is a Vercel serverless
// function at POST /api/actions taking JSON {action, args} and returning
// {ok: true, data} or {ok: false, error}. This client posts there (same
// origin, relative path) and returns data on ok, or throws an Error carrying
// the server's error string on failure.
//
// `import type { Actions }` is type-only by design: the client bundle never
// pulls in any server runtime. The Actions type comes from the ported server
// module at ../../server/actions-ported (owned by the server port). Its entries
// are `{ input, response?, handler }` records, so each action maps to a
// typed (args) => Promise<response> function. The registry is declared
// with `satisfies ActionRegistry`, so per-action input/response types are
// preserved (a plain Record annotation would erase them) and the mapping
// below recovers exact per-action types. The runtime contract (POST
// {action, args} -> {ok, data} / {ok, error}) is what is enforced.

import type { Actions } from "../../server/actions-ported";
import type { z } from "zod";

type FromInputResponse<A> = A extends {
  input: infer Req;
  response: infer Res;
}
  ? Req extends z.ZodType
    ? Res extends z.ZodType
      ? (args: z.input<Req>) => Promise<z.output<Res>>
      : (args: z.input<Req>) => Promise<any>
    : (args: any) => Promise<any>
  : A extends { input: infer Req }
    ? Req extends z.ZodType
      ? (args: z.input<Req>) => Promise<any>
      : (args: any) => Promise<any>
    : A extends { request: infer Req; response: infer Res }
      ? Req extends z.ZodType
        ? Res extends z.ZodType
          ? (args: z.input<Req>) => Promise<z.output<Res>>
          : (args: z.input<Req>) => Promise<any>
        : (args: any) => Promise<any>
      : (args: any) => Promise<any>;

type ClientFn<A> = A extends (args: infer Args) => Promise<infer Res>
  ? (args: Args) => Promise<Res>
  : FromInputResponse<A>;

export type ActionClient<A> = {
  [K in keyof A]: ClientFn<A[K]>;
};

const SESSION_KEY = "doorlist.sessionToken";

// Audit 2026-11-25: the session token is the device's credential for
// signed-in actions. It lives only in this browser's localStorage and
// is sent as a body field (never a cookie, so there is no CSRF vector
// from cookie auth). Only its hash is stored server-side.
export function getSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}
export function setSessionToken(token: string): void {
  try {
    localStorage.setItem(SESSION_KEY, token);
  } catch {
    // Private browsing can refuse storage; the app still works
    // signed-out and asks to sign in again.
  }
}
export function clearSessionToken(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clear.
  }
}

async function callAction(action: string, args: unknown): Promise<unknown> {
  let res: Response;
  try {
    const sessionToken = getSessionToken();
    const body: Record<string, unknown> = { action, args: args ?? {} };
    if (sessionToken) body.sessionToken = sessionToken;
    res = await fetch("/api/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    // A failed fetch (offline, server down) is retryable; mark it so the
    // QueryClient retry policy can tell it apart from a refused action.
    const error = new Error(
      err instanceof Error ? err.message : "Could not reach Doorlist",
    );
    (error as Error & { retrySafe?: boolean }).retrySafe = true;
    throw error;
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (body && typeof body === "object" && (body as { ok?: unknown }).ok) {
    return (body as { data?: unknown }).data;
  }
  const message =
    body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
      ? (body as { error: string }).error
      : `Action ${action} failed${res.status ? ` (${res.status})` : ""}`;
  const error = new Error(message);
  // A 5xx from the API is a server-side failure, not a refusal: retryable.
  if (res.status >= 500) {
    (error as Error & { retrySafe?: boolean }).retrySafe = true;
  }
  throw error;
}

export const api = new Proxy({} as ActionClient<Actions>, {
  get(_target, action) {
    if (typeof action !== "string") return undefined;
    return (args: unknown) => callAction(action, args);
  },
}) as ActionClient<Actions>;

// Re-exported for convenience so client code can do
//
//     import { api, type ApiResponse } from "./api";
//     type EventT = ApiResponse<typeof api, "listEvents">["events"][number];
//
export type ApiRequest<
  C extends Record<string, (args: never) => Promise<unknown>>,
  K extends keyof C,
> = Parameters<C[K]>[0];

export type ApiResponse<
  C extends Record<string, (args: never) => Promise<unknown>>,
  K extends keyof C,
> = Awaited<ReturnType<C[K]>>;
