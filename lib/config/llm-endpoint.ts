/**
 * 解析「实际要请求的 baseURL + 额外请求头」。
 *
 * 为什么需要单独一层：
 * OpenCode Go 这类网关要求浏览器**做不到**的东西（自定义 `User-Agent`、无 CORS），
 * 只能经自建服务器转发。而转发端点需要：
 *   - baseURL 指向 `${serverBaseUrl}/api/proxy`
 *   - 带上会话令牌（放在**专用头** `x-softlore-session`，不能占 Authorization，
 *     那个位置要留给上游的 API Key）
 *
 * 所以"用户填的地址"和"最终请求的地址"可能不同，这个函数负责这层换算。
 */

export const PROXY_PATH = "/api/proxy";
export const SESSION_HEADER = "x-softlore-session";

export interface ResolvedEndpoint {
  baseURL: string | undefined;
  defaultHeaders: Record<string, string>;
  /** 是否走了代理，便于调用方打日志 */
  viaProxy: boolean;
}

/**
 * @param baseUrl   用户在设置里填的地址（OpenAI 兼容）
 * @param useProxy  是否走自建服务器转发（`llmUseProxy`）
 */
export function resolveEndpoint(baseUrl: string | undefined, useProxy: boolean): ResolvedEndpoint {
  const trimmed = (baseUrl || "").trim();
  if (!useProxy) {
    return { baseURL: trimmed || undefined, defaultHeaders: {}, viaProxy: false };
  }

  // 代理模式：无论用户填什么上游地址，请求都打到自己服务器上；
  // 上游地址由服务器端 PROXY_UPSTREAM 决定（默认 OpenCode Go）。
  let server = "";
  let token = "";
  try {
    server = (localStorage.getItem("serverBaseUrl") || "").replace(/\/+$/, "");
    token = localStorage.getItem("serverToken") || "";
  } catch {
    // 隐私模式等场景读不到，交给调用方报错
  }

  if (!server) {
    throw new Error("已开启「通过自建服务器转发」，但没有配置服务器地址（设置 → 存储位置）");
  }
  if (!token) {
    throw new Error("已开启「通过自建服务器转发」，但还没有登录服务器（设置 → 存储位置）");
  }

  return {
    baseURL: `${server}${PROXY_PATH}`,
    defaultHeaders: { [SESSION_HEADER]: `Bearer ${token}` },
    viaProxy: true,
  };
}

/** UI 里判断要不要提示"这个地址需要代理"。 */
export function needsProxy(baseUrl: string | undefined): boolean {
  const url = (baseUrl || "").toLowerCase();
  return url.includes("opencode.ai");
}
