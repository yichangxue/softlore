"use strict";

/**
 * The whole reason this desktop shell exists.
 *
 * Browsers refuse two things a page cannot work around:
 *   1. Setting `User-Agent` (forbidden request header).
 *   2. Reading a cross-origin response without CORS response headers.
 * `https://opencode.ai/zen/go/v1/chat/completions` answers with *no* CORS headers
 * and its OPTIONS preflight is a bare `404`, so a plain web page can never talk to it.
 *
 * Electron owns the Chromium network stack, so `session.defaultSession.webRequest`
 * lets us rewrite the outgoing request headers and the incoming response headers.
 */

const { session } = require("electron");
const crypto = require("node:crypto");

const OPENCODE_ORIGIN = "opencode.ai";
const OPENCODE_URLS = ["https://opencode.ai/*", "https://*.opencode.ai/*"];

/** UA must start with `opencode/` — the gateway keys its routing on that prefix. */
const OPENCODE_UA = `opencode/1.0.0 softlore-desktop/${require("../package.json").version}`;

/**
 * Per-desktop-session id. Generated once per app process (NOT per request) so the
 * gateway's shard / cache affinity stays valid for the whole session.
 */
let sessionId = null;
function getSessionId() {
  if (!sessionId) {
    // ses_<12 hex><14 alphanumeric>
    const hex = crypto.randomBytes(6).toString("hex");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const raw = crypto.randomBytes(14);
    let tail = "";
    for (let i = 0; i < 14; i += 1) tail += alphabet[raw[i] % alphabet.length];
    sessionId = `ses_${hex}${tail}`;
  }
  return sessionId;
}

function isOpencodeUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname === OPENCODE_ORIGIN || u.hostname.endsWith(`.${OPENCODE_ORIGIN}`);
  } catch {
    return false;
  }
}

/** Case-insensitive header write that never leaves a duplicate behind. */
function setHeader(headers, name, value) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
  headers[name] = value;
}

function getHeader(headers, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const v = headers[key];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

/** Mutates the outgoing header bag fetched by `onBeforeSendHeaders`. */
function applyOpencodeRequestHeaders(details) {
  const headers = { ...details.requestHeaders };
  setHeader(headers, "User-Agent", OPENCODE_UA);
  setHeader(headers, "x-opencode-session", getSessionId());
  return headers;
}

/**
 * Response headers for anything coming back from the gateway.
 * `origin` is the renderer's Origin, captured on the way out (see originById below).
 */
function buildCorsResponseHeaders(origin, isPreflight, requestedHeaders) {
  const out = {};
  const allowOrigin = origin || "*";
  out["Access-Control-Allow-Origin"] = [allowOrigin];
  // Echoing a concrete origin allows credentialed requests; `*` + credentials is invalid,
  // so only advertise credentials support when the origin is concrete.
  if (origin && origin !== "*") {
    out["Access-Control-Allow-Credentials"] = ["true"];
    out["Vary"] = ["Origin"];
  }
  out["Access-Control-Allow-Methods"] = ["GET,POST,PUT,PATCH,DELETE,OPTIONS"];
  // A preflight naming the exact headers is strictly more permissive in every
  // credentials mode, so mirror it when Chromium tells us what it wants.
  out["Access-Control-Allow-Headers"] = [
    isPreflight && requestedHeaders ? requestedHeaders : "*",
  ];
  out["Access-Control-Expose-Headers"] = ["*"];
  out["Access-Control-Max-Age"] = ["600"];
  return out;
}

function mergeResponseHeaders(target, extra) {
  for (const [name, values] of Object.entries(extra)) {
    const lower = name.toLowerCase();
    for (const key of Object.keys(target)) {
      if (key.toLowerCase() === lower) delete target[key];
    }
    target[name] = values;
  }
  return target;
}

/**
 * @param {Electron.Session} ses
 * @param {{ selfTestEchoUrl?: string, onLog?: (entry: object) => void }} options
 */
function installWebRequestHooks(ses, options = {}) {
  const { selfTestEchoUrl, onLog } = options;
  const urls = selfTestEchoUrl ? [...OPENCODE_URLS, selfTestEchoUrl] : [...OPENCODE_URLS];

  /** id -> { origin, requestedHeaders } captured on the way out (onHeadersReceived
   *  gets no request headers, so the preflight's Access-Control-Request-* must be cached). */
  const requestMetaById = new Map();
  /**
   * Rolling window of the last N header injections, for `--self-test` evidence.
   * Capped: a chatty session must not grow this forever.
   */
  const TRACE_LIMIT = 200;
  /** @type {{url: string, method: string, userAgent: string, session: string, origin: string}[]} */
  const trace = [];

  const matchesHook = (url) => isOpencodeUrl(url) || (selfTestEchoUrl && url.startsWith(selfTestEchoUrl));

  // 1) Outgoing request: force UA + stable session id.
  ses.webRequest.onBeforeSendHeaders({ urls }, (details, callback) => {
    if (!matchesHook(details.url)) return callback({ requestHeaders: details.requestHeaders });

    const headers = applyOpencodeRequestHeaders(details);
    const origin = getHeader(details.requestHeaders, "Origin");
    if (origin) {
      requestMetaById.set(details.id, {
        origin,
        requestedHeaders: getHeader(details.requestHeaders, "Access-Control-Request-Headers"),
      });
    }
    trace.push({
      id: details.id,
      url: details.url,
      method: details.method,
      userAgent: getHeader(headers, "User-Agent"),
      session: getHeader(headers, "x-opencode-session"),
      origin: origin || null,
    });
    if (trace.length > TRACE_LIMIT) trace.shift();
    if (onLog) {
      onLog({ stage: "onBeforeSendHeaders", url: details.url, method: details.method, userAgent: getHeader(headers, "User-Agent"), session: getHeader(headers, "x-opencode-session") });
    }
    callback({ requestHeaders: headers });
  });

  // 2) Incoming response: synthesize the CORS headers the gateway refuses to send,
  //    and turn the gateway's bare `404` preflight into a valid `204`.
  ses.webRequest.onHeadersReceived({ urls }, (details, callback) => {
    if (!matchesHook(details.url)) return callback({ responseHeaders: details.responseHeaders });

    const isPreflight = details.method === "OPTIONS";
    const meta = requestMetaById.get(details.id);
    if (meta) requestMetaById.delete(details.id);
    const origin = meta?.origin || null;

    const responseHeaders = mergeResponseHeaders(
      { ...(details.responseHeaders || {}) },
      buildCorsResponseHeaders(origin, isPreflight, meta?.requestedHeaders),
    );

    if (isPreflight) {
      // opencode.ai answers OPTIONS with 404 + no CORS headers. A preflight must be 2xx.
      responseHeaders["Content-Length"] = ["0"];
      responseHeaders["Content-Type"] = ["text/plain"];
      if (onLog) onLog({ stage: "onHeadersReceived[preflight]", url: details.url, fromStatus: details.statusLine, toStatus: "HTTP/1.1 204 No Content", origin });
      return callback({ responseHeaders, statusLine: "HTTP/1.1 204 No Content" });
    }

    if (onLog) onLog({ stage: "onHeadersReceived", url: details.url, status: details.statusCode, origin });
    callback({ responseHeaders });
  });

  // 3) Safety net: if Chromium never surfaces the preflight to onHeadersReceived on this
  //    build, we cannot synthesize a body from here — but we do log it loudly so the
  //    situation is diagnosable instead of silent.
  ses.webRequest.onBeforeRequest({ urls }, (details, callback) => {
    if (isOpencodeUrl(details.url) && details.method === "OPTIONS" && onLog) {
      onLog({ stage: "onBeforeRequest[preflight-seen]", url: details.url, resourceType: details.resourceType });
    }
    callback({});
  });

  ses.webRequest.onErrorOccurred({ urls }, (details) => {
    if (onLog) onLog({ stage: "onErrorOccurred", url: details.url, error: details.error });
  });

  return {
    getTrace: () => trace.slice(),
    getSessionId,
  };
}

module.exports = {
  OPENCODE_UA,
  OPENCODE_URLS,
  installWebRequestHooks,
  getSessionId,
  isOpencodeUrl,
  buildCorsResponseHeaders,
  applyOpencodeRequestHeaders,
};
