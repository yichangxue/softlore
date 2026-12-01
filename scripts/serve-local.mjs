#!/usr/bin/env node
/**
 * 本地预览：起一个零依赖静态服务器，自动打开浏览器。
 *
 * 为什么不用 `npx serve`：
 * 1. 它需要联网拉包（离线就废了），而这个项目刻意做到"不依赖任何外部服务"；
 * 2. 静态导出每个路由是独立 HTML，必须把 `/character-cards` 映射到 `character-cards.html`，
 *    用 `serve -s` 会把深链全打回首页（这个坑踩过）。
 *
 * 用法：
 *   node scripts/serve-local.mjs            # 起服务并打开浏览器（产物不存在时会先提示）
 *   node scripts/serve-local.mjs --build    # 先 pnpm build 再起
 *   node scripts/serve-local.mjs --port 5000 --no-open
 */
import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "out");

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const port = Number(arg("port", process.env.PORT || 4173));
const shouldBuild = args.includes("--build");
const noOpen = args.includes("--no-open");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

if (shouldBuild || !fs.existsSync(path.join(OUT, "index.html"))) {
  console.log("== 构建静态产物 ==");
  const result = spawnSync("pnpm", ["build"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) {
    console.error("构建失败，先修好再预览。");
    process.exit(result.status ?? 1);
  }
}

/** 把 URL 路径映射到 out/ 里的真实文件：先试原样，再试 `.html`，最后试目录下的 index.html。 */
function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  const normalized = path.normalize(clean).replace(/^(\.\.[/\\])+/, "");
  const candidates = [
    path.join(OUT, normalized),
    path.join(OUT, `${normalized}.html`),
    path.join(OUT, normalized, "index.html"),
  ];
  for (const candidate of candidates) {
    if (candidate.startsWith(OUT) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

const server = createServer((req, res) => {
  const file = resolveFile(req.url || "/");

  if (!file) {
    const notFound = path.join(OUT, "404.html");
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : "404 Not Found");
    return;
  }

  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    // 开发预览不要缓存，改了立刻能看到
    "Cache-Control": "no-store",
  });
  fs.createReadStream(file).pipe(res);
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`端口 ${port} 已被占用，换一个：node scripts/serve-local.mjs --port 4174`);
    process.exit(1);
  }
  throw error;
});

server.listen(port, () => {
  const url = `http://localhost:${port}`;
  console.log(`\n  Softlore 本地预览：${url}\n`);
  console.log("  按 Ctrl+C 停止\n");

  if (noOpen) return;
  try {
    if (process.platform === "win32") execFileSync("cmd", ["/c", "start", "", url]);
    else if (process.platform === "darwin") execFileSync("open", [url]);
    else execFileSync("xdg-open", [url]);
  } catch {
    console.log("  （自动打开浏览器失败，手动访问上面的地址即可）");
  }
});
