#!/usr/bin/env node
/**
 * 校验内置角色卡：每张 PNG 必须是合法图片，且**真的带 `chara` 字段**（v2 角色卡规范）。
 *
 * 为什么值得单独一个脚本：内置卡是随包发布的静态资源，坏了的表现为"角色卡页空着"或
 * "导入了但人设是空的"，很难从界面看出来。这里直接读 PNG 的 chunk，把名字打出来。
 *
 * 用法：node scripts/verify-builtin-cards.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(ROOT, "public", "builtin-characters");
const MANIFEST = path.join(DIR, "manifest.json");

const failures = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

if (!fs.existsSync(MANIFEST)) {
  console.error("找不到 manifest.json：", MANIFEST);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
const entries = manifest.characters ?? [];
record("manifest 至少有 1 张卡", entries.length > 0, `${entries.length} 张`);

/** 从 PNG 里抠出所有 tEXt chunk，返回 { keyword: text }。 */
function readTextChunks(buffer) {
  const out = {};
  let offset = 8; // 跳过 PNG 签名
  let width = 0;
  let height = 0;

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    }
    if (type === "tEXt") {
      const zero = data.indexOf(0);
      const keyword = data.toString("latin1", 0, zero);
      out[keyword] = data.toString("latin1", zero + 1);
    }
    if (type === "IEND") break;
    offset += 12 + length;
  }
  return { chunks: out, width, height };
}

for (const entry of entries) {
  const file = path.join(DIR, entry.file);
  if (!fs.existsSync(file)) {
    record(`${entry.name} 的资源存在`, false, entry.file);
    continue;
  }

  const buffer = fs.readFileSync(file);
  const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const sizeKb = Math.round(buffer.length / 1024);
  const { chunks, width, height } = readTextChunks(buffer);

  record(`${entry.name} 是合法 PNG`, isPng, `${width}x${height}, ${sizeKb} KB`);
  record(`${entry.name} 尺寸足够`, width >= 256 && height >= 256, `${width}x${height}`);

  if (!chunks.chara) {
    record(`${entry.name} 带 chara 字段`, false);
    continue;
  }

  try {
    const card = JSON.parse(Buffer.from(chunks.chara, "base64").toString("utf8"));
    const data = card.data ?? {};
    record(`${entry.name} 卡内名字匹配`, data.name === entry.name, `${data.name} vs ${entry.name}`);
    record(`${entry.name} 人设有内容`, (data.description ?? "").length > 50, `${(data.description ?? "").length} 字`);
    record(`${entry.name} 有开场白`, (data.first_mes ?? "").length > 10, `${(data.first_mes ?? "").length} 字`);
    record(`${entry.name} 是 v2 规范`, card.spec === "chara_card_v2", card.spec);
  } catch (error) {
    record(`${entry.name} chara 可解析`, false, error.message);
  }
}

console.log(failures.length === 0 ? "\nBUILTIN CARDS OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
