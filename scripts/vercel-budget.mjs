#!/usr/bin/env node
/**
 * Vercel 发布预算记账（Hobby 免费版：100 次 / 滚动 86400 秒）
 *
 * 为什么不是「自然日」：Vercel 官方的说法是
 *   "You are able to deploy 100 times every 86400 seconds (1 day)...
 *    It is every 86400 seconds window, so ideally should reset 1 day after the
 *    first request in the previous window."
 * 即**滚动窗口**：第 100 次之后，要等最早那一次满 24 小时才释放出一个名额。
 * 所以按 UTC 0 点重置来算会算错。
 *
 * 用法：
 *   node scripts/vercel-budget.mjs            # 看今天（最近 24 小时）用了多少
 *   node scripts/vercel-budget.mjs record     # 手动记一次发布
 *   node scripts/vercel-budget.mjs check      # 没额度时退出码 1（可用于脚本前置检查）
 *   node scripts/vercel-budget.mjs reset      # 清空本地记录
 *
 * 数据来源：
 *   - 设了 VERCEL_TOKEN：直接问 Vercel API（/v6/deployments），**以线上为准**；
 *   - 没设：用本地台账 `.vercel-budget.json`（记录"我们自己发起的发布"，
 *     手动在面板点的 Redeploy 它看不到）。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = process.env.VERCEL_BUDGET_FILE || path.join(ROOT, ".vercel-budget.json");
const LIMIT = Number(process.env.VERCEL_DEPLOY_LIMIT || 100);
const WINDOW_MS = 86_400_000; // 86400 秒，Vercel 原文
const TOKEN = process.env.VERCEL_TOKEN || "";
const PROJECT = process.env.VERCEL_PROJECT || "softlore";

const command = process.argv[2] || "status";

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

/** 有 token 就问 Vercel 真实数据。 */
async function fetchRemote() {
  const url = `https://api.vercel.com/v6/deployments?limit=100&projectId=false&app=${encodeURIComponent(PROJECT)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw new Error(`Vercel API ${res.status}: ${(await res.text()).slice(0, 200)}`);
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
    // 每释放一个名额的时刻 = 对应那次满 24h
    console.log(`  下个空位 : ${rel(Date.parse(inWindow[0]) + WINDOW_MS - Date.now())} 后（即最早那次满 24 小时）`);
  }
  if (remaining === 0) {
    const freeAt = new Date(Date.parse(inWindow[0]) + WINDOW_MS);
    console.log(`\n  ⛔ 已打满。下一个名额要等到 ${fmt(freeAt.toISOString())}。`);
  }
  console.log("");
  return remaining;
}

async function main() {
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

  let source = "本地台账（未设置 VERCEL_TOKEN，面板手动部署看不到）";
  let timestamps = readLedger().deployments;

  if (TOKEN) {
    try {
      timestamps = await fetchRemote();
      source = "Vercel API（线上真实数据）";
    } catch (error) {
      console.warn(`⚠️  查询 Vercel 失败，退回本地台账：${error.message}`);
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
