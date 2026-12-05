#!/usr/bin/env node
/**
 * 站点巡检：每隔一段时间确认 nai.pubowei.cn 还活着，异常就发邮件。
 *
 * 周末无人值守时最怕的是"站点挂了但没人知道"。这个脚本只做三件事：
 * 探首页、探内置角色清单、异常时通过邮件桥发一封带诊断的信（同一故障不会反复轰炸）。
 *
 * 用法：
 *   node scripts/watch-site.mjs                 # 默认每 10 分钟一次
 *   node scripts/watch-site.mjs --interval 300  # 每 5 分钟
 *   node scripts/watch-site.mjs --once          # 只探一次（给定时任务用）
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const intervalArg = args.indexOf("--interval");
const intervalSeconds = intervalArg >= 0 ? Number(args[intervalArg + 1]) : 600;
const once = args.includes("--once");

const SITE = process.env.WATCH_SITE || "https://nai.pubowei.cn";
const MAIL_BRIDGE = path.join(process.env.USERPROFILE || "", ".dsh", "agent-mail-bridge");
const STATE_FILE = path.join(ROOT, "..", ".softlore-watch-state.json");
const TO = process.env.WATCH_MAIL_TO || "pubowei@qq.com";

/** 连续失败几次才发信（避免网络抖动吓人）。 */
const FAIL_THRESHOLD = 3;
/** 同一故障重复提醒的最小间隔（毫秒）。 */
const REMIND_INTERVAL = 6 * 60 * 60 * 1000;

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { consecutiveFailures: 0, lastAlertAt: 0, lastOkAt: 0 };
  }
}

function writeState(state) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch {
    // 状态写不下来不该让巡检自己挂掉
  }
}

async function probe(url, timeoutMs = 25_000) {
  const started = Date.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
    const body = await response.text();
    return { ok: response.ok, status: response.status, ms: Date.now() - started, bytes: body.length, body };
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, bytes: 0, error: String(error) };
  }
}

function sendAlert(subject, body) {
  const sendScript = path.join(MAIL_BRIDGE, "send.mjs");
  if (!fs.existsSync(sendScript)) {
    console.error("[watch] 找不到邮件桥，只写日志:", MAIL_BRIDGE);
    return;
  }
  const bodyFile = path.join(MAIL_BRIDGE, "state", "out", "site-watch.md");
  fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
  fs.writeFileSync(bodyFile, body.replace(/</g, "&lt;"), "utf8");
  const result = spawnSync(
    process.execPath,
    [sendScript, "--to", TO, "--subject", subject, "--body-file", path.relative(MAIL_BRIDGE, bodyFile), "--body-format", "html"],
    { cwd: MAIL_BRIDGE, encoding: "utf8", timeout: 120_000 },
  );
  console.log("[watch] 发信结果:", (result.stdout || result.stderr || "").slice(0, 200));
}

async function checkOnce() {
  const state = readState();
  const home = await probe(SITE + "/");
  const manifest = await probe(SITE + "/builtin-characters/manifest.json");

  let cardCount = null;
  if (manifest.ok) {
    try {
      cardCount = JSON.parse(manifest.body).characters?.length ?? null;
    } catch {
      cardCount = null;
    }
  }

  const healthy = home.ok && home.status === 200 && cardCount >= 16;
  const stamp = new Date().toISOString();
  console.log(
    `[watch] ${stamp} home=${home.status}(${home.ms}ms) manifest=${manifest.ok ? "ok" : manifest.status} cards=${cardCount} => ${healthy ? "OK" : "FAIL"}`,
  );

  if (healthy) {
    if (state.consecutiveFailures > 0) console.log("[watch] 已恢复");
    writeState({ ...state, consecutiveFailures: 0, lastOkAt: Date.now() });
    return true;
  }

  state.consecutiveFailures = (state.consecutiveFailures || 0) + 1;
  writeState(state);

  if (state.consecutiveFailures < FAIL_THRESHOLD) {
    console.log(`[watch] 连续失败 ${state.consecutiveFailures} 次，达到 ${FAIL_THRESHOLD} 次才发信`);
    return false;
  }

  const now = Date.now();
  if (now - (state.lastAlertAt || 0) < REMIND_INTERVAL) {
    console.log("[watch] 已提醒过，6 小时内不再重复发信");
    return false;
  }

  sendAlert(
    `【DSH】站点异常：${SITE} 探测失败（连续 ${state.consecutiveFailures} 次）`,
    `# 站点巡检告警

主人，巡检发现线上不可用。

| 项 | 结果 |
|---|---|
| 时间 | ${stamp} |
| 首页 | HTTP ${home.status || "无响应"}，${home.ms}ms${home.error ? `，错误：${home.error}` : ""} |
| 角色清单 | ${manifest.ok ? "正常" : `HTTP ${manifest.status}`} |
| 内置角色数 | ${cardCount ?? "读不到"} |
| 连续失败 | ${state.consecutiveFailures} 次 |

## 可能的原因

1. Vercel 部署异常或配额用尽（Hobby 是 100 次/滚动 24 小时）
2. 域名/证书问题
3. 本机网络问题（如果是这一条，下次探测会自动恢复并记一行"已恢复"）

## 我这边会做的

- 继续每 ${Math.round(intervalSeconds / 60)} 分钟探测一次
- 恢复后不再打扰你
- 如果是部署问题，下一轮我会用 \`pnpm ship\` 重新发布并确认线上

🐟
`,
  );

  writeState({ ...state, lastAlertAt: now });
  return false;
}

if (once) {
  const ok = await checkOnce();
  process.exit(ok ? 0 : 1);
}

console.log(`[watch] 开始巡检 ${SITE}，每 ${intervalSeconds}s 一次`);
// 立刻跑一次，之后按间隔
await checkOnce();
setInterval(() => {
  void checkOnce();
}, intervalSeconds * 1000);
