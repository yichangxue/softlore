#!/usr/bin/env node
/**
 * Softlore 可选后端（M3）。
 *
 * 目标：给"数据存服务器"这条路提供账号与同步。没有它，前端就是纯本地应用（现状，照常能用）。
 *
 * 零依赖：只用 Node 内置模块 —— 小云服务器上 `node server/index.mjs` 就能跑，
 * Docker 镜像里不需要装编译工具链，也不需要数据库服务。
 *
 * 环境变量：
 *   PORT            默认 8787
 *   DATA_DIR        数据目录，默认 ./data
 *   ALLOWED_ORIGINS 逗号分隔的允许来源，默认 "*"（自用足够；放到公网建议收紧）
 */
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileStore } from "./store.mjs";
import { RateLimiter } from "./rate-limit.mjs";
import {
  createSessionToken,
  hashPassword,
  hashToken,
  isValidPassword,
  isValidUsername,
  sessionExpiry,
  verifyPassword,
} from "./auth.mjs";
import { handleProxy, upstreamBase } from "./proxy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const DATA_DIR = process.env.DATA_DIR || path.join(HERE, "data");
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "*")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const MAX_JSON_BYTES = 32 * 1024 * 1024; // 一个角色的对话树再大也到不了 32 MB
const MAX_BLOB_BYTES = 16 * 1024 * 1024; // 角色卡头像

const store = new FileStore(DATA_DIR);
const limiter = new RateLimiter();

function corsHeaders(request) {
  const origin = request.headers.origin;
  const allowAll = ALLOWED_ORIGINS.includes("*");
  const allowed = allowAll || (origin && ALLOWED_ORIGINS.includes(origin));
  return {
    "Access-Control-Allow-Origin": allowAll ? "*" : allowed ? origin : "null",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type, x-softlore-session, x-upstream-key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function sendJson(response, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  response.end(body);
}

function sendEmpty(response, status, extraHeaders = {}) {
  response.writeHead(status, extraHeaders);
  response.end();
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const error = new Error("payload too large");
        error.statusCode = 413;
        reject(error);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function readJsonBody(request) {
  const raw = await readBody(request, MAX_JSON_BYTES);
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    const error = new Error("invalid JSON body");
    error.statusCode = 400;
    throw error;
  }
}

/** 从任意请求头取 Bearer 令牌并校验会话，返回用户名。 */
function authenticateFrom(request, headerName) {
  const header = request.headers[headerName.toLowerCase()] || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const session = store.findSession(hashToken(match[1]));
  return session ? session.username : null;
}

/** 从 Authorization: Bearer 取出并校验会话，返回用户名。 */
function authenticate(request) {
  const header = request.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const session = store.findSession(hashToken(match[1]));
  return session ? session.username : null;
}

function startSession(username) {
  const token = createSessionToken();
  store.saveSession(hashToken(token), username, sessionExpiry());
  return token;
}

/**
 * 取客户端 IP。
 *
 * 放在反向代理（Nginx / Caddy / Cloudflare）后面时，`socket.remoteAddress` 永远是代理自己的
 * 地址，于是**全站用户共用一个限流桶**：一个人猜错 10 次，所有人都被锁 5 分钟。
 *
 * 所以给一个显式开关 `TRUST_PROXY=1`：只有部署者明确知道自己前面有可信代理时才认
 * `X-Forwarded-For`。默认不认——不然任何人都能伪造这个头绕过限流。
 */
function clientIpOf(request) {
  if (process.env.TRUST_PROXY === "1") {
    const forwarded = request.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.length > 0) {
      // 取最左边那一跳（真实客户端）；后面的才是各级代理
      const first = forwarded.split(",")[0].trim();
      if (first) return first;
    }
    const realIp = request.headers["x-real-ip"];
    if (typeof realIp === "string" && realIp.trim()) return realIp.trim();
  }
  return request.socket.remoteAddress || "unknown";
}

async function handle(request, response) {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  const clientIp = clientIpOf(request);
  const { pathname } = url;

  if (request.method === "OPTIONS") {
    sendEmpty(response, 204, corsHeaders(request));
    return;
  }

  if (pathname === "/healthz") {
    sendJson(response, 200, { ok: true, dataDir: DATA_DIR, proxyUpstream: upstreamBase() });
    return;
  }

  // ---------- 模型请求代理 ----------
  //
  // 浏览器直连 OpenCode Go 是不可能的：它要求 x-opencode-session 与 opencode/* 的
  // User-Agent（浏览器禁止设置 UA），而且不带任何 CORS 头。这个端点替前端补齐，
  // 详见 server/proxy.mjs 顶部的说明。**只有登录用户能用**，上游地址服务端固定。
  if (pathname.startsWith("/api/proxy/")) {
    // 会话令牌走**专用头** `x-softlore-session`。
    //
    // 这里**故意不回退到 Authorization**：那个头会被原样转发给上游，如果允许用会话令牌
    // 认证，用户的会话令牌就会跟着请求一起交给 opencode.ai —— 凭证泄漏。
    // Authorization 只有一个用途：携带用户自己的上游 API Key。
    const username = authenticateFrom(request, "x-softlore-session");
    if (!username) {
      sendJson(
        response,
        401,
        { error: "请先用账号登录（代理需要会话），或改用本地模式直连其他服务商" },
        corsHeaders(request),
      );
      return;
    }
    const subPath = pathname.slice("/api/proxy".length);
    await handleProxy(request, response, subPath, username, readBody, MAX_JSON_BYTES);
    return;
  }

  // ---------- 账号 ----------
  if (pathname === "/api/register" && request.method === "POST") {
    const registerCheck = limiter.registerAllowed(clientIp);
    if (!registerCheck.allowed) {
      sendJson(response, 429, { error: "注册太频繁，请稍后再试" }, {
        "Retry-After": String(Math.ceil(registerCheck.retryAfterMs / 1000)),
      });
      return;
    }

    const { username, password } = await readJsonBody(request);
    if (!isValidUsername(username)) {
      sendJson(response, 400, { error: "用户名需为 2-32 位字母、数字、下划线、点或短横线" });
      return;
    }
    if (!isValidPassword(password)) {
      sendJson(response, 400, { error: "口令至少 6 位" });
      return;
    }
    if (store.findUser(username)) {
      sendJson(response, 409, { error: "用户名已存在" });
      return;
    }
    store.createUser(username, hashPassword(password));
    limiter.recordRegistration(clientIp);
    sendJson(response, 201, { username, token: startSession(username) });
    return;
  }

  if (pathname === "/api/login" && request.method === "POST") {
    // 先看限速，再碰口令：被限流的请求不该继续消耗 scrypt 计算
    const loginCheck = limiter.loginAllowed(clientIp);
    if (!loginCheck.allowed) {
      sendJson(response, 429, { error: "尝试过于频繁，请稍后再试" }, {
        "Retry-After": String(Math.ceil(loginCheck.retryAfterMs / 1000)),
      });
      return;
    }

    const { username, password } = await readJsonBody(request);
    const user = isValidUsername(username) ? store.findUser(username) : null;
    // 用户不存在与口令错误返回同一个响应，避免探测用户名
    if (!user || !verifyPassword(String(password ?? ""), user)) {
      limiter.recordLoginFailure(clientIp);
      sendJson(response, 401, { error: "用户名或口令不正确" });
      return;
    }
    // 登录成功要把失败计数清掉。
    // 不清的话，一个用户之前手滑错几次，后面即使登对了也还背着旧计数，
    // 稍微再错一次就被锁——看起来像"忽然不让我登了"。
    limiter.recordLoginSuccess(clientIp);
    sendJson(response, 200, { username, token: startSession(username) });
    return;
  }

  if (pathname === "/api/logout" && request.method === "POST") {
    const header = request.headers.authorization || "";
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (match) store.deleteSession(hashToken(match[1]));
    sendEmpty(response, 204, corsHeaders(request));
    return;
  }

  // 以下全部需要登录
  const username = authenticate(request);
  if (!username) {
    sendJson(response, 401, { error: "未登录或会话已过期" });
    return;
  }

  if (pathname === "/api/me" && request.method === "GET") {
    sendJson(response, 200, { username });
    return;
  }

  // ---------- 集合 ----------
  const collectionMatch = /^\/api\/collections\/([A-Za-z0-9_]+)$/.exec(pathname);
  if (collectionMatch) {
    const name = collectionMatch[1];
    if (request.method === "GET") {
      sendJson(response, 200, { rows: store.readCollection(username, name) });
      return;
    }
    if (request.method === "PUT") {
      const { rows } = await readJsonBody(request);
      store.writeCollection(username, name, rows);
      sendEmpty(response, 204, corsHeaders(request));
      return;
    }
    sendJson(response, 405, { error: "method not allowed" });
    return;
  }

  // ---------- Blob ----------
  if (pathname === "/api/blobs" && request.method === "GET") {
    sendJson(response, 200, { keys: store.listBlobs(username) });
    return;
  }

  const blobMatch = /^\/api\/blobs\/([A-Za-z0-9._-]{1,120})$/.exec(pathname);
  if (blobMatch) {
    const key = blobMatch[1];
    if (request.method === "GET") {
      const buffer = store.readBlob(username, key);
      if (!buffer) {
        sendJson(response, 404, { error: "not found" });
        return;
      }
      response.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": buffer.length,
        ...corsHeaders(request),
      });
      response.end(buffer);
      return;
    }
    if (request.method === "PUT") {
      const buffer = await readBody(request, MAX_BLOB_BYTES);
      store.writeBlob(username, key, buffer);
      sendEmpty(response, 204, corsHeaders(request));
      return;
    }
    if (request.method === "DELETE") {
      store.deleteBlob(username, key);
      sendEmpty(response, 204, corsHeaders(request));
      return;
    }
    sendJson(response, 405, { error: "method not allowed" });
    return;
  }

  sendJson(response, 404, { error: "not found" });
}

const server = http.createServer((request, response) => {
  const cors = corsHeaders(request);
  for (const [key, value] of Object.entries(cors)) response.setHeader(key, value);

  handle(request, response).catch((error) => {
    const status = error?.statusCode || 500;
    if (status >= 500) console.error("[server]", error);
    if (response.headersSent) {
      response.destroy();
      return;
    }
    sendJson(response, status, { error: error?.message || "internal error" });
  });
});

server.listen(PORT, () => {
  console.log(`Softlore server listening on http://localhost:${PORT}`);
  console.log(`  data dir: ${DATA_DIR}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
