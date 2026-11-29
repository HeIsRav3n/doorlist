// Render entry point for Doorlist — a plain Node HTTP server.
//
// Render's free web service is a long-running Node process, not a
// serverless function, so this file adapts the same shared dispatch
// (server/dispatch.ts) the Netlify function uses to a process that:
//
//   - serves the built Vite client from dist/ as static files, with an
//     SPA fallback to /index.html for every other GET path;
//   - handles POST /api/actions { action, args } -> { ok: true, data } /
//     { ok: false, error }, exactly like the Netlify function;
//   - answers GET /healthz with { ok: true } without touching the
//     database, for Render's health check;
//   - listens on process.env.PORT (Render sets it) on 0.0.0.0.
//
// No dispatch, schema, migration or email logic lives here — all of it
// stays in server/dispatch.ts and server/actions-ported.ts. Env vars
// are the same as on Netlify: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN,
// BREVO_API_KEY, EMAIL_FROM, EMAIL_IMAGE_BASE_URL. Nothing secret is
// hard-coded here.
//
// Build it with `npm run build:server` (esbuild bundle, native/CJS
// deps external, same as the Netlify function). Start it with
// `node dist-server/render-server.mjs`. See render.yaml.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchAction } from "./dispatch";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT ?? 3000);
const HOST = "0.0.0.0";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

// Audit 2026-11-25: baseline security headers on every response.
// No Content-Security-Policy: the Tari connector and Fontshare load
// from external origins, and a wrong CSP would break wallet connect.
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(self)",
  // Deep scan 2026-11-29: HSTS. Render terminates TLS and is the
  // permanent host, so pin HTTPS for a year.
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    // Deep scan 2026-11-29: API responses must never be cached.
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

// Resolve a request path inside dist/, or null when it escapes dist/
// (path traversal) or the file does not exist.
function resolveStatic(urlPath: string): string | null {
  const decoded = decodeURIComponent(urlPath);
  const joined = path.resolve(DIST, `.${decoded}`);
  if (joined !== DIST && !joined.startsWith(`${DIST}${path.sep}`)) {
    return null;
  }
  if (!existsSync(joined)) return null;
  if (statSync(joined).isDirectory()) return null;
  return joined;
}

function serveFile(res: ServerResponse, file: string) {
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Cache-Control":
      ext === ".html"
        ? "no-cache"
        : "public, max-age=31536000, immutable",
    ...SECURITY_HEADERS,
  });
  createReadStream(file).pipe(res);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error("Body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = url.pathname;

    // Health check for Render: no database access, always fast.
    if (req.method === "GET" && pathname === "/healthz") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === "/api/actions") {
      if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "Method not allowed" });
        return;
      }
      let body: unknown = {};
      try {
        const text = await readBody(req);
        body = text ? JSON.parse(text) : {};
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          error: e instanceof Error ? e.message : "Bad body",
        });
        return;
      }
      const result = await dispatchAction(body);
      sendJson(res, result.status, result.payload);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "Method not allowed" });
      return;
    }

    // Static client: exact file first, SPA fallback to index.html.
    const file = resolveStatic(pathname);
    if (file) {
      serveFile(res, file);
      return;
    }
    const index = path.join(DIST, "index.html");
    if (existsSync(index)) {
      serveFile(res, index);
      return;
    }
    sendJson(res, 503, { ok: false, error: "Client not built yet" });
  } catch (e) {
    // Never crash the process on one bad request; Render restarts a
    // crashed service, which on the free tier means a ~1 minute wake.
    console.error("render-server error:", e);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Internal error" });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Doorlist Render server listening on ${HOST}:${PORT}`);
});
