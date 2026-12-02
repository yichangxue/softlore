#!/usr/bin/env node
/**
 * 聊天链路冒烟：导入角色卡 → 打开角色页 → 发消息 → 收到模型回复。
 *
 * 这是"这应用到底还能不能用"的最后一环：在没有真实 API Key、没有任何外部服务的情况下，
 * 用一个本地假 OpenAI 端点跑通「发消息 → 回复 → 解析」整条链路。
 * 顺带验证 <thinking> / <next_prompts> 的解析（它们分别渲染成思考气泡和建议按钮）。
 *
 * 用法：
 *   pnpm build
 *   npx serve out -l 3131
 *   npm install --no-save playwright-core
 *   $env:NODE_PATH="node_modules"; BASE=http://localhost:3131 node scripts/verify-chat.mjs
 *
 * 排障备忘（都是实测踩过的）：
 *   - 配置存的是 `apiConfigs` 数组 + 单独几个 key（openaiBaseUrl/openaiModel/...），两套都要写；
 *   - `addInitScript` 会在**每个 frame**执行，消息气泡是沙箱 iframe，读 localStorage 会抛
 *     SecurityError，必须 try/catch，否则会误判成应用缺陷；
 *   - 首访引导会挡住点击，需要预置 narratium_tour_completed / narratium_character_tour_completed；
 *   - 助手正文渲染在气泡 iframe 里，`document.body.innerText` 读不到，要遍历 page.frames()。
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createProbeCard } from "./lib/probe-card.mjs";
import { waitForServer } from "./lib/wait-for-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE || "http://localhost:3131";
const FAKE_PORT = Number(process.env.FAKE_PORT || 3140);
const FAKE_URL = `http://localhost:${FAKE_PORT}/v1`;
const CANDIDATES = [
  process.env.BROWSER_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

const executablePath = CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error("找不到可用的 Chromium 浏览器；请设置 BROWSER_PATH。");
  process.exit(2);
}

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright-core"));
} catch {
  console.error("缺少 playwright-core：先运行 `npm install --no-save playwright-core`。");
  process.exit(2);
}

// ---- 假 OpenAI 端点 ------------------------------------------------------
const REPLY = `<thinking>这是自动化探针的思考内容。</thinking>
夜班测试完毕：模型回复链路正常。这是探针生成的正文。
<next_prompts>
- 继续测试
- 结束会话
</next_prompts>`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "*",
};
let chatCalls = 0;
const fake = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return;
  }
  if (req.url.startsWith("/v1/models")) {
    res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "fake-model", object: "model" }] }));
    return;
  }
  if (req.url.startsWith("/v1/chat/completions")) {
    req.on("data", () => {});
    req.on("end", () => {
      chatCalls += 1;
      res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: `chatcmpl-probe-${chatCalls}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: "fake-model",
        choices: [{ index: 0, message: { role: "assistant", content: REPLY }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 },
      }));
    });
    return;
  }
  res.writeHead(404, { ...CORS, "Content-Type": "application/json" });
  res.end("{}");
});
await new Promise((resolve) => fake.listen(FAKE_PORT, resolve));
console.log(`fake OpenAI endpoint on ${FAKE_URL}`);

// ---- 合成角色卡（公共模块 scripts/lib/probe-card.mjs）----
const PROBE_NAME = "E2E探针角色";
const cardPath = createProbeCard({
  name: PROBE_NAME,
  description: "chat 的自动化探针角色。",
  creator: "verify-chat.mjs",
});

// ---- 断言 ----------------------------------------------------------------
const failures = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext();

await context.addInitScript(({ fakeUrl }) => {
  try {
    const cfg = [{ id: "cfg1", name: "probe", type: "openai", baseUrl: fakeUrl, model: "fake-model", apiKey: "test-key" }];
    localStorage.setItem("apiConfigs", JSON.stringify(cfg));
    localStorage.setItem("activeConfigId", "cfg1");
    localStorage.setItem("language", "zh");
    localStorage.setItem("username", "夜班测试员");
    localStorage.setItem("loginMode", "guest");
    localStorage.setItem("isLoggedIn", "true");
    localStorage.setItem("userId", "guest_probe");
    localStorage.setItem("llmType", "openai");
    localStorage.setItem("openaiBaseUrl", fakeUrl);
    localStorage.setItem("openaiModel", "fake-model");
    localStorage.setItem("openaiApiKey", "test-key");
    localStorage.setItem("apiKey", "test-key");
    localStorage.setItem("modelName", "fake-model");
    localStorage.setItem("modelBaseUrl", fakeUrl);
    localStorage.setItem("responseLength", "200");
    // 首访引导会挡住点击
    localStorage.setItem("narratium_tour_completed", "true");
    localStorage.setItem("narratium_character_tour_completed", "true");
    localStorage.setItem("narratium_regulatory_warning_shown", "true");
    localStorage.setItem("characterCardsDataMigration", "completed");
  } catch {
    // 沙箱 iframe（消息气泡）里没有 localStorage —— 忽略
  }
}, { fakeUrl: FAKE_URL });

const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

const frameText = async () => {
  const parts = [];
  for (const frame of page.frames()) {
    try {
      const text = await frame.evaluate(() => document.body?.innerText || "");
      if (text) parts.push(text);
    } catch {
      // 已销毁或不可访问的 frame
    }
  }
  return parts.join(" ").replace(/\s+/g, " ");
};

try {
  // ---- 导入角色卡 ----
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.getByText("导入角色", { exact: true }).first().click();
  await page.waitForTimeout(1000);
  await page.locator('[data-testid="import-character-input"]').setInputFiles(cardPath);
  await page.waitForTimeout(1500);
  await page.locator("button", { hasText: /^导入$/ }).last().click();
  await page.waitForTimeout(3500);

  const charId = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("CharacterAppDB", 10);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const rows = await new Promise((resolve, reject) => {
      const tx = db.transaction("characters_record", "readonly");
      const req = tx.objectStore("characters_record").get("data");
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return rows.length ? rows[rows.length - 1].id : null;
  });
  record("character imported", Boolean(charId), String(charId));
  if (!charId) throw new Error("no character id");

  // ---- 打开角色页（init 只取角色卡首句，不调模型）----
  pageErrors.length = 0;
  await page.goto(`${BASE}/character?id=${charId}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(7000);

  const composer = page.locator('[data-tour="chat-input"]').first();
  record("chat composer present", (await composer.count()) > 0);
  record("no uncaught errors while opening the character page", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  const before = await frameText();
  record("character first message visible", before.includes("你好，我是探针角色"), before.slice(0, 120));

  // ---- 发消息 ----
  await composer.fill("你好，这是一条自动化测试消息。");
  await page.waitForTimeout(300);
  const sendBtn = page.locator("button", { hasText: /^发送$/ }).first();
  if ((await sendBtn.count()) > 0) {
    await sendBtn.click();
  } else {
    await composer.press("Enter");
  }

  let after = "";
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(2500);
    after = await frameText();
    if (after.includes("模型回复链路正常")) break;
  }

  record("model request was made", chatCalls >= 1, `calls=${chatCalls}`);
  record("reply rendered in the chat", after.includes("模型回复链路正常"), after.slice(0, 200));
  record("thinking block rendered", after.includes("自动化探针的思考内容"));
  record("next prompts rendered", after.includes("继续测试"));
  record("user message persisted", after.includes("这是一条自动化测试消息"));
  record("no uncaught errors during send", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
} finally {
  await browser.close();
  fake.close();
  fs.rmSync(cardPath, { force: true });
}

console.log(failures.length === 0 ? "\nCHAT JOURNEY OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
