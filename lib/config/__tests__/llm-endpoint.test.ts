import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROXY_PATH, SESSION_HEADER, needsProxy, resolveEndpoint } from "../llm-endpoint";

/**
 * 这层换算很容易写错，而且错了表现为"聊天发不出去"，很难从界面看出来：
 * 直连时 baseURL 就是用户填的地址；走代理时 baseURL 要换成 `${server}/api/proxy`，
 * 并额外带会话头——**不能**占用 Authorization，那个位置要留给上游 API Key。
 *
 * 没有用 jsdom 环境，而是在这里塞一个最小 localStorage 桩：被测代码只用 getItem，
 * 为一个纯函数拉整套 DOM 环境不划算。
 */
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
});

describe("resolveEndpoint", () => {
  beforeEach(() => {
    store.clear();
  });

  it("直连时原样返回用户填的地址", () => {
    const result = resolveEndpoint(" https://api.deepseek.com/v1 ", false);
    expect(result.baseURL).toBe("https://api.deepseek.com/v1");
    expect(result.defaultHeaders).toEqual({});
    expect(result.viaProxy).toBe(false);
  });

  it("直连且没填地址时返回 undefined（让 SDK 用默认值）", () => {
    expect(resolveEndpoint("", false).baseURL).toBeUndefined();
    expect(resolveEndpoint(undefined, false).baseURL).toBeUndefined();
  });

  it("走代理时指向服务器的 /api/proxy，并带会话头", () => {
    store.set("serverBaseUrl", "https://my-server.example/");
    store.set("serverToken", "tok_abc");

    const result = resolveEndpoint("https://opencode.ai/zen/go/v1", true);
    expect(result.baseURL).toBe(`https://my-server.example${PROXY_PATH}`);
    expect(result.defaultHeaders[SESSION_HEADER]).toBe("Bearer tok_abc");
    expect(result.viaProxy).toBe(true);
    // 关键：不能带 Authorization，那个位置是上游 API Key 的
    expect(result.defaultHeaders.Authorization).toBeUndefined();
  });

  it("走代理但没配服务器时抛明确错误", () => {
    expect(() => resolveEndpoint("https://opencode.ai/zen/go/v1", true)).toThrow(/服务器地址/);
  });

  it("走代理但没登录时抛明确错误", () => {
    store.set("serverBaseUrl", "https://my-server.example");
    expect(() => resolveEndpoint("https://opencode.ai/zen/go/v1", true)).toThrow(/登录/);
  });
});

describe("needsProxy", () => {
  it("识别 OpenCode 域名", () => {
    expect(needsProxy("https://opencode.ai/zen/go/v1")).toBe(true);
    expect(needsProxy("https://OpenCode.ai/zen/go/v1")).toBe(true);
  });

  it("普通服务商不需要代理", () => {
    expect(needsProxy("https://api.deepseek.com/v1")).toBe(false);
    expect(needsProxy("")).toBe(false);
    expect(needsProxy(undefined)).toBe(false);
  });
});
