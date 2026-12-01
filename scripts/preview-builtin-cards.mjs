#!/usr/bin/env node
/**
 * 把 public/builtin-characters 里的内置卡头像拼成一张总览图，方便一眼看完。
 *
 * 同样走 Edge headless 截图（仓库没装 sharp），把 5 张 512×512 按 256×256
 * 并排画进 1280×256 的画布。按钮：node scripts/preview-builtin-cards.mjs [outPath]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARD_DIR = path.join(ROOT, "public", "builtin-characters");
const OUT =
  process.argv[2] ?? "D:\\Users\\Public\\builtin-cards-preview.png";
const EDGE =
  process.env.SOFTLORE_EDGE ??
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const CELL = 256;
const manifest = JSON.parse(fs.readFileSync(path.join(CARD_DIR, "manifest.json"), "utf8"));
const width = CELL * manifest.characters.length;
const height = CELL;

const cells = manifest.characters
  .map((c) => {
    const file = path.join(CARD_DIR, c.file);
    if (!fs.existsSync(file)) throw new Error(`清单里的文件不存在：${c.file}`);
    const b64 = fs.readFileSync(file).toString("base64");
    return `<figure><img src="data:image/png;base64,${b64}" alt=""><figcaption>${c.name}</figcaption></figure>`;
  })
  .join("");

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:#0b0b10;overflow:hidden}
.strip{display:flex;width:${width}px;height:${height}px}
figure{margin:0;position:relative;width:${CELL}px;height:${CELL}px}
img{display:block;width:${CELL}px;height:${CELL}px}
figcaption{
  position:absolute;left:10px;top:10px;
  padding:2px 11px 3px;border-radius:999px;
  font:600 16px/1.55 "Microsoft YaHei","PingFang SC",sans-serif;
  color:#fff;letter-spacing:1.5px;
  background:rgba(8,8,14,.5);
  border:1px solid rgba(255,255,255,.16);
  text-shadow:0 1px 4px rgba(0,0,0,.6);
}
</style></head><body><div class="strip">${cells}</div></body></html>`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), "softlore-preview-"));
const htmlPath = path.join(work, "preview.html");
fs.writeFileSync(htmlPath, html, "utf8");
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const child = spawn(
  EDGE,
  [
    "--headless",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--allow-file-access-from-files",
    `--window-size=${width},${height}`,
    `--screenshot=${OUT}`,
    `--user-data-dir=${path.join(work, "profile")}`,
    pathToFileURL(htmlPath).href,
  ],
  { stdio: ["ignore", "pipe", "pipe"] },
);

child.on("close", async () => {
  for (let i = 0; i < 40; i += 1) {
    if (fs.existsSync(OUT) && fs.statSync(OUT).size > 0) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  fs.rmSync(work, { recursive: true, force: true });
  if (!fs.existsSync(OUT)) {
    console.error("Edge 没有产出总览图");
    process.exitCode = 1;
    return;
  }
  const b = fs.readFileSync(OUT);
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  console.log(`[preview] ${OUT} ${w}x${h} ${fs.statSync(OUT).size}B (${manifest.characters.length} 张)`);
});
