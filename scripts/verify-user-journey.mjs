#!/usr/bin/env node
/**
 * 用户旅程冒烟测试：游客登录 + 导入角色卡。
 *
 * 这两个流程是"这个应用还能不能用"的核心，而账号后端已经停运、上游角色卡仓库也已删除，
 * 所以必须能在没有任何外部服务的条件下走通。
 *
 * 用法：
 *   pnpm build
 *   npx serve out -l 3129
 *   npm install --no-save playwright-core
 *   $env:NODE_PATH="node_modules"; BASE=http://localhost:3129 node scripts/verify-user-journey.mjs
 *
 * 脚本会自己合成一张 SillyTavern v2 角色卡（PNG + tEXt "chara" 块），不依赖任何外部素材。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createProbeCard } from "./lib/probe-card.mjs";
import { waitForServer } from "./lib/wait-for-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE || "http://localhost:3129";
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

// ---- 合成角色卡（公共模块 scripts/lib/probe-card.mjs）----
const PROBE_NAME = "E2E探针角色";
const cardPath = createProbeCard({
  name: PROBE_NAME,
  description: "user-journey 的自动化探针角色。",
  creator: "verify-user-journey.mjs",
});

// ---- 断言工具 ------------------------------------------------------------
const failures = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ executablePath, headless: true });
const page = await (await browser.newContext()).newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

try {
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(2500);

  // ---- A. 游客登录（账号后端已停运，这条必须能走通）----
  // 侧栏「登录」按钮的 accessible name 计算不出来，只能用文本定位。
  await page.locator("button", { hasText: "登录" }).first().click();
  await page.waitForTimeout(1200);
  record("guest login modal opens", (await page.getByText("游客登录").count()) > 0);

  await page.locator('input[type="text"]').first().fill("夜班测试员");
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle", timeout: 30000 }).catch(() => {}),
    page.locator("button", { hasText: "进入" }).first().click(),
  ]);
  await page.waitForTimeout(2500);

  const stored = await page.evaluate(() => ({
    username: localStorage.getItem("username"),
    loginMode: localStorage.getItem("loginMode"),
    isLoggedIn: localStorage.getItem("isLoggedIn"),
  }));
  record("guest session persisted", stored.username === "夜班测试员"
    && stored.loginMode === "guest" && stored.isLoggedIn === "true", JSON.stringify(stored));
  record("username visible after reload", (await page.getByText("夜班测试员").count()) > 0);

  // ---- B. 导入角色卡 ----
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1500);

  await page.getByText("导入角色", { exact: true }).first().click();
  await page.waitForTimeout(1200);
  const fileInput = page.locator('[data-testid="import-character-input"]');
  record("import modal exposes a file input", (await fileInput.count()) > 0);

  await fileInput.setInputFiles(cardPath);
  await page.waitForTimeout(2000);
  const importBtn = page.locator("button", { hasText: /^导入$/ }).last();
  record("import button available after selecting a file", (await importBtn.count()) > 0);
  if ((await importBtn.count()) > 0) await importBtn.click();
  await page.waitForTimeout(5000);

  const bodyText = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
  record("imported card appears in the list", bodyText.includes(PROBE_NAME), bodyText.slice(0, 140));

  const rows = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("CharacterAppDB", 10);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("characters_record", "readonly");
      const req = tx.objectStore("characters_record").get("data");
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  });
  // 记录结构是 { id, data: { spec, data: { name } }, imagePath }
  const names = rows.map((r) => r?.data?.data?.name || r?.data?.name || r?.name);
  record("character record stored in IndexedDB", names.some((n) => (n || "").includes(PROBE_NAME)),
    JSON.stringify(names).slice(0, 160));

  record("no uncaught page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
} finally {
  await browser.close();
  fs.rmSync(cardPath, { force: true });
}

console.log(failures.length === 0 ? "\nUSER JOURNEY OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
