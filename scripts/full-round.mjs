#!/usr/bin/env node
/**
 * 一轮完整验收：门禁 + 构建 + 浏览器回归，一条命令跑完并打印汇总。
 *
 * 为什么需要它：夜间按小时迭代时，每轮都要跑同样的七八条命令，手敲既慢又容易漏
 * （漏一条回归可能就是带病发布）。这个脚本把顺序固定下来，任何一步失败都会明确报出来。
 *
 * 用法：
 *   node scripts/full-round.mjs                  # 门禁 + 构建 + 全部浏览器回归
 *   node scripts/full-round.mjs --skip-build     # 产物已就绪时跳过构建
 *   node scripts/full-round.mjs --only chat,backup   # 只跑指定回归
 *
 * 退出码：0 全过；1 有失败（并列出失败项）。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const npmCmd = isWindows ? "pnpm.cmd" : "pnpm";

const args = process.argv.slice(2);
const skipBuild = args.includes("--skip-build");
const onlyArg = args.indexOf("--only");
const only = onlyArg >= 0 ? args[onlyArg + 1].split(",").map((s) => s.trim()) : null;

const results = [];
let failed = false;

function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failed = true;
  const mark = ok ? "PASS" : "FAIL";
  console.log(`  ${mark}  ${name.padEnd(26)} ${detail}`);
}

function runCommand(name, command, commandArgs, options = {}) {
  const started = Date.now();
  const result = spawnSync(command, commandArgs, {
    cwd: ROOT,
    encoding: "utf8",
    shell: isWindows,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: options.timeout ?? 600_000,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  const ok = result.status === 0;
  record(name, ok, ok ? `${seconds}s` : `exit ${result.status}，见下`);
  if (!ok) {
    console.log("──────── 失败输出（尾部）────────");
    console.log(output.split("\n").slice(-25).join("\n"));
    console.log("────────────────────────────────");
  }
  return { ok, output };
}

/** 找一个空闲端口，避免和别的服务撞车。 */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.ok) return true;
    } catch {
      // 还没起来
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// ---------------------------------------------------------------- 门禁
console.log("\n=== 1/3 门禁 ===");
runCommand("tsc --noEmit", isWindows ? "npx.cmd" : "npx", ["tsc", "--noEmit"]);
runCommand("eslint", npmCmd, ["lint"]);
runCommand("vitest", npmCmd, ["test"]);
runCommand("server tests (node:test)", npmCmd, ["server:test"]);

// ---------------------------------------------------------------- 构建
console.log("\n=== 2/3 构建 ===");
if (skipBuild) {
  record("next build", fs.existsSync(path.join(ROOT, "out", "index.html")), "跳过（--skip-build）");
} else {
  fs.rmSync(path.join(ROOT, "out"), { recursive: true, force: true });
  runCommand("next build", npmCmd, ["build"], { timeout: 900_000 });
}

// ---------------------------------------------------------------- 浏览器回归
console.log("\n=== 3/3 浏览器回归 ===");
const suites = [
  ["offline", "verify-offline.mjs"],
  ["user-journey", "verify-user-journey.mjs"],
  ["chat", "verify-chat.mjs"],
  ["backup", "verify-backup.mjs"],
  ["builtin-seed", "verify-builtin-seed.mjs"],
  ["builtin-cards", "verify-builtin-cards.mjs"],
  ["mobile-journey", "verify-mobile-journey.mjs"],
  ["mobile", "verify-mobile.mjs"],
].filter(([name]) => !only || only.includes(name));

if (!fs.existsSync(path.join(ROOT, "out", "index.html"))) {
  record("浏览器回归", false, "没有 out/ 产物，无法跑");
} else {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;

  /*
   * 起静态服务。
   *
   * 优先用 npx serve：验收脚本里普遍用 `waitUntil: "networkidle"`，而 serve 会发可缓存的
   * 响应头，重复请求命中缓存后网络能静下来；我们自己的 serve-local.mjs 为了"改完立刻看到"
   * 发的是 `no-store`，插件清单之类会被真请求几次，networkidle 永远等不到（踩过）。
   *
   * serve 起不来（npx 冷启动慢/要下包）时再回退到 serve-local。
   */
  const startServer = (command, commandArgs, shell) =>
    spawn(command, commandArgs, { cwd: ROOT, shell, stdio: "ignore" });

  let server = startServer(isWindows ? "npx.cmd" : "npx", ["--yes", "serve@14", "out", "-l", String(port), "--no-clipboard"], isWindows);
  let ready = await waitForServer(base + "/", 90_000);
  if (!ready) {
    console.log("  （npx serve 没起来，回退到 serve-local.mjs）");
    try { server.kill(); } catch { /* 忽略 */ }
    server = startServer(process.execPath, [path.join(ROOT, "scripts", "serve-local.mjs"), "--port", String(port), "--no-open"], false);
    ready = await waitForServer(base + "/", 30_000);
  }
  if (!ready) {
    record("静态服务", false, `端口 ${port} 起不来`);
  } else {
    record("静态服务", true, base);
    // playwright-core 可能装在仓库、也可能在验证用的临时目录里；
    // 全部塞进 NODE_PATH，让各脚本按自己的顺序去找都能命中。
    const candidatePaths = [
      process.env.NODE_PATH,
      path.join(ROOT, "node_modules"),
      path.join(process.env.TEMP || "", "dsh-verify", "node_modules"),
      "D:\\Users\\Public\\sl-tools\\node_modules",
    ];
    const nodePath = candidatePaths.filter(Boolean).join(path.delimiter);

    for (const [name, script] of suites) {
      const scriptPath = path.join(ROOT, "scripts", script);
      if (!fs.existsSync(scriptPath)) {
        record(name, false, `找不到 ${script}`);
        continue;
      }
      const result = spawnSync(process.execPath, [scriptPath], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, BASE: base, NODE_PATH: nodePath },
        timeout: 600_000,
      });
      const tail = `${result.stdout || ""}${result.stderr || ""}`.trim().split("\n").pop() || "";
      record(name, result.status === 0, tail.slice(0, 80));
    }
  }

  server.kill();
  try {
    if (isWindows) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    // 尽力而为
  }
}

// ---------------------------------------------------------------- 汇总
const passed = results.filter((r) => r.ok).length;
console.log(`\n===== ${passed}/${results.length} 通过 =====`);
if (failed) {
  console.log("失败项：");
  for (const r of results.filter((x) => !x.ok)) console.log(`  - ${r.name}: ${r.detail}`);
}
process.exit(failed ? 1 : 0);
