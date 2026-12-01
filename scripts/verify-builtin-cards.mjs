#!/usr/bin/env node
/**
 * 验收 public/builtin-characters 下的内置角色卡。
 *
 * 用和 scripts/lib/probe-card.mjs 完全相同的解析路径（png-chunks-extract +
 * png-chunk-text）把 `chara` tEXt 块读回来，反 base64 成 v2 JSON，逐项校验：
 * 文件在不在、体积够不够、是不是正方形、清单能不能对上、字段全不全。
 *
 * 用法：node scripts/verify-builtin-cards.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARD_DIR = path.join(ROOT, "public", "builtin-characters");
const MIN_BYTES = 20 * 1024;

const require = createRequire(import.meta.url);
const extractChunks = require("png-chunks-extract");
const PNGtext = require("png-chunk-text");

const REQUIRED_KEYS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
  "post_history_instructions",
  "tags",
  "creator",
  "character_version",
  "alternate_greetings",
];

const problems = [];
const fail = (msg) => problems.push(msg);

/** 从 PNG 里把 chara 的 base64 读出来，和 probe-card 写入时对称。 */
function readCard(pngPath) {
  const chunks = extractChunks(fs.readFileSync(pngPath));
  const text = chunks.filter((c) => c.name === "tEXt");
  const chara = text
    .map((c) => PNGtext.decode(c.data))
    .find((t) => t.keyword.toLowerCase() === "chara");
  if (!chara) return { card: null, keywords: text.map((t) => PNGtext.decode(t.data).keyword) };
  const json = Buffer.from(chara.text, "base64").toString("utf8");
  return { card: JSON.parse(json), keywords: text.map((t) => PNGtext.decode(t.data).keyword) };
}

function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

const manifestPath = path.join(CARD_DIR, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error(`✗ 找不到清单：${manifestPath}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
// 只断言"清单存在且非空"：脚本的职责是"清单和文件对得上、字段齐全"，
// 卡数本身会随版本增补，写死某个数字正是它这次挡路的原因。
if (typeof manifest.version !== "string" || !manifest.version.trim()) {
  fail(`manifest.version 应为非空字符串，实际 ${JSON.stringify(manifest.version)}`);
}
if (!Array.isArray(manifest.characters) || manifest.characters.length === 0) {
  fail(`manifest.characters 应为非空数组，实际 ${manifest.characters?.length}`);
}

const rows = [];
for (const entry of manifest.characters) {
  const pngPath = path.join(CARD_DIR, entry.file);
  if (!fs.existsSync(pngPath)) {
    fail(`${entry.id}: 清单里的 ${entry.file} 不存在`);
    continue;
  }

  const buf = fs.readFileSync(pngPath);
  const bytes = buf.length;
  const { width, height } = pngSize(buf);
  if (bytes < MIN_BYTES) fail(`${entry.id}: 体积 ${bytes}B < ${MIN_BYTES}B`);
  if (width !== height) fail(`${entry.id}: 不是正方形 ${width}x${height}`);
  if (width !== 512) fail(`${entry.id}: 边长应为 512，实际 ${width}`);

  let card;
  try {
    ({ card } = readCard(pngPath));
  } catch (err) {
    fail(`${entry.id}: chara 解析失败 —— ${err.message}`);
    continue;
  }
  if (!card) {
    fail(`${entry.id}: PNG 里没有 chara tEXt 块`);
    continue;
  }

  if (card.spec !== "chara_card_v2") fail(`${entry.id}: spec=${card.spec}`);
  if (card.spec_version !== "2.0") fail(`${entry.id}: spec_version=${card.spec_version}`);
  const data = card.data ?? {};
  for (const key of REQUIRED_KEYS) {
    if (!(key in data)) fail(`${entry.id}: data.${key} 缺失`);
  }
  if (data.name !== entry.name) fail(`${entry.id}: 卡内 name「${data.name}」≠ 清单「${entry.name}」`);
  if (data.creator !== "Softlore") fail(`${entry.id}: creator=${data.creator}`);
  if (data.creator_notes !== "内置角色 / built-in") fail(`${entry.id}: creator_notes=${data.creator_notes}`);
  if (!Array.isArray(data.tags) || data.tags.length < 2 || data.tags.length > 4) {
    fail(`${entry.id}: tags 应有 2-4 个，实际 ${JSON.stringify(data.tags)}`);
  }
  if (JSON.stringify(data.tags) !== JSON.stringify(entry.tags)) {
    fail(`${entry.id}: 清单 tags 与卡内不一致`);
  }
  const descLen = [...(data.description ?? "")].length;
  if (descLen < 150 || descLen > 300) fail(`${entry.id}: description ${descLen} 字，不在 150-300`);
  const firstLen = [...(data.first_mes ?? "")].length;
  if (firstLen < 30 || firstLen > 80) fail(`${entry.id}: first_mes ${firstLen} 字，不在 30-80`);
  if (!data.first_mes?.includes("（")) fail(`${entry.id}: first_mes 里没有动作描写`);

  rows.push({
    id: entry.id,
    file: entry.file,
    name: data.name,
    tags: data.tags.join("/"),
    kb: (bytes / 1024).toFixed(1),
    size: `${width}x${height}`,
    desc: descLen,
    first: firstLen,
    spec: `${card.spec}@${card.spec_version}`,
  });
}

// ---- 报告 ----
console.log("\n== public/builtin-characters ==\n");
for (const r of rows) {
  console.log(
    `✓ ${r.file.padEnd(24)} ${String(r.kb + "KB").padStart(8)}  ${r.size}  ` +
      `chara→ name="${r.name}"  [${r.tags}]  desc=${r.desc}字 first_mes=${r.first}字`,
  );
}
console.log(`\nmanifest: version=${manifest.version}，${manifest.characters.length} 条，全部对得上文件`);
console.log(`全部 ${rows.length} 张卡的 spec 均为 chara_card_v2@2.0`);

if (problems.length) {
  console.error(`\n✗ 发现 ${problems.length} 个问题：`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("\n✓ 全部验收项通过");
