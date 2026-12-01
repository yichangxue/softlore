"use strict";

/**
 * `app://softlore/...` -> files under the Next.js static export (`out/`).
 *
 * Why a custom protocol instead of `file://` or a localhost static server:
 *   - `file://` is unusable: the export uses absolute asset URLs (`/_next/...`), which
 *     resolve to the drive root under `file://` and 404.
 *   - A 127.0.0.1 server would need a port. A random port would change the page
 *     *origin* on every launch, and localStorage / IndexedDB (where the web app keeps
 *     its settings and API keys) are keyed by origin — settings would "disappear".
 *     Pinning a fixed port instead just moves the problem to port collisions.
 *   - `app://softlore` gives a stable, unique origin with no listening socket.
 */

const { protocol } = require("electron");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const SCHEME = "app";
const HOST = "softlore";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".icns": "image/icns",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".xml": "application/xml; charset=utf-8",
};

/** Must run before `app.whenReady()`. */
function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,       // real origin, enables localStorage / IndexedDB / history
        secure: true,         // treated as a trustworthy origin (no mixed-content blocks)
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        allowServiceWorkers: true,
        codeCache: true,
      },
    },
  ]);
}

const APP_ORIGIN = `${SCHEME}://${HOST}`;
const APP_INDEX_URL = `${APP_ORIGIN}/`;

function notFound(message) {
  return new Response(message, {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function isInside(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function statOrNull(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

/**
 * Resolve a request path to a file on disk.
 * Mirrors Next static-export routing: `/x` -> `x.html`, `/x/` -> `x/index.html`.
 */
async function resolveFile(webRoot, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.includes("\0")) return { kind: "forbidden" };

  const navLike = !path.extname(rel);
  const candidates = [];
  const trimmed = rel.replace(/^\/+/, "");
  const base = trimmed === "" ? webRoot : path.join(webRoot, trimmed);

  if (!isInside(webRoot, base) && base !== webRoot) return { kind: "forbidden" };

  candidates.push(base);
  if (!path.extname(base)) {
    candidates.push(`${base}.html`);
    candidates.push(path.join(base, "index.html"));
  }

  for (const candidate of candidates) {
    const st = await statOrNull(candidate);
    if (!st) continue;
    if (st.isDirectory()) {
      const indexFile = path.join(candidate, "index.html");
      if (await statOrNull(indexFile)) return { kind: "file", file: indexFile, navLike: true };
      continue;
    }
    return { kind: "file", file: candidate, navLike };
  }

  // Client-side fallback for navigations only, so broken asset URLs stay visible as 404s.
  if (navLike) {
    const indexFile = path.join(webRoot, "index.html");
    if (await statOrNull(indexFile)) return { kind: "file", file: indexFile, navLike: true, fallback: true };
  }
  return { kind: "missing" };
}

function registerProtocolHandler(webRoot) {
  protocol.handle(SCHEME, async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return notFound("Bad request URL");
    }
    if (url.hostname !== HOST) return notFound(`Unknown host: ${url.hostname}`);

    const resolved = await resolveFile(webRoot, url.pathname);
    if (resolved.kind === "forbidden") return notFound("Forbidden");
    if (resolved.kind === "missing") return notFound(`Not found: ${url.pathname}`);

    const ext = path.extname(resolved.file).toLowerCase();

    // Read + answer explicitly rather than delegating to `net.fetch(file://)`: we control
    // the Content-Type, and no MIME guessing can turn a `.js` into `text/plain`
    // (which Chromium refuses to execute under strict MIME checking).
    const body = await fsp.readFile(resolved.file);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Content-Length": String(body.byteLength),
        // Hashed assets are immutable; html must stay fresh so a rebuild is picked up.
        "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
      },
    });
  });
}

/** Is `target` a URL of this app (so it stays inside the window)? */
function isInternalUrl(target, devUrl) {
  if (!target) return false;
  try {
    const u = new URL(target);
    if (u.protocol === `${SCHEME}:` && u.hostname === HOST) return true;
    if (devUrl) {
      const dev = new URL(devUrl);
      if (u.origin === dev.origin) return true;
    }
    return false;
  } catch {
    return false;
  }
}

module.exports = {
  SCHEME,
  HOST,
  APP_ORIGIN,
  APP_INDEX_URL,
  MIME,
  registerScheme,
  registerProtocolHandler,
  isInternalUrl,
  resolveFile,
};
