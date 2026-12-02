#!/usr/bin/env node
/**
 * 手机端完整旅程：游客登录 → 导入角色卡 → 发消息收回复 → 导出聊天记录。
 *
 * 为什么单独一条：桌面视口下这些东西都有测试，但手机上真正的风险是**元素被挡住**
 * （比如聊天输入框压到底部导航下面、弹窗高过屏幕）。所以这里除了断言功能，还做
 * 命中测试（`elementFromPoint`）确认输入框和按钮真的能被点到。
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
const BASE = process.env.BASE || "http://localhost:3157";
const FAKE_PORT = Number(process.env.FAKE_PORT || 3141);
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

// ---- 假 OpenAI 端点 ----
const REPLY = `<thinking>手机端探针思考。</thinking>
手机端测试完毕：回复渲染正常。
<next_prompts>
- 继续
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
  if (req.url?.startsWith("/v1/models")) {
    res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "fake-model", object: "model" }] }));
    return;
  }
  if (req.url?.startsWith("/v1/chat/completions")) {
    req.on("data", () => {});
    req.on("end", () => {
      chatCalls += 1;
      res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: `chatcmpl-mobile-${chatCalls}`,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: "fake-model",
          choices: [{ index: 0, message: { role: "assistant", content: REPLY }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
      );
    });
    return;
  }
  res.writeHead(404, { ...CORS, "Content-Type": "application/json" });
  res.end("{}");
});
await new Promise((resolve) => fake.listen(FAKE_PORT, resolve));

const failures = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const cardPath = createProbeCard({ name: "E2E探针角色", creator: "verify-mobile-journey" });
const downloadPath = path.join(os.tmpdir(), `mobile-export-${Date.now()}.md`);

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
  acceptDownloads: true,
});
await context.addInitScript(({ fakeUrl }) => {
  try {
    localStorage.setItem("language", "zh");
    localStorage.setItem("narratium_tour_completed", "true");
    localStorage.setItem("narratium_character_tour_completed", "true");
    localStorage.setItem("narratium_regulatory_warning_shown", "true");
    const cfg = [{ id: "cfg1", name: "probe", type: "openai", baseUrl: fakeUrl, model: "fake-model", apiKey: "test-key" }];
    localStorage.setItem("apiConfigs", JSON.stringify(cfg));
    localStorage.setItem("activeConfigId", "cfg1");
    localStorage.setItem("llmType", "openai");
    localStorage.setItem("openaiBaseUrl", fakeUrl);
    localStorage.setItem("openaiModel", "fake-model");
    localStorage.setItem("openaiApiKey", "test-key");
    localStorage.setItem("apiKey", "test-key");
    localStorage.setItem("modelName", "fake-model");
    localStorage.setItem("modelBaseUrl", fakeUrl);
    localStorage.setItem("responseLength", "200");
  } catch {
    // 沙箱 iframe
  }
}, { fakeUrl: FAKE_URL });

const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

/**
 * 页面上常有多个同名控件（侧栏那个在手机上被收起/隐藏）。
 * 挨个找第一个**可见**的点下去，避免点中隐藏元素。
 */
const clickVisible = async (selector) => {
  const locator = page.locator(selector);
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = locator.nth(i);
    if (await candidate.isVisible().catch(() => false)) {
      await candidate.click();
      return true;
    }
  }
  return false;
};

const frameText = async () => {
  const parts = [];
  for (const frame of page.frames()) {
    try {
      parts.push(await frame.evaluate(() => document.body?.innerText || ""));
    } catch {
      // 已销毁的 frame
    }
  }
  return parts.join(" ").replace(/\s+/g, " ");
};

/** 命中测试：元素中心点最上层是不是它自己（没被底栏/浮层挡住）。 */
const isClickable = (selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { ok: false, reason: "missing" };
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { ok: false, reason: "zero-size" };
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const top = document.elementFromPoint(x, y);
    const hit = el === top || el.contains(top);
    return { ok: hit, reason: hit ? "ok" : `${top?.tagName}.${String(top?.className || "").slice(0, 30)}` };
  }, selector);

try {
  await waitForServer(BASE);

  // ---- 1) 手机端游客登录 ----
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(2000);

  record("found a visible login control on mobile", await clickVisible('button:has-text("登录")'));
  await page.waitForTimeout(900);
  await page.locator('input[type="text"]').first().fill("手机测试员");
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle", timeout: 30000 }).catch(() => {}),
    clickVisible('button:has-text("进入")'),
  ]);
  await page.waitForTimeout(2500);
  const session = await page.evaluate(() => localStorage.getItem("isLoggedIn"));
  record("guest login works on mobile", session === "true", String(session));

  // ---- 2) 导入角色卡 ----
  record("found a visible import entry", await clickVisible('text=导入角色'));
  await page.waitForTimeout(900);
  await page.locator('[data-testid="import-character-input"]').setInputFiles(cardPath);
  await page.waitForTimeout(1200);
  const importBtn = page.locator("button", { hasText: /^导入$/ }).last();
  const importClickable = await importBtn.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return el === top || el.contains(top);
  });
  record("import button is not covered on mobile", importClickable);
  await importBtn.click();
  await page.waitForTimeout(4000);
  const listText = await frameText();
  record("card imported on mobile", listText.includes("E2E探针角色"), listText.slice(0, 100));

  const charId = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open("CharacterAppDB", 10);
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const rows = await new Promise((res, rej) => {
      const tx = db.transaction("characters_record", "readonly");
      const q = tx.objectStore("characters_record").get("data");
      q.onsuccess = () => res(q.result || []);
      q.onerror = () => rej(q.error);
    });
    return rows.length ? rows[rows.length - 1].id : null;
  });

  // ---- 3) 聊天 ----
  await page.goto(`${BASE}/character?id=${charId}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(6000);

  const composerCheck = await isClickable('[data-tour="chat-input"]');
  record("chat input is tappable (not under the bottom nav)", composerCheck.ok, composerCheck.reason);

  await page.locator('[data-tour="chat-input"]').first().fill("手机上发一条测试消息。");
  await page.waitForTimeout(300);
  const sendBtn = page.locator("button", { hasText: /^发送$/ }).first();
  if ((await sendBtn.count()) > 0) await sendBtn.click();
  else await page.locator('[data-tour="chat-input"]').first().press("Enter");

  let after = "";
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(2500);
    after = await frameText();
    if (after.includes("手机端测试完毕")) break;
  }
  record("model call happened on mobile", chatCalls >= 1, `calls=${chatCalls}`);
  record("reply rendered on mobile", after.includes("手机端测试完毕"), after.slice(0, 120));

  // ---- 4) 导出聊天记录 ----
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('button[aria-label="设置"]').first().click();
  await page.waitForTimeout(700);
  const exportItem = page.getByText("导出聊天记录（Markdown）", { exact: true }).first();
  record("export menu item visible on mobile", (await exportItem.count()) > 0);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    exportItem.click(),
  ]);
  await download.saveAs(downloadPath);
  const content = fs.readFileSync(downloadPath, "utf8");
  record("exported markdown contains the conversation", content.includes("E2E探针角色") && content.includes("手机上发一条测试消息"));
  record("no uncaught page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
} finally {
  await browser.close();
  fake.close();
  fs.rmSync(cardPath, { force: true });
  fs.rmSync(downloadPath, { force: true });
}

console.log(failures.length === 0 ? "\nMOBILE JOURNEY OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
