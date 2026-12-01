#!/usr/bin/env node
/**
 * 发布 GitHub Release 并上传 APK。
 *
 * 下载页固定指向：
 *   https://github.com/yichangxue/softlore/releases/latest/download/softlore-debug.apk
 * 所以**资产名必须固定**（默认 softlore-debug.apk），否则每次发版都要改前端代码。
 *
 * 用法：
 *   node scripts/publish-release.mjs --tag v0.2.0                       # 预演
 *   node scripts/publish-release.mjs --tag v0.2.0 --apply               # 真发
 *   node scripts/publish-release.mjs --tag v0.2.0 --apply --skip-apk    # 只建 release
 *
 * 凭据：~/.dsh/github-token.txt（classic PAT，repo 作用域），或环境变量 GH_PAT。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OWNER = process.env.RELEASE_OWNER || "yichangxue";
const REPO = process.env.RELEASE_REPO || "softlore";
const APK = path.join(ROOT, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const ASSET_NAME = "softlore-debug.apk";

/**
 * Windows 桌面端（Electron 便携版）。
 *
 * 文件名带版本号（`Softlore-0.5.0-portable.exe`），所以用 glob 找，避免每版都改脚本；
 * 但**上传到 release 的名字固定**为 `softlore-desktop.exe`，这样前端的
 * `releases/latest/download/softlore-desktop.exe` 永远有效。
 */
const DESKTOP_DIR = path.join(ROOT, "desktop", "dist");
const DESKTOP_ASSET_NAME = "softlore-desktop.exe";

function findDesktopExe() {
  if (!fs.existsSync(DESKTOP_DIR)) return null;
  const hit = fs
    .readdirSync(DESKTOP_DIR)
    .filter((name) => name.endsWith("-portable.exe"))
    .sort()
    .pop();
  return hit ? path.join(DESKTOP_DIR, hit) : null;
}

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const tag = arg("tag");
const apply = args.includes("--apply");
const skipApk = args.includes("--skip-apk");
const skipDesktop = args.includes("--skip-desktop");

if (!tag || !/^v\d+\.\d+\.\d+/.test(tag)) {
  console.error("用法: node scripts/publish-release.mjs --tag v0.2.0 [--apply] [--skip-apk]");
  process.exit(2);
}

function readToken() {
  if (process.env.GH_PAT) return process.env.GH_PAT.trim();
  const file = path.join(os.homedir(), ".dsh", "github-token.txt");
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  return "";
}

const token = readToken();
const api = `https://api.github.com/repos/${OWNER}/${REPO}`;
const headers = {
  Authorization: `Bearer ${token || "MISSING"}`,
  Accept: "application/vnd.github+json",
  "User-Agent": "softlore-release",
};

if (!token) {
  console.error("❌ 找不到 GitHub token（~/.dsh/github-token.txt 或 GH_PAT）");
  process.exit(1);
}

async function gh(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { ok: res.ok, status: res.status, body };
}

/** 从 CHANGELOG.md 里抠出这个版本那一节，作为 release 说明。 */
function notesFromChangelog(version) {
  const file = path.join(ROOT, "CHANGELOG.md");
  if (!fs.existsSync(file)) return `Release ${version}`;
  const text = fs.readFileSync(file, "utf8");
  const start = text.indexOf(`## v${version}`);
  if (start === -1) return `Release ${version}`;
  const next = text.indexOf("\n## ", start + 1);
  return text.slice(start, next === -1 ? undefined : next).trim();
}

async function main() {
  const version = tag.replace(/^v/, "");
  console.log(`仓库 : ${OWNER}/${REPO}`);
  console.log(`版本 : ${tag}`);
  console.log(`APK  : ${skipApk ? "（跳过上传）" : APK}`);
  console.log(`资产名: ${ASSET_NAME}`);
  const desktopExe = findDesktopExe();
  console.log(`桌面端: ${skipDesktop ? "（跳过上传）" : desktopExe || "（未找到，先跑 desktop 的打包）"}`);
  console.log(`模式 : ${apply ? "APPLY" : "DRY-RUN"}\n`);

  if (!skipApk && !fs.existsSync(APK)) {
    console.error("❌ 找不到 APK，先跑 `pnpm build && pnpm android:apk`");
    process.exit(1);
  }

  // 1) 本地 tag 是否存在（提示而已，不阻塞）
  console.log(`  说明来源: CHANGELOG.md 的 "## v${version}" 一节`);

  if (!apply) {
    console.log(`  [dry-run] POST ${api}/releases  { tag_name: "${tag}" }`);
    console.log(`  [dry-run] POST <upload_url>?name=${ASSET_NAME}`);
    if (!skipDesktop) console.log(`  [dry-run] POST <upload_url>?name=${DESKTOP_ASSET_NAME}`);
    console.log(`\n下载地址将是：`);
    console.log(`  https://github.com/${OWNER}/${REPO}/releases/latest/download/${ASSET_NAME}`);
    return;
  }

  // 2) 拿或建 release
  let release = await gh(`${api}/releases/tags/${tag}`);
  if (!release.ok) {
    const created = await gh(`${api}/releases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag_name: tag, name: tag, body: notesFromChangelog(version) }),
    });
    if (!created.ok) {
      console.error(`❌ 创建 release 失败 ${created.status}:`, JSON.stringify(created.body).slice(0, 300));
      process.exit(1);
    }
    release = created;
    console.log(`  ✔ 已创建 release ${tag}`);
  } else {
    console.log(`  • release ${tag} 已存在，复用它`);
  }

  if (skipApk) {
    console.log(`\n✅ ${release.body.html_url}`);
    return;
  }

  // 3) 同名资产先删掉（GitHub 不允许重名）
  const uploadBase = String(release.body.upload_url).replace(/\{.*\}$/, "");
  const assets = release.body.assets || [];
  const existing = assets.find((a) => a.name === ASSET_NAME);
  if (existing) {
    await gh(`${api}/releases/assets/${existing.id}`, { method: "DELETE" });
    console.log(`  • 已删除同名旧资产（id ${existing.id}）`);
  }

  // 4) 上传
  const buffer = fs.readFileSync(APK);
  console.log(`  • 上传 ${(buffer.length / 1024 / 1024).toFixed(1)} MB …`);
  const upload = await fetch(`${uploadBase}?name=${encodeURIComponent(ASSET_NAME)}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/octet-stream" },
    body: buffer,
  });
  if (!upload.ok) {
    console.error(`❌ 上传失败 ${upload.status}:`, (await upload.text()).slice(0, 300));
    process.exit(1);
  }
  const asset = await upload.json();
  console.log(`  ✔ 已上传（${(asset.size / 1024 / 1024).toFixed(1)} MB）`);

  // 5) 桌面端 exe（可选：没打包就跳过，不阻塞发版）
  let desktopAsset = null;
  if (!skipDesktop && desktopExe && fs.existsSync(desktopExe)) {
    const existingDesktop = assets.find((a) => a.name === DESKTOP_ASSET_NAME);
    if (existingDesktop) {
      await gh(`${api}/releases/assets/${existingDesktop.id}`, { method: "DELETE" });
      console.log(`  • 已删除同名旧桌面端资产（id ${existingDesktop.id}）`);
    }
    const desktopBuffer = fs.readFileSync(desktopExe);
    console.log(`  • 上传桌面端 ${path.basename(desktopExe)}（${(desktopBuffer.length / 1024 / 1024).toFixed(1)} MB）…`);
    const desktopUpload = await fetch(
      `${uploadBase}?name=${encodeURIComponent(DESKTOP_ASSET_NAME)}`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/octet-stream" },
        body: desktopBuffer,
      },
    );
    if (!desktopUpload.ok) {
      // 桌面端传失败不该让整个发版失败——APK 已经传上去了
      console.error(`  ⚠️ 桌面端上传失败 ${desktopUpload.status}:`, (await desktopUpload.text()).slice(0, 200));
    } else {
      desktopAsset = await desktopUpload.json();
      console.log(`  ✔ 桌面端已上传（${(desktopAsset.size / 1024 / 1024).toFixed(1)} MB）`);
    }
  }

  console.log(`\n✅ Release: ${release.body.html_url}`);
  console.log(`   下载地址: ${asset.browser_download_url}`);
  console.log(`   固定入口: https://github.com/${OWNER}/${REPO}/releases/latest/download/${ASSET_NAME}`);
  if (desktopAsset) {
    console.log(`   桌面端  : https://github.com/${OWNER}/${REPO}/releases/latest/download/${DESKTOP_ASSET_NAME}`);
  }
}

main().catch((error) => {
  console.error("失败:", error.message);
  process.exit(1);
});
