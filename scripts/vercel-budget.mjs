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
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = process.env.VERCEL_BUDGET_FILE || path.join(ROOT, ".vercel-budget.json");
const TOKEN_FILE = process.env.VERCEL_TOKEN_FILE || path.join(os.homedir(), ".dsh", "vercel-token.txt");
const LIMIT = Number(process.env.VERCEL_DEPLOY_LIMIT || 100);
const WINDOW_MS = 86_400_000; // 86400 秒，Vercel 原文
const PROJECT = process.env.VERCEL_PROJECT || ""; // 留空 = 账号级统计（推荐）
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

const API_URL = "https://api.vercel.com";
const HOST = "api.vercel.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 这台机器上 api.vercel.com 特别难连，原因查清楚了：
 *
 *   - api.vercel.com 解析到 76.76.21.21（Vercel anycast），这个 IP 从这里 **不通**；
 *   - 但同一段的其他 IP（76.76.21.9 / .61 / .98）端口 443 是通的；
 *   - vercel.com 主站解析到 CDN（64.239.123.x），**用它 + --resolve 伪造 SNI，
 *     请求 api.vercel.com 能正常拿到 200**。
 *
 * 所以传输层按下面顺序试，任一成功即返回：
 *   1. Node fetch（最正常）
 *   2. curl 直连
 *   3. curl + --resolve 到 vercel.com 的 CDN IP
 *   4. curl + --resolve 到若干个已知可通的 anycast IP
 *
 * 这些都是**网络环境**的兜底，不是 Vercel 的问题；在境外或能正常解析的机器上，
 * 第一层就过了，后面几层根本不会触发。
 */
function curlJson(url, token, extraArgs = []) {
  const out = execFileSync(
    "curl",
    ["-sS", "--max-time", "20", ...extraArgs, "-H", `Authorization: Bearer ${token}`, url],
    { encoding: "utf8", timeout: 25_000 },
  );
  return JSON.parse(out);
}

/** 从本地 DNS 拿 vercel.com 的 CDN IP，作为 --resolve 的候选。 */
async function cdnIps() {
  if (process.env.VERCEL_API_IP) return [process.env.VERCEL_API_IP];
  try {
    const dns = await import("node:dns/promises");
    const list = await dns.resolve4("vercel.com");
    return list.slice(0, 3);
  } catch {
    return [];
  }
}

const ANYCAST_FALLBACKS = ["76.76.21.9", "76.76.21.61", "76.76.21.98"];

async function fetchJson(pathAndQuery, token, tries = 2) {
  const url = `${API_URL}${pathAndQuery}`;
  const errors = [];

  for (let attempt = 1; attempt <= tries; attempt += 1) {
    // 1) fetch
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 401) throw new Error("401：token 无效或已过期");
      if (res.status === 403) {
        throw new Error("403：token 无权访问该项目（scope 需覆盖 softlore：Full Account 或对应 Team/Project）");
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (error) {
      errors.push(`fetch#${attempt}: ${error.message}`);
    }

    // 2) curl 直连
    try {
      return curlJson(url, token);
    } catch (error) {
      errors.push(`curl#${attempt}: ${(error.message || "").split("\n")[0]}`);
    }

    // 3) curl + --resolve（CDN IP 优先，其次 anycast 备选）
    const ips = [...(await cdnIps()), ...ANYCAST_FALLBACKS];
    for (const ip of ips) {
      try {
        const data = curlJson(url, token, ["--resolve", `${HOST}:443:${ip}`]);
        console.log(`  ℹ️  直连不通，已用 --resolve ${HOST} → ${ip} 取到数据`);
        return data;
      } catch (error) {
        errors.push(`resolve ${ip}: ${(error.message || "").split("\n")[0]}`);
      }
    }

    if (attempt < tries) await sleep(800 * attempt);
  }

  throw new Error(`连不上 Vercel API（已重试 ${tries} 轮）\n  ${errors.slice(-3).join("\n  ")}`);
}

/**
 * 有 token 就问 Vercel 真实数据（GET /v7/deployments）。
 *
 * 注意：**限额是账号级的**（100 次/滚动 24h，所有项目共用），所以默认**不按项目过滤**。
 * 只有显式设置 VERCEL_PROJECT 才过滤，并在输出里提示这会偏少。
 */
async function fetchRemote(token) {
  const params = new URLSearchParams({ limit: "100", since: String(Date.now() - WINDOW_MS) });
  if (PROJECT) params.set("app", PROJECT);
  if (TEAM) params.set("teamId", TEAM);

  const data = await fetchJson(`/v7/deployments?${params}`, token);
  const since = Date.now() - WINDOW_MS;
  // ⚠️ Vercel 返回的 createdAt 是**毫秒数字**（例如 1796104285697），不是 ISO 字符串。
  // 用 Date.parse() 喂数字会得到 NaN，列表会被全部过滤掉、显示成 0 次——踩过一次。
  const toMs = (d) => {
    const raw = d.createdAt ?? d.created;
    return typeof raw === "number" ? raw : Date.parse(raw);
  };
  const list = (data.deployments || []).filter((d) => {
    const ms = toMs(d);
    return Number.isFinite(ms) && ms >= since;
  });

  const byProject = new Map();
  for (const d of list) {
    const name = d.name || "(未命名)";
    byProject.set(name, (byProject.get(name) || 0) + 1);
  }

  return {
    timestamps: list.map((d) => new Date(toMs(d)).toISOString()),
    byProject,
    count: list.length,
  };
}

function report(source, timestamps, byProject = null, truncated = false) {
  const inWindow = prune(timestamps).sort();
  const used = inWindow.length;
  const remaining = Math.max(0, LIMIT - used);

  console.log(`\nVercel 发布预算 · ${PROJECT || "（整个账号）"}`);
  console.log(`  数据来源 : ${source}`);
  console.log(`  窗口     : 最近 24 小时（滚动 86400 秒，不是自然日；账号级，所有项目共用）`);
  console.log(`  已用     : ${used} / ${LIMIT}`);
  console.log(`  剩余     : ${remaining}`);

  if (byProject && byProject.size > 0) {
    const top = [...byProject.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    console.log(`  项目分布 : ${top.map(([n, c]) => `${n}(${c})`).join("  ")}`);
  }
  if (used > 0) {
    console.log(`  最早一次 : ${fmt(inWindow[0])}`);
    console.log(`  下个空位 : ${rel(Date.parse(inWindow[0]) + WINDOW_MS - Date.now())} 后（即最早那次满 24 小时）`);
  }
  if (process.env.VERCEL_PROJECT) {
    console.log(`  ⚠️  仅统计项目 ${process.env.VERCEL_PROJECT}；限额是账号级的，这个数字会偏少`);
  }
  if (truncated) {
    console.log(`  ⚠️  已取满 100 条，窗口内可能更多——预算其实已经打满`);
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
  let byProject = null;
  let truncated = false;

  if (token) {
    try {
      const result = await fetchRemote(token);
      timestamps = result.timestamps;
      byProject = result.byProject;
      truncated = result.count >= 100;
      source = `Vercel API（线上真实数据，token 来自${from}）`;
    } catch (error) {
      console.warn(`\n⚠️  查询 Vercel 失败：${error.message}`);
      console.warn("   下面退回本地台账的数字，可能偏少。\n");
      source = "本地台账（API 查询失败）";
    }
  }

  const remaining = report(source, timestamps, byProject, truncated);

  if (command === "check" && remaining === 0) {
    console.error("❌ 发布预算已耗尽，等窗口释放后再部署。");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("失败:", error.message);
  process.exit(1);
});
