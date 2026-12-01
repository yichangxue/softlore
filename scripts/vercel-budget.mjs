#!/usr/bin/env node
/**
 * Vercel 发布预算记账（Hobby 免费版：100 次 / 滚动 86400 秒）
 *
 * 为什么不是「自然日」：Vercel 官方的说法是
 *   "You are able to deploy 100 times every 86400 seconds (1 day)...
 *    It is every 86400 seconds window, so ideally should reset 1 day after the
 *    first request in the previous window."
 * 即**滚动窗口**：第 100 次之后，要等最早那一次满 24 小时才释放出一个名额。
 * 按 UTC 0 点重置来算会算错。
 *
 * 用法：
 *   node scripts/vercel-budget.mjs            看最近 24 小时用了多少
 *   node scripts/vercel-budget.mjs record     手动记一次发布
 *   node scripts/vercel-budget.mjs check      没额度时退出码 1（可用于脚本前置检查）
 *   node scripts/vercel-budget.mjs reset      清空本地记录
 *   node scripts/vercel-budget.mjs setup      打印配置 token 的步骤
 *
 * 数据来源：
 *   有 token → 调 Vercel API（GET /v7/deployments），**以线上为准**；
 *   没 token → 本地台账 `.vercel-budget.json`（面板手动部署看不到）。
 *
 * token 读取顺序（前面优先）：
 *   1. 环境变量 VERCEL_TOKEN
 *   2. 文件 ~/.dsh/vercel-token.txt   ← 和 GitHub token 一样的约定
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = process.env.VERCEL_BUDGET_FILE || path.join(ROOT, ".vercel-budget.json");
const TOKEN_FILE = process.env.VERCEL_TOKEN_FILE || path.join(os.homedir(), ".dsh", "vercel-token.txt");
const LIMIT = Number(process.env.VERCEL_DEPLOY_LIMIT || 100);
const WINDOW_MS = 86_400_000; // 86400 秒，Vercel 原文
const PROJECT = process.env.VERCEL_PROJECT || "softlore";
const TEAM = process.env.VERCEL_TEAM_ID || process.env.VERCEL_SLUG || "";

const command = process.argv[2] || "status";

function readToken() {
  if (process.env.VERCEL_TOKEN) return { token: process.env.VERCEL_TOKEN.trim(), from: "环境变量 VERCEL_TOKEN" };
  if (fs.existsSync(TOKEN_FILE)) {
    const token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (token) return { token, from: `文件 ${TOKEN_FILE}` };
  }
  return { token: "", from: "" };
}

function readLedger() {
  if (!fs.existsSync(LEDGER)) return { deployments: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
    return { deployments: Array.isArray(parsed.deployments) ? parsed.deployments : [] };
  } catch {
    console.warn(`⚠️  ${LEDGER} 解析失败，按空台账处理`);
    return { deployments: [] };
  }
}

function writeLedger(ledger) {
  fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 2) + "\n", "utf8");
}

/** 只保留窗口内的记录，避免文件无限增长。 */
function prune(timestamps) {
  const now = Date.now();
  return timestamps.filter((iso) => now - Date.parse(iso) < WINDOW_MS);
}

const fmt = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", { hour12: false }) + `  (UTC ${d.toISOString().slice(11, 16)})`;
};

const rel = (ms) => {
  if (ms <= 0) return "已过期";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
};

/** 有 token 就问 Vercel 真实数据（GET /v7/deployments）。 */
async function fetchRemote(token) {
  const params = new URLSearchParams({ limit: "100", since: String(Date.now() - WINDOW_MS) });
  if (PROJECT) params.set("app", PROJECT);
  if (TEAM) params.set("teamId", TEAM);

  const res = await fetch(`https://api.vercel.com/v7/deployments?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 403) {
    throw new Error(
      "403：token 无权访问该项目。确认 token 的 scope 覆盖了 softlore（Full Account 或对应 Team/Project）",
    );
  }
  if (res.status === 401) throw new Error("401：token 无效或已过期");
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const data = await res.json();
  const since = Date.now() - WINDOW_MS;
  return (data.deployments || [])
    .map((d) => new Date(d.createdAt ?? d.created).toISOString())
    .filter((iso) => Date.parse(iso) >= since);
}

function report(source, timestamps) {
  const inWindow = prune(timestamps).sort();
  const used = inWindow.length;
  const remaining = Math.max(0, LIMIT - used);

  console.log(`\nVercel 发布预算 · ${PROJECT}`);
  console.log(`  数据来源 : ${source}`);
  console.log(`  窗口     : 最近 24 小时（滚动 86400 秒，不是自然日）`);
  console.log(`  已用     : ${used} / ${LIMIT}`);
  console.log(`  剩余     : ${remaining}`);

  if (used > 0) {
    console.log(`  最早一次 : ${fmt(inWindow[0])}`);
    console.log(`  下个空位 : ${rel(Date.parse(inWindow[0]) + WINDOW_MS - Date.now())} 后（即最早那次满 24 小时）`);
  }
  if (remaining === 0) {
    const freeAt = new Date(Date.parse(inWindow[0]) + WINDOW_MS);
    console.log(`\n  ⛔ 已打满。下一个名额要等到 ${fmt(freeAt.toISOString())}。`);
  }
  console.log("");
  return remaining;
}

function setupHelp() {
  console.log(`
设置 Vercel token（一次即可）
─────────────────────────────────────────────
1. 打开 https://vercel.com/account/tokens
   （或：头像 → Settings → Tokens）
2. 点 Create，填名字，比如 「softlore-budget」
3. Scope 选：
     Full Account        = 整个个人账号，本项目够用、最省事
     Team / All Projects = 团队下所有项目
     某个 Project        = 只限 softlore（最安全，2026-07 起支持）
4. Expiration 选个期限（比如 90 天），到期前记得换
5. Create 后**立刻复制**——页面关掉就再也看不到明文了

然后把 token 存到下面任一位置（前面优先）：

  A. 文件（推荐，和 GitHub token 同一套习惯）
     ${TOKEN_FILE}
     内容就是那一行 token

  B. 环境变量（临时，当前窗口有效）
     $env:VERCEL_TOKEN = "vercel_xxx"

  C. 环境变量（持久，用户级）
     [Environment]::SetEnvironmentVariable("VERCEL_TOKEN", "vercel_xxx", "User")

设置完验证：

  pnpm vercel:budget

看到「数据来源 : Vercel API（线上真实数据）」就说明连上了。
`);
}

async function main() {
  if (command === "setup" || command === "help") {
    setupHelp();
    return;
  }

  if (command === "record") {
    const ledger = readLedger();
    ledger.deployments = [...prune(ledger.deployments), new Date().toISOString()];
    writeLedger(ledger);
    console.log(`✔ 已记账：${ledger.deployments.length} 条在窗口内 → ${LEDGER}`);
    report("本地台账", ledger.deployments);
    return;
  }

  if (command === "reset") {
    writeLedger({ deployments: [] });
    console.log(`✔ 已清空本地台账 ${LEDGER}`);
    return;
  }

  const { token, from } = readToken();
  let source = `本地台账（未配置 token；手动面板部署看不到）—— 配法见 pnpm vercel:budget setup`;
  let timestamps = readLedger().deployments;

  if (token) {
    try {
      timestamps = await fetchRemote(token);
      source = `Vercel API（线上真实数据，token 来自${from}）`;
    } catch (error) {
      console.warn(`\n⚠️  查询 Vercel 失败：${error.message}`);
      console.warn("   下面退回本地台账的数字，可能偏少。\n");
      source = "本地台账（API 查询失败）";
    }
  }

  const remaining = report(source, timestamps);

  if (command === "check" && remaining === 0) {
    console.error("❌ 发布预算已耗尽，等窗口释放后再部署。");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("失败:", error.message);
  process.exit(1);
});
