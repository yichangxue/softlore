#!/usr/bin/env node
/**
 * 把「名字占位镜像」推到镜像仓库，先占住 `softlore` 这个名字。
 *
 * 为什么需要：项目还在密集开发，正式镜像不该现在发布；但镜像名是先到先得的，
 * 被占之后再想用就得改名。所以先推一个 9 KB 的空壳，名字记在自己名下。
 *
 * 支持两家：
 *   ghcr.io        —— 用 GitHub PAT，需要 write:packages 作用域
 *   docker.io      —— 用 Docker Hub 用户名 + Access Token
 *
 * 用法：
 *   node scripts/publish-placeholder.mjs --registry ghcr --owner yichangxue            # 预演
 *   node scripts/publish-placeholder.mjs --registry ghcr --owner yichangxue --apply
 *
 *   node scripts/publish-placeholder.mjs --registry dockerhub --owner <用户名> --apply
 *
 * 认证：
 *   ghcr      读环境变量 GH_PAT（或 ~/.dsh/github-token.txt），要求有 write:packages
 *   dockerhub 读环境变量 DOCKER_USER / DOCKER_TOKEN
 *
 * 注意：本脚本**不打印、不落盘**任何凭据；docker login 走 --password-stdin。
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLACEHOLDER_DIR = path.join(ROOT, "docker", "placeholder");

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const registry = arg("registry");
const owner = arg("owner");
const apply = args.includes("--apply");
const tag = arg("tag", "placeholder");
const name = arg("name", "softlore");

if (!registry || !owner) {
  console.error("用法: node scripts/publish-placeholder.mjs --registry <ghcr|dockerhub> --owner <名字> [--apply]");
  process.exit(2);
}
if (!["ghcr", "dockerhub"].includes(registry)) {
  console.error(`不支持的 registry: ${registry}（只支持 ghcr / dockerhub）`);
  process.exit(2);
}

const image = registry === "ghcr" ? `ghcr.io/${owner}/${name}:${tag}` : `docker.io/${owner}/${name}:${tag}`;

/**
 * 这台机器的 Docker 只装在 WSL2 里，Windows 侧没有 docker.exe。
 * 所以：有 docker 就直接用；没有就走 `wsl -u root -- docker ...`，
 * 并把 docker/placeholder 的 Windows 路径换成 /mnt/d/... 的形式。
 */
const HAS_DOCKER = spawnSync("docker", ["--version"], { encoding: "utf8" }).status === 0;

function toWslPath(winPath) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(winPath);
  if (!m) return winPath;
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\\\/g, "/").replace(/\\/g, "/")}`;
}

function dockerCmd(commandArgs) {
  if (HAS_DOCKER) return { cmd: "docker", args: commandArgs };
  return { cmd: "wsl", args: ["-u", "root", "--", "docker", ...commandArgs] };
}

function dockerArgPath(p) {
  return HAS_DOCKER ? p : toWslPath(p);
}

function run(command, commandArgs, options = {}) {
  const printable = [command, ...commandArgs].join(" ");
  if (!apply) {
    console.log(`  [dry-run] ${printable}`);
    return "";
  }
  console.log(`  $ ${printable}`);
  return execFileSync(command, commandArgs, { cwd: ROOT, encoding: "utf8", stdio: options.stdio ?? "pipe", input: options.input }).trim();
}

/** 跑一条 docker 子命令（自动处理 WSL）。 */
function dockerDiy(subArgs, options = {}) {
  const { cmd, args } = dockerCmd(subArgs);
  const printable = [cmd, ...args].join(" ");
  if (!apply) {
    console.log(`  [dry-run] ${printable}`);
    return "";
  }
  console.log(`  $ ${printable}`);
  const result = spawnSync(cmd, args, { encoding: "utf8", input: options.input, cwd: ROOT });
  if (result.status !== 0 && !options.allowFail) {
    console.error(`  ✗ 失败：${(result.stderr || result.stdout || "").trim().slice(0, 400)}`);
    process.exit(1);
  }
  return (result.stdout || "").trim();
}

/** 从候选来源里取凭据，绝不回显。 */
function credentials() {
  if (registry === "ghcr") {
    const fromEnv = process.env.GH_PAT;
    const fromFile = path.join(os.homedir(), ".dsh", "github-token.txt");
    const token = fromEnv || (fs.existsSync(fromFile) ? fs.readFileSync(fromFile, "utf8").trim() : "");
    return { server: "ghcr.io", user: owner, token, hint: "需要 classic PAT 带 write:packages" };
  }
  return {
    server: "docker.io",
    user: process.env.DOCKER_USER || owner,
    token: process.env.DOCKER_TOKEN || "",
    hint: "需要 Docker Hub Access Token（Read & Write）",
  };
}

const creds = credentials();
console.log(`镜像: ${image}`);
console.log(`凭据: ${creds.token ? `已找到（长度 ${creds.token.length}，不显示）` : "未找到"}`);
console.log(`模式: ${apply ? "APPLY" : "DRY-RUN（不推任何东西）"}\n`);

if (!creds.token) {
  console.error(`❌ 没有找到凭据。${creds.hint}`);
  console.error(
    registry === "ghcr"
      ? "   做法：在 https://github.com/settings/tokens 给 PAT 勾上 write:packages, read:packages"
      : "   做法：在 https://hub.docker.com/settings/security 新建 Access Token，导出 DOCKER_TOKEN 与 DOCKER_USER",
  );
  process.exit(1);
}

// 1) 登录（密码走 stdin，不落命令行参数）
dockerDiy(["login", creds.server, "-u", creds.user, "--password-stdin"], { input: creds.token });
if (apply) console.log(`  ✔ 已登录 ${creds.server}`);

// 2) 构建占位镜像（Windows 走 WSL 时把路径翻译成 /mnt/d/...）
dockerDiy(["build", "-t", image, dockerArgPath(PLACEHOLDER_DIR)]);

// 3) 推送
dockerDiy(["push", image]);

if (apply) {
  console.log(`\n🎉 已推送：${image}`);
  console.log("   验证：");
  console.log(
    registry === "ghcr"
      ? `   docker manifest inspect ${image} >/dev/null && echo OK`
      : `   curl -s -o /dev/null -w '%{http_code}\\n' https://hub.docker.com/v2/repositories/${owner}/${name}/`,
  );
} else {
  console.log("\n以上为 dry-run。确认无误后加 --apply。");
}
