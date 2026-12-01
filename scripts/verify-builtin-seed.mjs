#!/usr/bin/env node
/**
 * 验证内置角色卡真的会在首次打开时出现。
 *
 * 为什么要浏览器测：`lib/builtin-characters.ts` 做的是"取清单 → 取 PNG → 走导入流程"
 * 这一串，任何一环（资源路径、manifest 结构、File 构造、存储写入）出问题，界面表现都是
 * "角色卡页空着"，光跑单元测试看不出来。
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { waitForServer } from "./lib/wait-for-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE || "http://localhost:3162";
const CANDIDATES = [
  process.env.BROWSER_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

const executablePath = CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error("找不到浏览器；设置 BROWSER_PATH。");
  process.exit(2);
}

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "builtin-characters", "manifest.json"), "utf8"));
const expectedNames = manifest.characters.map((c) => c.name);

const failures = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
// 全新档案：除了语言与引导标记，不写任何角色数据
await context.addInitScript(() => {
  try {
    localStorage.setItem("language", "zh");
    localStorage.setItem("username", "内置卡测试");
    localStorage.setItem("loginMode", "guest");
    localStorage.setItem("isLoggedIn", "true");
    localStorage.setItem("narratium_tour_completed", "true");
    localStorage.setItem("narratium_character_tour_completed", "true");
    localStorage.setItem("narratium_regulatory_warning_shown", "true");
  } catch {
    // sandbox iframe
  }
});

const page = await context.newPage();
const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(String(e)));

const text = async () => {
  const parts = [];
  for (const frame of page.frames()) {
    try {
      parts.push(await frame.evaluate(() => document.body?.innerText || ""));
    } catch {
      // frame 已销毁
    }
  }
  return parts.join(" ").replace(/\s+/g, " ");
};

try {
  await waitForServer(BASE);
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 90_000 });

  // 播种是异步的（5 张卡要逐个 fetch + 解析），给它时间
  let content = "";
  for (let i = 0; i < 15; i += 1) {
    await page.waitForTimeout(1500);
    content = await text();
    if (expectedNames.every((n) => content.includes(n))) break;
  }

  record("页面出现内置角色", expectedNames.every((n) => content.includes(n)), expectedNames.join("/"));

  const dbCount = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("CharacterAppDB", 10);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction("characters_record", "readonly");
      const q = tx.objectStore("characters_record").get("data");
      q.onsuccess = () => resolve((q.result || []).length);
      q.onerror = () => reject(q.error);
    });
  });
  record("角色已写入本地库", dbCount === expectedNames.length, `${dbCount} 条`);

  const seededFlag = await page.evaluate(() => localStorage.getItem("narratium_builtin_characters_seeded"));
  record("已打播种标记（不会重复导入）", Boolean(seededFlag));

  // 刷新一次，确认没有翻倍
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(4000);
  const after = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("CharacterAppDB", 10);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction("characters_record", "readonly");
      const q = tx.objectStore("characters_record").get("data");
      q.onsuccess = () => resolve((q.result || []).length);
      q.onerror = () => reject(q.error);
    });
  });
  record("刷新后没有重复导入", after === dbCount, `${after} 条`);

  record("没有未捕获错误", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));
} finally {
  await browser.close();
}

console.log(failures.length === 0 ? "\nBUILTIN SEED OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
