#!/usr/bin/env node
/**
 * 生成 app/styles/theme-legacy.css（浅色主题兼容层）。
 *
 * 背景：仓库里还有约 2100 处硬编码的 Tailwind 任意色值类（text-[#f4e8c1]、
 * border-[#534741] 之类）。逐个手改不现实，所以在 [data-theme="light"] 下用
 * [class~="..."] 属性选择器（语义等价于类选择器，但不用转义 # / [ / ]）把这些
 * 老色值统一桥接到主题变量。
 *
 * 只作用于浅色主题；深色主题保持原色，不做任何覆盖。
 * 新代码不要依赖这里：请直接用 app/globals.css 里的 .sl-* 类或 var(--xxx)。
 *
 * 用法：
 *   node scripts/gen-theme-legacy.mjs            # 重新扫描并生成
 *   node scripts/gen-theme-legacy.mjs --check    # 只检查是否有漂移（CI 用）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "app/styles/theme-legacy.css");
const SOURCE_DIRS = ["app", "components"];
const TOKEN_RE_SCAN =
  /(?<![A-Za-z0-9_-])((?:[a-z-]+:)*(?:bg|text|border|from|to|via|ring|placeholder|fill|stroke)-\[#[0-9a-fA-F]{3,8}\](?:\/[0-9]+)?)/g;

/* ---------------- 收集 token ---------------- */
function collectTokens() {
  const counts = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        walk(full);
      } else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) {
        const text = fs.readFileSync(full, "utf8");
        for (const match of text.matchAll(TOKEN_RE_SCAN)) {
          const token = match[1];
          counts.set(token, (counts.get(token) || 0) + 1);
        }
      }
    }
  };
  for (const dir of SOURCE_DIRS) walk(path.join(ROOT, dir));
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([token]) => token);
}

/* ---------------- 颜色工具 ---------------- */
const hexToRgb = (hex) => {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  h = h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};

const relLum = ([r, g, b]) => {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

const hueOf = ([r, g, b]) => {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return { hue: 0, sat: 0 };
  let hue;
  if (max === rn) hue = ((gn - bn) / d) % 6;
  else if (max === gn) hue = (bn - rn) / d + 2;
  else hue = (rn - gn) / d + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  return { hue, sat: max === 0 ? 0 : d / max };
};

const family = (hex) => {
  const rgb = hexToRgb(hex);
  const lum = relLum(rgb);
  const { hue, sat } = hueOf(rgb);
  if (sat < 0.16) return { fam: "neutral", lum };
  if (hue >= 25 && hue < 70) return { fam: "gold", lum };
  if (hue >= 300 || hue < 20) return { fam: "pink", lum };
  if (hue >= 240 && hue < 300) return { fam: "purple", lum };
  if (hue >= 185 && hue < 240) return { fam: "blue", lum };
  if (hue >= 70 && hue < 185) return { fam: "teal", lum };
  return { fam: "neutral", lum };
};

/* ---------------- 显式映射（优先于启发式） ---------------- */
const TEXT = {
  "f4e8c1": "--text", "eae6db": "--text", "f6daae": "--text", "f0e2b8": "--text",
  "e0cfa0": "--text", "d0d0d0": "--text", "ccc": "--text", "e9c08d": "--text",
  "c0a480": "--text-muted", "a18d6f": "--text-muted", "a08c6a": "--text-muted",
  "8a8a8a": "--text-soft", "888": "--text-soft", "9ca3af": "--text-soft",
  "8a7a6b": "--text-soft", "8a7660": "--text-soft", "8a7c6a": "--text-soft",
  "a8a095": "--text-soft", "7a6a52": "--text-soft", "8b7a5f": "--text-soft",
  "6b5b4f": "--text-soft", "534741": "--text-soft", "666": "--text-soft",
  "2a261f": "--accent-contrast", "1a1816": "--accent-contrast", "1a1714": "--accent-contrast",
  "d1a35c": "--accent-strong", "d39a59": "--accent-strong", "c08d59": "--accent-strong",
  "f9c86d": "--accent-strong", "f8d36a": "--accent-strong", "ffd475": "--accent-strong",
  "ffc107": "--accent-strong", "f9d77e": "--accent-strong", "f8b758": "--accent-strong",
  "8de9c0": "--success", "aef6da": "--success", "59d3a2": "--success", "7f9f6f": "--success",
  "56b3b4": "--success",
  "e08585": "--danger", "e57373": "--danger", "e98d8d": "--danger", "f6aeae": "--danger",
  "93c5fd": "--accent-2-strong", "8db4e9": "--accent-2-strong", "8dc0e9": "--accent-2-strong",
  "aec7f6": "--accent-2-strong", "aed6f6": "--accent-2-strong", "c4b5fd": "--accent-2-strong",
  "daaef6": "--accent-2-strong", "c093ff": "--accent-2-strong", "9a59d3": "--accent-2-strong",
  "8d59c0": "--accent-2-strong",
};

const BG = {
  "1a1816": "--surface-2", "1a1a1a": "--surface-2", "181818": "--surface-2",
  "191919": "--surface-2", "1f1f1f": "--surface-2", "1e1e1e": "--surface-2",
  "171717": "--surface-2", "121212": "--surface-2", "13100e": "--surface-2",
  "1a1613": "--surface-2", "1a1714": "--surface-2", "1a1915": "--surface-2",
  "1e1c1b": "--surface-2", "1f1c1a": "--surface-2", "1f1d1a": "--surface-2",
  "1f1d1b": "--surface-2", "232323": "--surface-2", "242424": "--surface-2",
  "1a1c1f": "--surface-2", "1c1a1f": "--surface-2", "252128": "--surface-2",
  "2a2725": "--surface-2", "2a2826": "--surface-2", "2a2522": "--surface-2",
  "2a231c": "--surface-2", "2a241d": "--surface-2", "2a261f": "--surface-2",
  "2a2825": "--surface-2", "282521": "--surface-2", "252220": "--surface-2",
  "252525": "--surface-2", "292929": "--surface-2", "2a2a2a": "--surface-2",
  "3a3230": "--surface-2", "3a3340": "--surface-2", "3a3633": "--surface-2",
  "42382f": "--surface-2", "403333": "--surface-2", "3a2a2a": "--surface-2",
  "333a40": "--surface-2", "334050": "--surface-2",
  "333": "--surface-hover", "333333": "--surface-hover", "3a3a3a": "--surface-hover",
  "3e3a3a": "--surface-hover", "4a4a4a": "--surface-hover", "534741": "--surface-hover",
  "342f25": "--surface-hover", "3a3835": "--surface-hover", "403a33": "--surface-hover",
  "f9c86d": "--accent", "f8d36a": "--accent", "ffd475": "--accent", "ffc107": "--accent",
  "d1a35c": "--accent", "ffd76a": "--accent", "f8b758": "--accent", "f9d77e": "--accent",
  "e9c08d": "--accent", "c0a480": "--accent", "d39a59": "--accent", "c08d59": "--accent",
  "f4e8c1": "--accent-soft", "f6daae": "--accent-soft", "e0cfa0": "--accent-soft",
  "c093ff": "--accent-2", "daaef6": "--accent-2", "9a59d3": "--accent-2",
  "8d59c0": "--accent-2", "c4b5fd": "--accent-2",
  "58f8b7": "--accent-3", "8de9c0": "--accent-3", "59d3a2": "--accent-3",
  "aef6da": "--accent-3", "56b3b4": "--accent-3", "378384": "--accent-3",
  "e08585": "--danger", "e57373": "--danger", "f85858": "--danger", "f6aeae": "--danger",
};

const BORDER = {
  "534741": "--border", "333333": "--border", "333": "--border", "3a3230": "--border",
  "2a2825": "--border", "403a33": "--border", "403333": "--border", "42382f": "--border",
  "3a3340": "--border", "333a40": "--border", "334050": "--border", "3a3633": "--border",
  "1a1816": "--border", "3a2a2a": "--border", "3a3a3a": "--border", "121212": "--border",
  "555555": "--border-strong", "666": "--border-strong", "606060": "--border-strong",
  "8a7660": "--border-strong", "6b5b4f": "--border-strong", "6b635d": "--border-strong",
  "f9c86d": "--border-accent", "f8d36a": "--border-accent", "ffd475": "--border-accent",
  "c0a480": "--border-accent", "a18d6f": "--border-accent", "e9c08d": "--border-accent",
  "d1a35c": "--border-accent", "d39a59": "--border-accent", "f4e8c1": "--border-accent",
  "f6daae": "--border-accent", "c08d59": "--border-accent",
  "33403a": "--accent-3", "56b3b4": "--accent-3", "378384": "--accent-3",
  "59d3a2": "--accent-3", "aef6da": "--accent-3",
  "e08585": "--danger",
  "c093ff": "--accent-2", "daaef6": "--accent-2", "9a59d3": "--accent-2",
  "8db4e9": "--accent-2",
};

const GRAD = {
  "1a1816": "--surface-2", "1a1a1a": "--surface-2", "1a1613": "--surface-2",
  "1a1c1f": "--surface-2", "1c1a1f": "--surface-2", "1f1c1a": "--surface-2",
  "1f1a1a": "--surface-2", "1e1c1b": "--surface-2", "1e1b19": "--surface-2",
  "1a1714": "--surface-2", "1a1510": "--surface-2", "232323": "--surface-2",
  "242424": "--surface-2", "252128": "--surface-2", "252220": "--surface-2",
  "252528": "--surface-2", "2a231c": "--surface-2", "2a261f": "--surface-2",
  "2a2725": "--surface-2", "2a2826": "--surface-2", "282521": "--surface-2",
  "282121": "--surface-2", "212821": "--surface-2", "1a1f1c": "--surface-2",
  "353230": "--surface-2", "342f25": "--surface-2", "534741": "--surface-2",
  "15120f": "--surface-2", "161316": "--surface-2", "141108": "--surface-2",
  "131a16": "--surface-2", "13161a": "--surface-2", "130e0e": "--surface-2",
  "0f0d0b": "--surface-2", "0e1310": "--surface-2", "0e1013": "--surface-2",
  "100e13": "--surface-2", "1e1e1e": "--surface-2", "2a2a2a": "--surface-2",
  "3a3a3a": "--surface-2", "2a2825": "--surface-2",
  "f9c86d": "--accent", "f8d36a": "--accent", "ffc107": "--accent",
  "ffd76a": "--accent", "f9d77e": "--accent", "d1a35c": "--accent",
  "f4e8c1": "--accent-soft", "f6daae": "--accent-soft", "e0cfa0": "--accent-soft",
  "f0e2b8": "--accent-soft", "c0a480": "--accent-soft", "8a7660": "--accent-soft",
};

/* ---------------- 启发式兜底 ---------------- */
const fallbackBg = ({ fam, lum }) => {
  switch (fam) {
    case "gold": return lum > 0.55 ? "var(--accent)" : "var(--surface-hover)";
    case "pink": return lum > 0.4 ? "var(--accent)" : "var(--danger)";
    case "purple": case "blue": return "var(--accent-2)";
    case "teal": return "var(--accent-3)";
    default: return lum > 0.5 ? "var(--surface)" : "var(--surface-2)";
  }
};

const fallbackText = ({ fam, lum }) => {
  switch (fam) {
    case "gold": return lum > 0.62 ? "var(--text)" : lum > 0.45 ? "var(--accent-strong)" : "var(--text-muted)";
    case "pink": return lum > 0.45 ? "var(--accent-strong)" : "var(--danger)";
    case "purple": case "blue": return "var(--accent-2-strong)";
    case "teal": return "var(--success)";
    default:
      if (lum > 0.6) return "var(--text)";
      if (lum > 0.16) return "var(--text-muted)";
      if (lum > 0.05) return "var(--text-soft)";
      return "var(--accent-contrast)";
  }
};

const fallbackBorder = ({ fam, lum }) => {
  switch (fam) {
    case "gold": return "var(--border-accent)";
    case "pink": return lum > 0.45 ? "var(--accent)" : "var(--danger)";
    case "purple": case "blue": return "var(--accent-2)";
    case "teal": return "var(--accent-3)";
    default: return lum > 0.32 ? "var(--border-strong)" : "var(--border)";
  }
};

const resolve = (prop, hex) => {
  const info = family(hex);
  if (prop === "bg") return BG[hex] || fallbackBg(info);
  if (prop === "text" || prop === "placeholder" || prop === "fill" || prop === "stroke") {
    return TEXT[hex] || fallbackText(info);
  }
  if (prop === "border") return BORDER[hex] || fallbackBorder(info);
  if (prop === "ring") return "--accent";
  return GRAD[hex] || (info.fam === "neutral" ? "--surface-2" : fallbackBg(info));
};

/* ---------------- 生成 ---------------- */
const TOKEN_RE = /^((?:[a-z-]+:)*)(bg|text|border|from|to|via|ring|placeholder|fill|stroke)-\[#([0-9a-fA-F]{3,8})\](?:\/([0-9]+))?$/;

const variantsToSelector = (variants) => {
  let prefix = "";
  const suffixes = [];
  for (const raw of variants.split(":").filter(Boolean)) {
    if (raw === "group-hover") prefix += ".group:hover ";
    else if (raw === "peer-hover") prefix += ".peer:hover ~ ";
    else if (raw === "hover") suffixes.push(":hover");
    else if (raw === "focus") suffixes.push(":focus");
    else if (raw === "focus-visible") suffixes.push(":focus-visible");
    else if (raw === "focus-within") suffixes.push(":focus-within");
    else if (raw === "active") suffixes.push(":active");
    else if (raw === "disabled") suffixes.push(":disabled");
    else return null; // 认不出的变体一律跳过，宁可不改也不要错改
  }
  return { prefix, suffix: suffixes.join("") };
};

const rule = (token) => {
  const m = TOKEN_RE.exec(token);
  if (!m) return null;
  const [, variants, prop, hex, alpha] = m;

  let value = resolve(prop, hex);
  if (value.startsWith("--")) value = `var(${value})`;
  if (alpha) value = `color-mix(in srgb, ${value} ${alpha}%, transparent)`;

  const variantResult = variantsToSelector(variants);
  if (!variantResult) return null;
  const suffix = variantResult.suffix + (prop === "placeholder" ? "::placeholder" : "");
  const sel = `${variantResult.prefix}[class~="${token}"]${suffix}`;

  if (prop === "from" || prop === "to" || prop === "via") {
    const varName = prop === "from" ? "--tw-gradient-from" : prop === "to" ? "--tw-gradient-to" : "--tw-gradient-via";
    return `  ${sel} {\n    ${varName}: ${value};\n  }`;
  }

  const cssProp =
    prop === "bg" ? "background-color"
      : prop === "text" || prop === "placeholder" ? "color"
        : prop === "border" ? "border-color"
          : prop === "ring" ? "--tw-ring-color"
            : prop === "fill" ? "fill"
              : "stroke";

  return `  ${sel} {\n    ${cssProp}: ${value};\n  }`;
};

const header = `/* =============================================================================
 * Softlore 浅色主题兼容层（由 scripts/gen-theme-legacy.mjs 生成，勿手改）
 * -----------------------------------------------------------------------------
 * 仓库里仍有大量硬编码的 Tailwind 任意色值类（如 text-[#f4e8c1]、border-[#534741]）。
 * 逐个手改不现实，这里用 [class~="..."] 属性选择器
 * （语义等价于类选择器，但不用转义 # / [ / ]）把这些老色值统一桥接到主题变量。
 *
 * - **不限定主题**：规则体只引用语义变量（--text / --border / --surface…），
 *   本身与具体配色无关，五套主题一次覆盖。早先这里包了一层 [data-theme="light"]，
 *   结果深色主题下老色值原样漏出（褐底 + 米黄字），是 bug 不是设计。
 * - 本文件未分层（unlayered），因此能压过 Tailwind 的 utilities 层。
 * - 新代码不要依赖这里：请直接用 app/globals.css 里的 .sl-* 类或 var(--xxx)。
 * - 重新生成：node scripts/gen-theme-legacy.mjs
 * ========================================================================== */

:root {
`;

const blocks = [];
const seen = new Set();
for (const token of collectTokens()) {
  if (seen.has(token)) continue;
  seen.add(token);
  const r = rule(token);
  if (r) blocks.push(r);
}
const css = header + blocks.join("\n\n") + "\n}\n";

if (process.argv.includes("--check")) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (current !== css) {
    console.error("app/styles/theme-legacy.css 与源文件不一致，请运行 node scripts/gen-theme-legacy.mjs");
    process.exit(1);
  }
  console.log("theme-legacy.css 已是最新");
} else {
  fs.writeFileSync(OUT, css, "utf8");
  console.log(`wrote ${blocks.length} rules -> ${path.relative(ROOT, OUT)}`);
}
