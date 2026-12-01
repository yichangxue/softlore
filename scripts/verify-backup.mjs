#!/usr/bin/env node
/**
 * 备份往返测试：导出 JSON → 删库 → 恢复 → 校验。
 *
 * 这是用户唯一的数据兜底路径，而且是"平时看不出问题、出事那天才发现坏了"的那类代码。
 * 导出坏了顶多没备份，**恢复坏了就是永久丢数据**。
 *
 * 用法：
 *   pnpm build
 *   npx serve out -l 3135
 *   npm install --prefix "$TEMP/verify" playwright-core
 *   NODE_PATH="$TEMP/verify/node_modules" BASE=http://localhost:3135 node scripts/verify-backup.mjs
 *
 * 断言：备份里有角色/对话/头像 → 删库生效 → 恢复后角色与对话都在 → 恢复后角色页能打开。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createProbeCard } from "./lib/probe-card.mjs";
import { waitForServer } from "./lib/wait-for-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE || "http://localhost:3135";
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

const PROBE_NAME = "E2E探针角色";
const cardPath = createProbeCard({
  name: PROBE_NAME,
  description: "备份往返测试用的探针角色。",
  creator: "verify-backup.mjs",
});

const failures = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const readLibrary = (page) => page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("CharacterAppDB", 10);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const dump = (store) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const q = tx.objectStore(store).get("data");
    q.onsuccess = () => resolve(q.result || []);
    q.onerror = () => reject(q.error);
  });
  const characters = await dump("characters_record");
  const dialogues = await dump("character_dialogues");
  return {
    characterCount: characters.length,
    names: characters.map((c) => c?.data?.data?.name || c?.data?.name),
    dialogueCount: dialogues.length,
  };
});

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ acceptDownloads: true });
// 内置角色卡首次访问会自动补齐（按 id 增量播种），把角色数从 1 变成 N，会让下面的断言失真。
// 所以这里把清单里所有 id 标成"已播"来跳过它——`lib/builtin-characters.ts` 认这个键。
const builtinIds = JSON.parse(
  fs.readFileSync(path.join(ROOT, "public", "builtin-characters", "manifest.json"), "utf8"),
).characters.map((c) => c.id);
await context.addInitScript((ids) => {
  try {
    localStorage.setItem("language", "zh");
    localStorage.setItem("username", "备份测试员");
    localStorage.setItem("loginMode", "guest");
    localStorage.setItem("isLoggedIn", "true");
    localStorage.setItem("narratium_tour_completed", "true");
    localStorage.setItem("narratium_character_tour_completed", "true");
    localStorage.setItem("narratium_regulatory_warning_shown", "true");
    // 本脚本验证的是「备份 → 删库 → 恢复」这条链路，不是内置角色卡。
    localStorage.setItem("narratium_builtin_characters_seeded_ids", JSON.stringify(ids));
  } catch {
    // 沙箱 iframe 里没有 localStorage
  }
}, builtinIds);

const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
let backupPath = null;

try {
  // ---- 1) 造数据 ----
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.getByText("导入角色", { exact: true }).first().click();
  await page.waitForTimeout(1000);
  await page.locator('input[type="file"]').first().setInputFiles(cardPath);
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
      const q = tx.objectStore("characters_record").get("data");
      q.onsuccess = () => resolve(q.result || []);
      q.onerror = () => reject(q.error);
    });
    return rows.length ? rows[rows.length - 1].id : null;
  });

  // 打开角色页，让对话树（含首条消息）落库
  await page.goto(`${BASE}/character?id=${charId}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(6000);
  const before = await readLibrary(page);
  record("seeded data exists", before.characterCount === 1 && before.dialogueCount >= 1, JSON.stringify(before));

  // ---- 2) 导出备份 ----
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('button[aria-label="设置"]').first().click();
  await page.waitForTimeout(700);

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    page.getByText("导出数据", { exact: true }).first().click(),
  ]);
  backupPath = path.join(os.tmpdir(), `backup-${Date.now()}.json`);
  await download.saveAs(backupPath);

  const parsed = JSON.parse(fs.readFileSync(backupPath, "utf8"));
  record("backup downloaded", fs.statSync(backupPath).size > 1000, `${fs.statSync(backupPath).size} bytes`);
  record("backup contains characters", Array.isArray(parsed.characters_record) && parsed.characters_record.length === 1);
  record("backup contains dialogues", Array.isArray(parsed.character_dialogues) && parsed.character_dialogues.length >= 1);
  record("backup contains avatar blob", Array.isArray(parsed.character_images) && parsed.character_images.length >= 1,
    `${parsed.character_images?.length ?? 0} blob(s)`);

  // ---- 3) 删库（模拟重装/换机）----
  await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.deleteDatabase("CharacterAppDB");
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
    req.onblocked = () => resolve(false);
  }));
  await page.goto(`${BASE}/character-cards`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(2500);
  const wiped = await readLibrary(page);
  record("library actually wiped", wiped.characterCount === 0, JSON.stringify(wiped));

  // ---- 4) 恢复 ----
  await page.locator('button[aria-label="设置"]').first().click();
  await page.waitForTimeout(700);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 20000 }),
    page.getByText("导入数据", { exact: true }).first().click(),
  ]);
  await chooser.setFiles(backupPath);
  await page.waitForTimeout(6000);

  const after = await readLibrary(page);
  record("characters restored", after.characterCount === before.characterCount, JSON.stringify(after));
  record("names match", JSON.stringify(after.names) === JSON.stringify(before.names), JSON.stringify(after.names));
  record("dialogues restored", after.dialogueCount >= before.dialogueCount, `${after.dialogueCount} vs ${before.dialogueCount}`);

  // ---- 5) 恢复后仍可用 ----
  await page.goto(`${BASE}/character?id=${charId}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(5000);
  const parts = [];
  for (const frame of page.frames()) {
    try {
      parts.push(await frame.evaluate(() => document.body?.innerText || ""));
    } catch {
      // 已销毁的 frame
    }
  }
  const text = parts.join(" ").replace(/\s+/g, " ");
  record("character page opens after restore", text.includes(PROBE_NAME), text.slice(0, 120));
  record("no uncaught page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
} finally {
  await browser.close();
  fs.rmSync(cardPath, { force: true });
  if (backupPath) fs.rmSync(backupPath, { force: true });
}

console.log(failures.length === 0 ? "\nBACKUP ROUND TRIP OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
