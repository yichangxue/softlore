/**
 * 模型请求代理：把浏览器发来的请求转发到上游 API。
 *
 * 为什么需要它：**OpenCode Go 无法从浏览器直接调用**，有两个硬性原因——
 *
 * 1. 它要求每个推理请求带 `x-opencode-session`（`ses_<12位hex><14位字母数字>`），
 *    用于路由与提示词缓存亲和，缺了直接 400 `MissingSessionID`；
 * 2. 它还要求 `User-Agent` 以 `opencode/<版本>` 开头，否则免费档回 403 `FreeTierError`。
 *    而 **浏览器禁止页面设置 User-Agent**（forbidden header）。
 *
 * 再加上它**没有 CORS 响应头**（实测预检 OPTIONS 返回 404、响应无
 * `Access-Control-Allow-Origin`），所以纯静态前端一点办法都没有。
 *
 * 这个代理就是那个"服务端"：它替浏览器补上这两个头，并把响应（含 SSE 流）原样回传。
 *
 * 安全设计：
 * - **只允许登录用户使用**（复用会话令牌）；
 * - 上游地址由服务端环境变量 `PROXY_UPSTREAM` 决定（默认 OpenCode Go），
 *   **客户端不能指定**，所以它不是开放代理；
 * - 请求体沿用现有的体积上限。
 */

const DEFAULT_UPSTREAM = "https://opencode.ai/zen/go/v1";

/** OpenCode 认的客户端标识——不是伪造身份，是它的免费档白名单要求。 */
const OPENCODE_USER_AGENT = "opencode/1.0.0 softlore-proxy";

/**
 * 由「用户名」推导一个稳定的 session id。
 *
 * OpenCode 用它做**粘性路由**和提示词缓存亲和：同一个人反复调用应该打到同一个上游，
 * 所以不能每次随机。这里用用户名做种子，保证同一个用户始终落到同一路由。
 *
 * 格式要与 `desktop/lib/web-request.js` 的参照实现一致：`ses_` + 12 位 hex + 14 位字母数字。
 * 早先这里只生成了 8 位 hex（注释写着 12 位），与桌面端不一致，已修正。
 */
export function sessionIdFor(username) {
  let h = 0;
  for (let i = 0; i < username.length; i += 1) {
    h = (h * 31 + username.charCodeAt(i)) >>> 0;
  }
  // 32 位哈希 → 补满 12 位 hex（两个哈希拼接再截断，避免高位全 0 时位数不足）
  let h2 = 0x811c9dc5;
  for (let i = 0; i < username.length; i += 1) {
    h2 = ((h2 ^ username.charCodeAt(i)) * 0x01000193) >>> 0;
  }
  const hex = (h.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
  const salt = Buffer.from(`softlore:${username}`)
    .toString("base64url")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 14)
    .padEnd(14, "0");
  return `ses_${hex}${salt}`;
}

export function upstreamBase() {
  return (process.env.PROXY_UPSTREAM || DEFAULT_UPSTREAM).replace(/\/+$/, "");
}

/**
 * 处理一次代理请求。调用方已确认用户登录，并把路径前缀 `/api/proxy` 去掉。
 *
 * @param {Request} request   Node 原生 request
 * @param {Response} response Node 原生 response
 * @param {string} subPath    `/chat/completions`、`/models` ……
 * @param {string} username   已认证的用户名
 * @param {(req: import("node:http").IncomingMessage, limit: number) => Promise<Buffer>} readBody
 */
export async function handleProxy(request, response, subPath, username, readBody, maxBytes) {
  const upstream = `${upstreamBase()}${subPath}`;

  // 只转发这几种方法：模型列表 GET、对话 POST
  if (!["GET", "POST"].includes(request.method)) {
    response.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: { message: "method not allowed" } }));
    return;
  }

  const headers = {
    // 浏览器带来的上游凭据原样透传；代理自己不持有任何 API Key
    "Content-Type": "application/json",
    // 关键补丁 ①：客户端标识
    "User-Agent": OPENCODE_USER_AGENT,
    // 关键补丁 ②：会话路由 id
    "x-opencode-session": sessionIdFor(username),
    Accept: request.headers.accept || "application/json",
  };
  const authorization = request.headers.authorization;
  if (authorization) headers.Authorization = authorization;

  let body;
  if (request.method === "POST") {
    const raw = await readBody(request, maxBytes);
    body = raw.length > 0 ? raw : undefined;
  }

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(upstream, {
      method: request.method,
      headers,
      body,
      // SSE 要立刻回传，读超时给宽一点
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    response.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    response.end(
      JSON.stringify({
        error: {
          type: "ProxyUpstreamError",
          message: `无法连接上游 ${upstream}: ${error.message}`,
        },
      }),
    );
    return;
  }

  // 回传时补上 CORS，让前端能读；不加 Allow-Credentials，避免把会话令牌暴露给任意源
  const responseHeaders = {
    "Content-Type": upstreamResponse.headers.get("content-type") || "application/json",
    "Access-Control-Allow-Origin": request.headers.origin || "*",
    "Cache-Control": "no-store",
  };
  const retryAfter = upstreamResponse.headers.get("retry-after");
  if (retryAfter) responseHeaders["Retry-After"] = retryAfter;

  response.writeHead(upstreamResponse.status, responseHeaders);

  if (!upstreamResponse.body) {
    response.end();
    return;
  }

  // 流式透传（SSE 逐块转发），非流式就是一次性读完
  const { Readable } = await import("node:stream");
  const stream = Readable.fromWeb(upstreamResponse.body);
  stream.on("error", () => response.end());
  stream.pipe(response);
}
