#!/usr/bin/env node
/**
 * 一条命令发一次版：改号 → 门禁 → 构建 → 回归 → 提交打标 → 部署 Vercel → 发 Release。
 *
 * 为什么要有它：发版步骤多且顺序敏感，靠记性早晚漏一步——最典型的是"代码发了但 Vercel
 * 没部署"，用户打开线上还是旧版。这里每一步失败都立刻停，绝不带着半截状态继续。
 *
 * 用法：
 *   node scripts/ship.mjs --version 0.12.0                       # 全流程
 *   node scripts/ship.mjs --version 0.12.1 --skip-verify         # 跳过浏览器回归（快到爆）
 *   node scripts/ship.mjs --version 0.12.0 --skip-artifacts      # 只发网页，不打包 APK/桌面
 *   node scripts/ship.mjs --version 0.12.0 --dry-run             # 只打印将要做的事
 */
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const version = value("version");
const notesFile = value("notes-file");
const skipVerify = flag("skip-verify");
const skipArtifacts = flag("skip-artifacts");
const dryRun = flag("dry-run");

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("用法: node scripts/ship.mjs --version <x.y.z> [--skip-verify] [--skip-artifacts] [--dry-run]");
  process.exit(2);
}

const tag = `v${version}`;

/** 等某个本地端口开始监听（最多 timeoutMs）。 */
function waitForPort(port, timeoutMs = 15_000) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const attempt = () => {
      const socket = net.connect({ port, host: "127.0.0.1" });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) resolve(false);
        else setTimeout(attempt, 400);
      });
    };
    attempt();
  });
}
const steps = [];
let failed = false;

function log(message) {
  console.log(`\n=== ${message} ===`);
}

function run(name, command, commandArgs, options = {}) {
  if (failed) return { ok: false };
  log(name);
  if (dryRun) {
    console.log(`  [dry-run] ${command} ${commandArgs.join(" ")}`);
    steps.push({ name, ok: true, skipped: true });
    return { ok: true };
  }
  // Vercel 的 API 在本机不可达，必须走本地代理；其它步骤不受影响。
  const env = { ...process.env, ...(options.env || {}) };
  /*
   * 只有 .cmd/.bat 才需要 shell。
   * 用 shell: true 跑 node 会把带空格的脚本路径拆成两段（本机路径里有空格），
   * 报错是 "Cannot find module D:\\...\\GitHub\\261130" —— 踩过一次。
   */
  const needsShell = /\.(cmd|bat)$/i.test(command);
  const result = spawnSync(command, commandArgs, {
    cwd: options.cwd || ROOT,
    stdio: "inherit",
    shell: isWindows && needsShell,
    env,
    timeout: options.timeout ?? 1_800_000,
  });
  const ok = result.status === 0;
  steps.push({ name, ok });
  if (!ok) failed = true;
  return { ok };
}

// ------------------------------------------------------------------ 0 前置检查
log("0/8 前置检查");
{
  const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
  const changed = (dirty.stdout || "").trim();
  console.log(changed ? "  工作区有未提交改动（会在第 5 步一起提交）" : "  工作区干净");
  const tokenFile = path.join(process.env.USERPROFILE || process.env.HOME || "", ".dsh", "vercel-token.txt");
  if (!fs.existsSync(tokenFile)) {
    console.error(`  找不到 Vercel token：${tokenFile}`);
    process.exit(2);
  }
  if (!fs.existsSync(path.join(ROOT, "scripts", "local-connect-proxy.mjs"))) {
    console.error("  找不到 scripts/local-connect-proxy.mjs（部署 Vercel 需要它）");
    process.exit(2);
  }
}

// ------------------------------------------------------------------ 1 改版本号
log("1/8 改版本号");
if (!dryRun) {
  const bump = spawnSync(process.execPath, [path.join(ROOT, "scripts", "bump-version.mjs"), version], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (bump.status !== 0) {
    // 没有 bump 脚本时直接改四个地方
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    pkg.version = version;
    fs.writeFileSync(path.join(ROOT, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
    const desktopPkgPath = path.join(ROOT, "desktop", "package.json");
    if (fs.existsSync(desktopPkgPath)) {
      const desktopPkg = JSON.parse(fs.readFileSync(desktopPkgPath, "utf8"));
      desktopPkg.version = version;
      fs.writeFileSync(desktopPkgPath, JSON.stringify(desktopPkg, null, 2) + "\n");
    }
    const versionTs = path.join(ROOT, "lib", "version.ts");
    if (fs.existsSync(versionTs)) {
      fs.writeFileSync(versionTs, fs.readFileSync(versionTs, "utf8").replace(/APP_VERSION = "[^"]*"/, `APP_VERSION = "${version}"`));
    }
    console.log("  （没有 bump-version.mjs，已手工改 package.json / desktop / lib/version.ts）");
  }
}

// ------------------------------------------------------------------ 2 门禁
run("2/8 类型检查", isWindows ? "npx.cmd" : "npx", ["tsc", "--noEmit"]);
run("2/8 代码风格", isWindows ? "pnpm.cmd" : "pnpm", ["lint"]);
run("2/8 单元测试", isWindows ? "pnpm.cmd" : "pnpm", ["test"]);
run("2/8 后端测试", isWindows ? "pnpm.cmd" : "pnpm", ["server:test"]);

// ------------------------------------------------------------------ 3 构建
if (!dryRun) fs.rmSync(path.join(ROOT, "out"), { recursive: true, force: true });
run("3/8 构建静态站", isWindows ? "pnpm.cmd" : "pnpm", ["build"]);

// ------------------------------------------------------------------ 4 浏览器回归
if (skipVerify) {
  console.log("\n=== 4/8 浏览器回归（--skip-verify 跳过）===");
} else {
  run("4/8 浏览器回归", process.execPath, [path.join(ROOT, "scripts", "full-round.mjs"), "--skip-build"]);
}

// ------------------------------------------------------------------ 5 提交打标
if (failed) {
  console.error("\n❌ 前置步骤失败，停止发布（没有提交、没有部署）");
  process.exit(1);
}
run("5/8 提交", "git", ["add", "-A"]);
run("5/8 提交", "git", ["commit", "-m", `release: ${tag}`, "--no-verify"]);
if (!failed) {
  run("5/8 打标签", "git", ["tag", "-f", tag, "-m", `Softlore ${tag}`]);
  run("5/8 推送", "git", ["push", "origin", "main"]);
  run("5/8 推送标签", "git", ["push", "origin", tag, "--force"]);
}

// ------------------------------------------------------------------ 6 部署 Vercel
if (dryRun) {
  log("6/8 部署 Vercel");
  console.log("  [dry-run] npx vercel@68.0.0 deploy --prod --yes（不会真的部署）");
  steps.push({ name: "6/8 部署 Vercel", ok: true, skipped: true });
} else if (!failed) {
  log("6/8 部署 Vercel");
  const token = fs
    .readFileSync(path.join(process.env.USERPROFILE || process.env.HOME || "", ".dsh", "vercel-token.txt"), "utf8")
    .trim();

  // 本机连不上 api.vercel.com，必须先起本地代理；它是常驻进程，不能 spawnSync
  const proxy = spawn(
    process.execPath,
    [path.join(ROOT, "scripts", "local-connect-proxy.mjs"), "--port", "8899"],
    { cwd: ROOT, stdio: "ignore", detached: false },
  );
  const proxyReady = await waitForPort(8899, 20_000);
  console.log(`  本地代理 8899：${proxyReady ? "就绪" : "没起来（可能是已有代理在跑）"}`);

  const deploy = spawnSync(
    isWindows ? "npx.cmd" : "npx",
    ["--yes", "vercel@68.0.0", "deploy", "--prod", "--yes", "--token", token],
    {
      cwd: ROOT,
      stdio: "inherit",
      shell: isWindows,
      env: { ...process.env, HTTPS_PROXY: "http://127.0.0.1:8899", HTTP_PROXY: "http://127.0.0.1:8899" },
      timeout: 1_800_000,
    },
  );
  if (deploy.status !== 0) {
    failed = true;
    steps.push({ name: "6/8 部署 Vercel", ok: false });
  } else {
    steps.push({ name: "6/8 部署 Vercel", ok: true });
    const check = spawnSync(
      isWindows ? "curl.exe" : "curl",
      ["-s", "-o", isWindows ? "NUL" : "/dev/null", "-w", "%{http_code}", "--max-time", "40", "https://nai.pubowei.cn/"],
      { encoding: "utf8" },
    );
    const code = (check.stdout || "").trim();
    console.log(`  线上返回：${code}`);
    if (code !== "200") {
      failed = true;
      steps.push({ name: "6/8 线上探测", ok: false });
    }
  }
  try {
    proxy.kill();
  } catch {
    // 尽力而为
  }
}

// ------------------------------------------------------------------ 7 打包产物
if (dryRun) {
  log("7/8 打包产物");
  console.log("  [dry-run] 跳过 APK 与桌面端打包");
  steps.push({ name: "7/8 打包产物", ok: true, skipped: true });
} else if (!skipArtifacts) {
  run("7/8 打包 APK", process.execPath, [path.join(ROOT, "scripts", "build-android.mjs")], {
    env: { JAVA_HOME: "D:\\Program_Files2\\10_Programming\\Java\\jdk-21" },
  });
  run("7/8 打包桌面端", isWindows ? "npm.cmd" : "npm", ["run", "dist"], {
    cwd: path.join(ROOT, "desktop"),
    env: {
      ELECTRON_RUN_AS_NODE: "",
      ELECTRON_MIRROR: "https://npmmirror.com/mirrors/electron/",
      ELECTRON_BUILDER_BINARIES_MIRROR: "https://npmmirror.com/mirrors/electron-builder-binaries/",
    },
  });
} else {
  console.log("\n=== 7/8 打包产物（--skip-artifacts 跳过）===");
}

// ------------------------------------------------------------------ 8 发 Release
if (dryRun) {
  log("8/8 发布 Release");
  console.log("  [dry-run] 跳过 Release");
  steps.push({ name: "8/8 发布 Release", ok: true, skipped: true });
} else if (!failed) {
  run("8/8 发布 Release", process.execPath, [path.join(ROOT, "scripts", "publish-release.mjs"), "--tag", tag, "--apply"]);
}

// ------------------------------------------------------------------ 汇总
console.log("\n================ 发布结果 ================");
for (const step of steps) {
  console.log(`  ${step.ok ? (step.skipped ? "SKIP" : "PASS") : "FAIL"}  ${step.name}`);
}
if (failed) {
  console.error(`\n❌ ${tag} 没有发出去：请先修掉上面的 FAIL，再重跑同一条命令。`);
  process.exit(1);
}
console.log(
  dryRun
    ? `\n🧪 ${tag} 空跑通过（什么都没做，也没有部署）`
    : `\n✅ ${tag} 已发布：https://nai.pubowei.cn   Release: https://github.com/yichangxue/softlore/releases/tag/${tag}`,
);
