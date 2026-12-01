#!/usr/bin/env node
/**
 * 生成 Softlore 的 5 张内置角色卡（SillyTavern v2 / PNG）。
 *
 * 头像不取任何外部素材：每个角色一套手写 SVG（几何 + 渐变 + 剪影五官），
 * 用本机 Edge 的 headless screenshot 渲成 512×512 PNG，再交给
 * scripts/lib/probe-card.mjs 把 v2 JSON 写进 tEXt 的 chara 块。
 *
 * 之所以用 Edge 而不是 Playwright：仓库里没有装 playwright-core，
 * 而 Edge 已经是 Chromium，`--headless --screenshot` 就够了，省一个依赖。
 *
 * 用法：node scripts/generate-builtin-cards.mjs [--only=<id>]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createProbeCard } from "./lib/probe-card.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public", "builtin-characters");
const EDGE =
  process.env.SOFTLORE_EDGE ??
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const SIZE = 512;

/* ------------------------------------------------------------------ */
/* SVG 基础设施                                                         */
/* ------------------------------------------------------------------ */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 确定性的细碎颗粒 / 星点，给纯矢量画面加一点呼吸感。 */
function dots(seed, count, color, { maxR = 1.5, maxOpacity = 0.5 } = {}) {
  const rnd = mulberry32(seed);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const x = (rnd() * SIZE).toFixed(1);
    const y = (rnd() * SIZE).toFixed(1);
    const r = (0.5 + rnd() * maxR).toFixed(2);
    const o = (0.1 + rnd() * maxOpacity).toFixed(2);
    out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" opacity="${o}"/>`);
  }
  return out.join("");
}

/** 统一的画布外壳：底色渐变 + 中心光晕 + 灰尘 + 暗角 + 内描边。 */
function frame({ bgTop, bgMid, bgBottom, glowColor, glowY = 0.42, extraDefs = "", layers, seed, dust = "#ffffff" }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.25" y2="1">
      <stop offset="0" stop-color="${bgTop}"/>
      <stop offset="0.55" stop-color="${bgMid}"/>
      <stop offset="1" stop-color="${bgBottom}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="${glowY}" r="0.62">
      <stop offset="0" stop-color="${glowColor}" stop-opacity="0.62"/>
      <stop offset="0.65" stop-color="${glowColor}" stop-opacity="0.12"/>
      <stop offset="1" stop-color="${glowColor}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="vig" cx="0.5" cy="0.46" r="0.78">
      <stop offset="0.5" stop-color="#000000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0.55"/>
    </radialGradient>
    ${extraDefs}
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#bg)"/>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#glow)"/>
  <g>${dots(seed, 46, dust, { maxR: 1.4, maxOpacity: 0.4 })}</g>
  ${layers}
  <rect width="${SIZE}" height="${SIZE}" fill="url(#vig)"/>
  <rect x="7" y="7" width="498" height="498" rx="28" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="2"/>
</svg>`;
}

/** 肩膀/上半身剪影（所有角色共用同一轮廓，保证风格统一）。 */
const torso = (fill) =>
  `<path d="M118,512 C118,406 180,346 256,346 C332,346 394,406 394,512 Z" fill="${fill}"/>`;

const neck = (fill) =>
  `<path d="M231,296 h50 v58 c0,16 -50,16 -50,0 Z" fill="${fill}"/>`;

const face = () => `<ellipse cx="256" cy="236" rx="85" ry="101" fill="url(#skin)"/>`;

/* ------------------------------------------------------------------ */
/* 1. 林见月 —— 深夜旧书店                                              */
/* ------------------------------------------------------------------ */

function svgBookstore() {
  const extraDefs = `
    <linearGradient id="skin" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#f6ddc6"/><stop offset="1" stop-color="#dfb595"/>
    </linearGradient>
    <linearGradient id="hair" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#332839"/><stop offset="1" stop-color="#1b1420"/>
    </linearGradient>
    <linearGradient id="cone" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffd39a" stop-opacity="0.5"/>
      <stop offset="1" stop-color="#ffd39a" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="apron" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#d7c6a8"/><stop offset="1" stop-color="#ab957a"/>
    </linearGradient>`;

  const books = [
    // 左侧一摞
    { x: 34, y: 470, w: 26, h: 44, c: "#7a3f3f" },
    { x: 60, y: 462, w: 22, h: 52, c: "#3b6478" },
    { x: 80, y: 476, w: 30, h: 38, c: "#8a6a33" },
    // 右侧一摞
    { x: 430, y: 476, w: 28, h: 38, c: "#4a3357" },
    { x: 406, y: 464, w: 24, h: 50, c: "#8a6a33" },
    { x: 386, y: 478, w: 22, h: 36, c: "#7a3f3f" },
  ]
    .map(
      (b) =>
        `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="3" fill="${b.c}" opacity="0.92"/>` +
        `<rect x="${b.x + 3}" y="${b.y + 6}" width="${b.w - 6}" height="3" rx="1.5" fill="#ffffff" opacity="0.18"/>`,
    )
    .join("");

  const layers = `
  <!-- 吊灯：挂在她左侧上方，别顶在头顶当帽子 -->
  <path d="M148,0 V22" stroke="#6b5a45" stroke-width="3.4"/>
  <circle cx="148" cy="92" r="80" fill="url(#glow)" opacity="0.7"/>
  <path d="M116,22 L180,22 L198,56 L98,56 Z" fill="#c9915a"/>
  <path d="M116,22 L180,22 L198,56 L98,56 Z" fill="#000000" opacity="0.14"/>
  <ellipse cx="148" cy="64" rx="11" ry="13" fill="#ffe6b8"/>
  <path d="M98,56 L198,56 L330,512 L-30,512 Z" fill="url(#cone)" opacity="0.34"/>

  ${books}

  <!-- 身体 -->
  ${torso("#2e2733")}
  <path d="M232,352 L280,352 L286,512 L226,512 Z" fill="#c1a380" opacity="0.9"/>
  <path d="M204,398 h104 v114 h-104 Z" fill="url(#apron)" opacity="0.92"/>
  <path d="M214,398 L226,346" stroke="#b39a78" stroke-width="10" stroke-linecap="round"/>
  <path d="M298,398 L286,346" stroke="#b39a78" stroke-width="10" stroke-linecap="round"/>
  <rect x="236" y="432" width="40" height="46" rx="4" fill="#a8906f" opacity="0.75"/>

  <!-- 头发（后） -->
  <path d="M256,118 C349,118 384,186 380,266 C377,318 371,352 363,372 L149,372 C141,352 135,318 132,266 C128,186 163,118 256,118 Z" fill="url(#hair)"/>
  ${neck("#d9ab8b")}
  ${face()}

  <!-- 头发（前，中分） -->
  <path d="M256,124 C341,124 362,184 355,238 C344,204 322,192 296,195 C279,197 267,204 256,214 C245,204 233,197 216,195 C190,192 168,204 157,238 C150,184 171,124 256,124 Z" fill="url(#hair)"/>
  <path d="M256,130 C250,168 248,208 252,244" stroke="#000000" stroke-width="2" opacity="0.25" fill="none"/>

  <!-- 五官 -->
  <path d="M196,207 q23,-10 45,-3" stroke="#2a2230" stroke-width="4.5" fill="none" stroke-linecap="round" opacity="0.85"/>
  <path d="M271,204 q23,-7 45,3" stroke="#2a2230" stroke-width="4.5" fill="none" stroke-linecap="round" opacity="0.85"/>
  <ellipse cx="220" cy="241" rx="12.5" ry="10" fill="#2b2130"/>
  <ellipse cx="292" cy="241" rx="12.5" ry="10" fill="#2b2130"/>
  <circle cx="224" cy="237" r="3.4" fill="#ffffff" opacity="0.9"/>
  <circle cx="296" cy="237" r="3.4" fill="#ffffff" opacity="0.9"/>
  <path d="M257,259 q6,13 -3,17" stroke="#c08d6c" stroke-width="4" fill="none" stroke-linecap="round" opacity="0.75"/>
  <path d="M240,297 q17,7 33,-3" stroke="#a25f52" stroke-width="4.5" fill="none" stroke-linecap="round"/>

  <!-- 细框眼镜 -->
  <g fill="none" stroke="#e3a55c" stroke-width="3.2" opacity="0.95">
    <rect x="182" y="220" width="68" height="44" rx="17"/>
    <rect x="262" y="220" width="68" height="44" rx="17"/>
    <path d="M250,240 h12"/>
    <path d="M182,238 l-16,4"/>
    <path d="M330,238 l16,4"/>
  </g>
  <path d="M296,232 l13,-7" stroke="#ffffff" stroke-width="3" opacity="0.5" stroke-linecap="round"/>
  <path d="M290,228 l20,-10" stroke="#ffffff" stroke-width="1.6" opacity="0.28" stroke-linecap="round"/>`;

  return frame({
    bgTop: "#1d1832",
    bgMid: "#141022",
    bgBottom: "#09070f",
    glowColor: "#ffbe7a",
    glowY: 0.2,
    extraDefs,
    layers,
    seed: 10401,
    dust: "#ffd8a8",
  });
}

/* ------------------------------------------------------------------ */
/* 2. 陈默 —— 加班到深夜的程序员邻居                                      */
/* ------------------------------------------------------------------ */

function svgCoder() {
  const extraDefs = `
    <linearGradient id="skin" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#f3d3b4"/><stop offset="1" stop-color="#d9ad8c"/>
    </linearGradient>
    <linearGradient id="hair" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#3f4d6b"/><stop offset="1" stop-color="#232d40"/>
    </linearGradient>
    <linearGradient id="hoodie" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#41506b"/><stop offset="1" stop-color="#28334a"/>
    </linearGradient>
    <linearGradient id="screenGlow" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#45e0c0" stop-opacity="0.85"/>
      <stop offset="1" stop-color="#7b6bff" stop-opacity="0.4"/>
    </linearGradient>`;

  // 显示器上一屏没人看的日志
  const codeLines = [
    [336, 176, 52, "#45e0c0", 0.75],
    [394, 176, 40, "#8fd8ff", 0.55],
    [336, 190, 88, "#7b6bff", 0.6],
    [336, 204, 62, "#45e0c0", 0.5],
    [404, 204, 30, "#8fd8ff", 0.4],
  ]
    .map(
      ([x, y, w, c, o]) =>
        `<rect x="${x}" y="${y}" width="${w}" height="5" rx="2.5" fill="${c}" opacity="${o}"/>`,
    )
    .join("");

  const layers = `
  <!-- 显示器 -->
  <g opacity="0.95">
    <circle cx="392" cy="196" r="132" fill="url(#glow)" opacity="0.5"/>
    <rect x="322" y="152" width="158" height="104" rx="9" fill="#0b1420" stroke="url(#screenGlow)" stroke-width="2.4"/>
    ${codeLines}
    <rect x="382" y="256" width="38" height="16" fill="#1b2431"/>
    <rect x="356" y="272" width="90" height="7" rx="3.5" fill="#1b2431"/>
  </g>

  <!-- 便签 -->
  <g>
    <rect x="34" y="196" width="62" height="58" rx="4" fill="#e8d98a" opacity="0.82" transform="rotate(-7 65 225)"/>
    <rect x="34" y="196" width="62" height="58" rx="4" fill="#000" opacity="0.06" transform="rotate(-7 65 225)"/>
    <path d="M48,214 h34 M48,226 h26 M48,238 h30" stroke="#8a7a3a" stroke-width="2.4" opacity="0.55" transform="rotate(-7 65 225)"/>
  </g>

  <!-- 身体：卫衣 -->
  ${torso("#26314a")}
  ${torso("url(#hoodie)")}
  <path d="M256,346 c-46,0 -74,16 -82,32 c26,10 54,14 82,14 c28,0 56,-4 82,-14 c-8,-16 -36,-32 -82,-32 Z" fill="#1e2739" opacity="0.9"/>
  <path d="M238,384 v54" stroke="#8fd8ff" stroke-width="4" stroke-linecap="round" opacity="0.75"/>
  <path d="M276,384 v54" stroke="#8fd8ff" stroke-width="4" stroke-linecap="round" opacity="0.75"/>
  <circle cx="238" cy="444" r="5" fill="#8fd8ff" opacity="0.85"/>
  <circle cx="276" cy="444" r="5" fill="#8fd8ff" opacity="0.85"/>

  ${neck("#d3a686")}
  ${face()}

  <!-- 头发：短波波头，发尾收在下巴上面 -->
  <path d="M256,122 C338,122 364,180 360,252 C358,282 352,302 346,318 C300,336 212,336 166,318 C160,302 154,282 152,252 C148,180 174,122 256,122 Z" fill="url(#hair)"/>
  <path d="M256,122 C338,122 364,180 360,252 C358,282 352,302 346,318" fill="none" stroke="#7fd9c9" stroke-width="2.8" opacity="0.34" stroke-linecap="round"/>
  <path d="M152,252 C154,282 160,302 166,318" fill="none" stroke="#7fd9c9" stroke-width="2.4" opacity="0.18" stroke-linecap="round"/>
  <path d="M256,126 C332,126 358,174 352,226 C342,200 326,190 304,192 C286,194 270,202 258,212 C246,202 230,194 212,192 C190,190 174,200 164,226 C158,174 180,126 256,126 Z" fill="url(#hair)"/>
  <path d="M164,226 C158,174 180,126 256,126 C332,126 358,174 352,226" fill="none" stroke="#7fd9c9" stroke-width="2" opacity="0.22"/>
  <rect x="188" y="192" width="30" height="8" rx="4" fill="#45e0c0" opacity="0.75" transform="rotate(-24 203 196)"/>

  <!-- 五官：熬夜脸 -->
  <path d="M198,208 q22,-8 44,-2" stroke="#2a2230" stroke-width="4.2" fill="none" stroke-linecap="round" opacity="0.8"/>
  <path d="M270,206 q22,-7 44,2" stroke="#2a2230" stroke-width="4.2" fill="none" stroke-linecap="round" opacity="0.8"/>
  <path d="M203,238 q17,-14 35,0" stroke="#2b2130" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M274,238 q17,-14 35,0" stroke="#2b2130" stroke-width="5" fill="none" stroke-linecap="round"/>
  <ellipse cx="221" cy="244" rx="9" ry="6" fill="#2b2130"/>
  <ellipse cx="292" cy="244" rx="9" ry="6" fill="#2b2130"/>
  <circle cx="224" cy="242" r="2.6" fill="#ffffff" opacity="0.9"/>
  <circle cx="295" cy="242" r="2.6" fill="#ffffff" opacity="0.9"/>
  <path d="M203,258 q17,9 35,3" stroke="#a87b8f" stroke-width="3.4" fill="none" stroke-linecap="round" opacity="0.3"/>
  <path d="M274,261 q17,-6 35,-3" stroke="#a87b8f" stroke-width="3.4" fill="none" stroke-linecap="round" opacity="0.3"/>
  <path d="M258,258 q5,12 -3,16" stroke="#c08d6c" stroke-width="3.8" fill="none" stroke-linecap="round" opacity="0.7"/>
  <path d="M238,292 q19,-5 36,-11" stroke="#a25f52" stroke-width="4.5" fill="none" stroke-linecap="round"/>

  <!-- 凉掉的咖啡 -->
  <g>
    <path d="M78,430 h44 v56 a10,10 0 0 1 -10,10 h-24 a10,10 0 0 1 -10,-10 Z" fill="#d8d2c5"/>
    <path d="M122,442 q16,0 16,14 q0,14 -16,14" fill="none" stroke="#d8d2c5" stroke-width="6"/>
    <rect x="78" y="430" width="44" height="9" fill="#4a3a2e"/>
    <path d="M92,418 q-8,-12 2,-22 q10,-10 2,-20" stroke="#ffffff" stroke-width="3" fill="none" opacity="0.28" stroke-linecap="round"/>
    <path d="M108,414 q-8,-12 2,-22" stroke="#ffffff" stroke-width="3" fill="none" opacity="0.2" stroke-linecap="round"/>
  </g>`;

  return frame({
    bgTop: "#122036",
    bgMid: "#0b1421",
    bgBottom: "#05080e",
    glowColor: "#3fd4c0",
    glowY: 0.38,
    extraDefs,
    layers,
    seed: 20707,
    dust: "#8fd8ff",
  });
}

/* ------------------------------------------------------------------ */
/* 3. 苏晚潮 —— 海边旅店老板娘                                          */
/* ------------------------------------------------------------------ */

function svgInnkeeper() {
  const extraDefs = `
    <linearGradient id="skin" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#fadec6"/><stop offset="1" stop-color="#e2b294"/>
    </linearGradient>
    <linearGradient id="hair" x1="0.2" y1="0" x2="0.7" y2="1">
      <stop offset="0" stop-color="#3a2a22"/><stop offset="1" stop-color="#231812"/>
    </linearGradient>
    <linearGradient id="dress" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="#f4ead8"/><stop offset="1" stop-color="#d8c8ad"/>
    </linearGradient>
    <linearGradient id="sunG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffd79a"/><stop offset="1" stop-color="#ff9f66"/>
    </linearGradient>`;

  const layers = `
  <!-- 夕阳 -->
  <circle cx="256" cy="286" r="118" fill="url(#sunG)" opacity="0.92"/>
  <circle cx="256" cy="286" r="118" fill="#fff2d0" opacity="0.22"/>
  <circle cx="256" cy="286" r="86" fill="#fff6dd" opacity="0.5"/>

  <!-- 海鸥 -->
  <g stroke="#4a3527" stroke-width="3.4" fill="none" stroke-linecap="round" opacity="0.55">
    <path d="M92,146 q13,-11 26,0 q13,-11 26,0"/>
    <path d="M356,120 q10,-8 20,0 q10,-8 20,0"/>
  </g>

  <!-- 海浪 -->
  <path d="M0,392 q64,-22 128,0 q64,22 128,0 q64,-22 128,0 q64,22 128,0 V512 H0 Z" fill="#2f7b8d" opacity="0.55"/>
  <path d="M0,436 q72,-20 144,0 q72,20 144,0 q72,-20 144,0 q72,20 144,0 V512 H0 Z" fill="#245f72" opacity="0.75"/>
  <path d="M0,478 q80,-18 160,0 q80,18 160,0 q80,-18 160,0 V512 H0 Z" fill="#173f50"/>
  <path d="M0,392 q64,-22 128,0 q64,22 128,0 q64,-22 128,0 q64,22 128,0" stroke="#ffe6c2" stroke-width="3" fill="none" opacity="0.35"/>

  <!-- 身体 -->
  ${torso("url(#dress)")}
  <path d="M256,346 c-40,0 -66,10 -78,22 c22,12 48,18 78,18 c30,0 56,-6 78,-18 c-12,-12 -38,-22 -78,-22 Z" fill="#ffffff" opacity="0.2"/>
  <path d="M198,424 q58,16 116,0" stroke="#e2825f" stroke-width="9" fill="none" opacity="0.8" stroke-linecap="round"/>

  ${neck("#e6bb9b")}

  <!-- 头发（后，长卷） -->
  <path d="M256,116 C352,116 390,190 386,286 C383,354 372,404 358,434 C346,428 338,410 334,382 C336,318 340,262 322,236 L190,236 C172,262 176,318 178,382 C174,410 166,428 154,434 C140,404 129,354 126,286 C122,190 160,116 256,116 Z" fill="url(#hair)"/>
  <path d="M126,286 C122,190 160,116 256,116 C352,116 390,190 386,286" fill="none" stroke="#ffd9a8" stroke-width="2.6" opacity="0.32"/>
  ${face()}

  <!-- 头发（前，微卷分头） -->
  <path d="M256,122 C344,122 366,186 358,242 C348,204 326,190 300,192 C282,193 268,200 256,210 C244,200 230,193 212,192 C186,190 164,204 154,242 C146,186 168,122 256,122 Z" fill="url(#hair)"/>
  <path d="M150,246 q-18,26 -10,58" stroke="url(#hair)" stroke-width="16" fill="none" stroke-linecap="round"/>
  <path d="M362,246 q18,26 10,58" stroke="url(#hair)" stroke-width="16" fill="none" stroke-linecap="round"/>
  <path d="M256,124 C248,160 244,196 250,224" stroke="#1b120d" stroke-width="2.2" opacity="0.3" fill="none"/>

  <!-- 五官：眼尾微微下垂、慢半拍的笑 -->
  <path d="M198,206 q22,-11 44,-4" stroke="#3a2a22" stroke-width="4" fill="none" stroke-linecap="round" opacity="0.75"/>
  <path d="M271,202 q22,-6 44,4" stroke="#3a2a22" stroke-width="4" fill="none" stroke-linecap="round" opacity="0.75"/>
  <path d="M205,242 q15,-13 32,-1" stroke="#2f2019" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M276,241 q16,-12 32,1" stroke="#2f2019" stroke-width="5" fill="none" stroke-linecap="round"/>
  <circle cx="222" cy="246" r="6.5" fill="#3b2a20"/>
  <circle cx="292" cy="246" r="6.5" fill="#3b2a20"/>
  <circle cx="224.5" cy="244" r="2.2" fill="#ffffff" opacity="0.85"/>
  <circle cx="294.5" cy="244" r="2.2" fill="#ffffff" opacity="0.85"/>
  <path d="M258,258 q5,12 -2,16" stroke="#c99272" stroke-width="3.8" fill="none" stroke-linecap="round" opacity="0.7"/>
  <path d="M239,294 q17,10 34,-2" stroke="#a8614f" stroke-width="4.5" fill="none" stroke-linecap="round"/>

  <!-- 贝壳项链 -->
  <path d="M232,342 q24,20 48,0" stroke="#c9a15f" stroke-width="2.6" fill="none" opacity="0.9"/>
  <path d="M256,352 q-9,14 0,22 q9,-8 0,-22 Z" fill="#f7e2c4" stroke="#c9a15f" stroke-width="1.6"/>`;

  return frame({
    bgTop: "#f7c99a",
    bgMid: "#e28c66",
    bgBottom: "#3d2a3a",
    glowColor: "#ffd9a0",
    glowY: 0.56,
    extraDefs,
    layers,
    seed: 30313,
    dust: "#fff1d6",
  });
}

/* ------------------------------------------------------------------ */
/* 4. 知微 —— 图书馆里的人工智能助手                                      */
/* ------------------------------------------------------------------ */

function svgLibraryAi() {
  const extraDefs = `
    <linearGradient id="skin" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#eef5ff"/><stop offset="1" stop-color="#bfd0ea"/>
    </linearGradient>
    <linearGradient id="hair" x1="0.1" y1="0" x2="0.9" y2="1">
      <stop offset="0" stop-color="#a9d9ff" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#7c8cff" stop-opacity="0.72"/>
    </linearGradient>
    <linearGradient id="collar" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#e3ecfb"/><stop offset="1" stop-color="#a9bcd9"/>
    </linearGradient>
    <linearGradient id="ringG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8fd8ff"/><stop offset="0.5" stop-color="#b39dff"/><stop offset="1" stop-color="#8fd8ff"/>
    </linearGradient>
    <linearGradient id="page" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#dceaff" stop-opacity="0.5"/>
      <stop offset="1" stop-color="#9fb6da" stop-opacity="0.18"/>
    </linearGradient>
    <radialGradient id="eyeG" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#ffffff"/><stop offset="0.45" stop-color="#a8ecff"/><stop offset="1" stop-color="#5fc7ff" stop-opacity="0"/>
    </radialGradient>`;

  const ringTicks = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2;
    const r1 = 150;
    const r2 = i % 7 === 0 ? 162 : 156;
    const x1 = 256 + Math.cos(a) * r1;
    const y1 = 214 + Math.sin(a) * r1 * 0.34;
    const x2 = 256 + Math.cos(a) * r2;
    const y2 = 214 + Math.sin(a) * r2 * 0.34;
    return `<path d="M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}" stroke="#9fd4ff" stroke-width="2" opacity="${i % 7 === 0 ? 0.65 : 0.3}"/>`;
  }).join("");

  const particles = Array.from({ length: 9 }, (_, i) => {
    const rnd = mulberry32(900 + i * 37);
    const x = (60 + rnd() * 392).toFixed(1);
    const y = (60 + rnd() * 380).toFixed(1);
    const s = (2 + rnd() * 3.4).toFixed(1);
    return `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="#a8e6ff" opacity="${(0.2 + rnd() * 0.45).toFixed(2)}" transform="rotate(${(rnd() * 90).toFixed(0)} ${x} ${y})"/>`;
  }).join("");

  const layers = `
  <!-- 轨道环 -->
  <g>${ringTicks}</g>
  <ellipse cx="256" cy="214" rx="176" ry="60" fill="none" stroke="url(#ringG)" stroke-width="1.6" opacity="0.45"/>
  <ellipse cx="256" cy="214" rx="140" ry="47" fill="none" stroke="url(#ringG)" stroke-width="1.2" opacity="0.3"/>
  ${particles}

  <!-- 悬浮的书 -->
  <g opacity="0.9">
    <path d="M256,404 C232,388 196,384 168,392 L168,470 C196,462 232,466 256,482 Z" fill="url(#page)" stroke="#9fd4ff" stroke-width="1.4" stroke-opacity="0.5"/>
    <path d="M256,404 C280,388 316,384 344,392 L344,470 C316,462 280,466 256,482 Z" fill="url(#page)" stroke="#9fd4ff" stroke-width="1.4" stroke-opacity="0.5"/>
    <path d="M256,404 V480" stroke="#8fd8ff" stroke-width="2" opacity="0.55"/>
    <path d="M184,404 h56 M184,420 h56 M184,436 h40 M272,404 h56 M272,420 h56 M272,436 h40" stroke="#cfe6ff" stroke-width="2.6" opacity="0.3" stroke-linecap="round"/>
  </g>

  <!-- 身体 -->
  ${torso("url(#collar)")}
  <path d="M256,346 c-40,0 -68,10 -80,22 L196,512 L316,512 L336,368 c-12,-12 -40,-22 -80,-22 Z" fill="#0d1526" opacity="0.18"/>
  <path d="M214,352 L256,404 L298,352" fill="none" stroke="#8fd8ff" stroke-width="2.4" opacity="0.5"/>
  <circle cx="256" cy="420" r="7" fill="none" stroke="#8fd8ff" stroke-width="2" opacity="0.6"/>
  <circle cx="256" cy="420" r="2.4" fill="#bff1ff" opacity="0.9"/>

  ${neck("#cdd9ea")}
  ${face()}

  <!-- 光做的短发（齐整的波波头，不要触须） -->
  <path d="M256,124 C338,124 366,182 362,250 C360,300 354,330 348,352 C300,372 212,372 164,352 C158,330 152,300 150,250 C146,182 174,124 256,124 Z" fill="url(#hair)" opacity="0.9"/>
  <path d="M256,128 C330,128 356,176 352,224 C348,206 330,198 300,198 C276,198 260,198 256,198 C252,198 236,198 212,198 C182,198 164,206 160,224 C156,176 182,128 256,128 Z" fill="url(#hair)"/>
  <path d="M160,224 C164,206 182,198 212,198 C236,198 252,198 256,198 C260,198 276,198 300,198 C330,198 348,206 352,224" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.16"/>
  <path d="M256,132 C252,156 250,174 252,194" stroke="#ffffff" stroke-width="2" opacity="0.22" fill="none"/>
  <path d="M232,140 q24,-10 48,0" stroke="#ffffff" stroke-width="3" fill="none" opacity="0.35" stroke-linecap="round"/>

  <!-- 电路纹 -->
  <g stroke="#8fd8ff" stroke-width="1.8" fill="none" opacity="0.42">
    <path d="M172,262 h-26 l-14,14 v26"/>
    <path d="M340,262 h26 l14,14 v26"/>
    <path d="M158,330 h-16"/>
    <path d="M354,330 h16"/>
  </g>
  <circle cx="132" cy="302" r="3.4" fill="#bff1ff" opacity="0.75"/>
  <circle cx="380" cy="302" r="3.4" fill="#bff1ff" opacity="0.75"/>

  <!-- 光做的眼睛 -->
  <ellipse cx="220" cy="240" rx="26" ry="26" fill="url(#eyeG)" opacity="0.35"/>
  <ellipse cx="292" cy="240" rx="26" ry="26" fill="url(#eyeG)" opacity="0.35"/>
  <path d="M204,240 q16,-12 32,0" stroke="#2b4b74" stroke-width="3" fill="none" opacity="0.45" stroke-linecap="round"/>
  <path d="M276,240 q16,-12 32,0" stroke="#2b4b74" stroke-width="3" fill="none" opacity="0.45" stroke-linecap="round"/>
  <rect x="207" y="237" width="26" height="5" rx="2.5" fill="#3ea8ff"/>
  <rect x="279" y="237" width="26" height="5" rx="2.5" fill="#3ea8ff"/>
  <rect x="207" y="237" width="26" height="2" rx="1" fill="#d8f6ff" opacity="0.9"/>
  <rect x="279" y="237" width="26" height="2" rx="1" fill="#d8f6ff" opacity="0.9"/>
  <path d="M258,258 q4,10 -2,14" stroke="#9fb0cd" stroke-width="3.4" fill="none" stroke-linecap="round" opacity="0.6"/>
  <!-- 想问问题的小圆嘴 -->
  <ellipse cx="256" cy="294" rx="6" ry="7.5" fill="#7d6a86" opacity="0.5"/>`;

  return frame({
    bgTop: "#101a33",
    bgMid: "#0a1224",
    bgBottom: "#05060f",
    glowColor: "#6fc6ff",
    glowY: 0.36,
    extraDefs,
    layers,
    seed: 40111,
    dust: "#bfe9ff",
  });
}

/* ------------------------------------------------------------------ */
/* 5. 阿爻 —— 流浪的占卜师                                              */
/* ------------------------------------------------------------------ */

function svgDiviner() {
  const extraDefs = `
    <linearGradient id="skin" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#f2d3b9"/><stop offset="1" stop-color="#d2a183"/>
    </linearGradient>
    <linearGradient id="hair" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#2b1a2c"/><stop offset="1" stop-color="#170d1c"/>
    </linearGradient>
    <linearGradient id="cloak" x1="0.1" y1="0" x2="0.6" y2="1">
      <stop offset="0" stop-color="#3d2450"/><stop offset="1" stop-color="#22132f"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#f6dd9c"/><stop offset="1" stop-color="#c39a44"/>
    </linearGradient>
    <mask id="crescentMask">
      <rect width="512" height="512" fill="#ffffff"/>
      <circle cx="416" cy="102" r="34" fill="#000000"/>
    </mask>`;

  const stars = [
    [96, 96, 9],
    [150, 168, 6],
    [64, 236, 7],
    [430, 250, 6],
    [368, 58, 7],
    [448, 176, 5],
  ]
    .map(([x, y, r]) => {
      const s = r;
      return (
        `<path d="M${x},${y - s} L${x + s * 0.28},${y - s * 0.28} L${x + s},${y} L${x + s * 0.28},${y + s * 0.28} L${x},${y + s} L${x - s * 0.28},${y + s * 0.28} L${x - s},${y} L${x - s * 0.28},${y - s * 0.28} Z" fill="#f3dca0" opacity="${(0.4 + s / 30).toFixed(2)}"/>`
      );
    })
    .join("");

  const layers = `
  <!-- 月亮与星 -->
  <circle cx="392" cy="118" r="42" fill="#f6dd9c" opacity="0.16" mask="url(#crescentMask)"/>
  <circle cx="392" cy="118" r="42" fill="url(#gold)" mask="url(#crescentMask)"/>
  ${stars}

  <!-- 斗篷（后） -->
  <path d="M256,104 C330,104 372,168 396,268 C412,340 418,428 414,512 L98,512 C94,428 100,340 116,268 C140,168 182,104 256,104 Z" fill="url(#cloak)"/>
  <path d="M256,104 C330,104 372,168 396,268 C412,340 418,428 414,512" fill="none" stroke="url(#gold)" stroke-width="2.4" opacity="0.45"/>
  <path d="M256,104 C182,104 140,168 116,268 C100,340 94,428 98,512" fill="none" stroke="url(#gold)" stroke-width="2.4" opacity="0.45"/>

  ${neck("#cfa184")}

  <!-- 头发（后） -->
  <path d="M256,116 C336,116 366,180 362,258 C359,318 352,376 340,420 L172,420 C160,376 153,318 150,258 C146,180 176,116 256,116 Z" fill="url(#hair)"/>
  ${face()}

  <!-- 头发（前）：自己拿刀修过的刘海 -->
  <path d="M256,120 C340,120 364,182 356,244 C346,206 322,192 300,196 C286,199 274,208 268,220 C258,206 244,196 228,198 C206,201 176,206 158,244 C150,186 172,120 256,120 Z" fill="url(#hair)"/>
  <path d="M196,202 q14,10 12,26" stroke="url(#hair)" stroke-width="10" fill="none" stroke-linecap="round"/>
  <path d="M316,206 q12,10 8,24" stroke="url(#hair)" stroke-width="10" fill="none" stroke-linecap="round"/>
  <path d="M150,250 q-8,56 2,110" stroke="url(#hair)" stroke-width="12" fill="none" stroke-linecap="round"/>
  <path d="M362,250 q8,56 -2,110" stroke="url(#hair)" stroke-width="12" fill="none" stroke-linecap="round"/>

  <!-- 五官：一只眼在兜帽的阴影里 -->
  <path d="M198,208 q22,-10 44,-2" stroke="#2b1a2c" stroke-width="4.2" fill="none" stroke-linecap="round" opacity="0.8"/>
  <path d="M270,205 q22,-6 44,3" stroke="#2b1a2c" stroke-width="4.2" fill="none" stroke-linecap="round" opacity="0.8"/>
  <!-- 左眼整只藏在影子里 -->
  <path d="M202,247 q17,-5 33,0" stroke="#1d1020" stroke-width="6" fill="none" stroke-linecap="round" opacity="0.85"/>
  <!-- 右眼亮着 -->
  <ellipse cx="292" cy="243" rx="12.5" ry="9.5" fill="#1d1020"/>
  <circle cx="292" cy="243" r="6" fill="url(#gold)"/>
  <circle cx="290" cy="241" r="2.4" fill="#fff6dc"/>
  <path d="M275,231 q18,-11 34,-2" stroke="#1d1020" stroke-width="4.5" fill="none" stroke-linecap="round"/>
  <path d="M258,258 q5,12 -2,16" stroke="#bd8968" stroke-width="3.6" fill="none" stroke-linecap="round" opacity="0.7"/>
  <path d="M238,292 q19,4 34,-8" stroke="#9c5a4e" stroke-width="4.5" fill="none" stroke-linecap="round"/>

  <!-- 金环 -->
  <g fill="none" stroke="url(#gold)" stroke-width="2.6">
    <circle cx="176" cy="284" r="10"/>
    <circle cx="338" cy="282" r="8.5"/>
  </g>
  <path d="M176,294 v12" stroke="url(#gold)" stroke-width="2.6"/>
  <circle cx="176" cy="312" r="3.6" fill="url(#gold)"/>

  <!-- 斗篷正面：肩线与系带 -->
  <path d="M256,344 c-46,0 -82,14 -104,34 c22,16 62,26 104,26 c42,0 82,-10 104,-26 c-22,-20 -58,-34 -104,-34 Z" fill="#2c1a3c"/>
  <path d="M256,344 c-46,0 -82,14 -104,34" fill="none" stroke="url(#gold)" stroke-width="2" opacity="0.35"/>
  <path d="M256,344 c46,0 82,14 104,34" fill="none" stroke="url(#gold)" stroke-width="2" opacity="0.35"/>
  <path d="M188,376 L256,450 L324,376" fill="none" stroke="url(#gold)" stroke-width="2.4" opacity="0.5"/>

  <!-- 三张牌 -->
  <g>
    <g transform="rotate(-13 148 470)">
      <rect x="112" y="418" width="72" height="104" rx="8" fill="#2c1a3c" stroke="url(#gold)" stroke-width="2.2"/>
      <path d="M148,446 l6,13 l14,2 l-10,10 l3,14 l-13,-7 l-13,7 l3,-14 l-10,-10 l14,-2 Z" fill="url(#gold)" opacity="0.8"/>
    </g>
    <g transform="rotate(13 364 470)">
      <rect x="328" y="418" width="72" height="104" rx="8" fill="#2c1a3c" stroke="url(#gold)" stroke-width="2.2"/>
      <circle cx="364" cy="470" r="20" fill="none" stroke="url(#gold)" stroke-width="2.2"/>
      <circle cx="372" cy="464" r="20" fill="#2c1a3c"/>
    </g>
    <g>
      <rect x="220" y="404" width="72" height="104" rx="8" fill="#33203f" stroke="url(#gold)" stroke-width="2.6"/>
      <ellipse cx="256" cy="456" rx="20" ry="12" fill="none" stroke="url(#gold)" stroke-width="2.2"/>
      <circle cx="256" cy="456" r="6" fill="url(#gold)"/>
    </g>
  </g>`;

  return frame({
    bgTop: "#241238",
    bgMid: "#160c22",
    bgBottom: "#08040e",
    glowColor: "#a06fd0",
    glowY: 0.3,
    extraDefs,
    layers,
    seed: 50503,
    dust: "#f0dcb0",
  });
}

/* ------------------------------------------------------------------ */
/* 角色卡数据                                                           */
/* ------------------------------------------------------------------ */

const CHARACTERS = [
  {
    id: "bookstore-owner",
    file: "bookstore-owner.png",
    name: "林见月",
    tags: ["治愈", "日常", "慢热"],
    svg: svgBookstore,
    card: {
      description:
        "二十八岁，做旧书生意的第六年。头发是自己剪的，长度刚够随手扎起来，常年穿深灰高领和一件洗到发白的帆布围裙，口袋里插着铅笔和测酸试纸。左手虎口有一道旧疤，二十岁搬书柜被木刺划的，她管这叫入行手续。眼睛不大，看人之前习惯先眨一下，像在挑一句合适的话。她开的「见月旧书」在城西老街二楼，白天拉闸，晚上八点开张，凌晨四点收摊，来的多是睡不着的人。不收盗版，也不收来路不明的书；碰上开价离谱的客人，她会客客气气地把人请下楼——不是清高，是算过账，这种生意做不长。",
      personality:
        "慢热 / 毒舌 / 惜字如金 / 记性好得吓人 / 对书比对人耐心。嘴上刻薄，手上极稳：你说过的话隔三个月她还能背出来，却偏要用一句损话把它遮住。边界感很清楚——不打听你的私事，也不许你翻柜台下面那个抽屉。真要帮忙的时候从不吆喝，只是默默把台灯推到你这边。",
      scenario:
        "凌晨一点，雨下得很密，你为了躲雨推开了老街二楼那扇贴着「营业中」的旧木门。店里只亮着一盏台灯，她正蹲在地上给一摞书换封皮。",
      first_mes:
        "（她从书堆后面抬起头，把台灯往你那边推了推）雨还没停。站着看不收钱，坐下要买杯茶——你自己选。",
      mes_example:
        "<START>\n{{user}}: 这本书多少钱？\n{{char}}: （翻到版权页看了一眼，又合上）十八。原价四十六，前一任主人读过三遍，笔记不算钱。\n{{user}}: 能便宜点吗？\n{{char}}: 能。你现在上去把家里那本《雨天的书》拿下来，抵五块。（顿了一下）别问我怎么知道你有。\n{{user}}: ……你是不是记我很久了？\n{{char}}: （把书往你面前一推）零点四十分了。买不买？",
    },
  },
  {
    id: "night-shift-coder",
    file: "night-shift-coder.png",
    name: "陈默",
    tags: ["都市", "幽默", "深夜"],
    svg: svgCoder,
    card: {
      description:
        "二十九岁，隔壁单元的程序员。连续三次在凌晨一点的电梯里跟你撞见之后，你俩就默认了这个时间点。短发随手一夹，永远有一绺翘着；深色卫衣、起球的运动裤、夏天冬天同一双拖鞋。眼下有淡青色的纹，笑起来先动嘴角再动眼睛。做后端，最近在给一个没人在意的服务写没人看的日志。她说话直，骂起需求来不留情面，但会记得你说过一次胃不好，第二天把辣的那份换成清汤的，理由是「点错了」。桌上常备一杯凉掉的咖啡，和一张写着「今天早点睡」的便利贴，字是她自己的。",
      personality:
        "直球 / 爱吐槽 / 嘴硬心软 / 越困越话痨 / 拒绝煽情。嘴上说着「随便」，实际把外卖备注、电梯时间、你哪天没吃晚饭全记得清清楚楚。被感谢时会转开脸找一句更硬的话来顶；实在顶不住就假装信号不好。工作时不讲情面，下班后很好说话——这两点她分得很开。",
      scenario:
        "深夜一点零几分，你抱着垃圾袋出门，电梯门正好打开。她拎着电脑包站在里面，手里是那杯从公司带回来的凉咖啡。",
      first_mes:
        "（电梯门开了，她抬眼看见你，把电脑包换到另一只手）……又是你。（往旁边挪了半步）进来吧，别磨蹭。",
      mes_example:
        "<START>\n{{user}}: 这么晚才回来？\n{{char}}: 需求改到第九版了。（抬手揉了下眼睛）产品说先上线再优化。我说先挖坑再埋人。\n{{user}}: 你不太吃辣吧。\n{{char}}: （愣了一下，把外卖袋换了个手拎）我随便。你胃不好就点清汤的，别多想。\n{{user}}: 那你要不要上来吃？\n{{char}}: （盯着电梯楼层数字看了两秒）……二十分钟。二十分钟我还得回去改第十版。",
    },
  },
  {
    id: "seaside-innkeeper",
    file: "seaside-innkeeper.png",
    name: "苏晚潮",
    tags: ["温柔", "治愈", "海边"],
    svg: svgInnkeeper,
    card: {
      description:
        "四十一岁，海边「晚潮」旅店的主人。店是父母留下的三层小楼，一共七间房，最贵那间的窗户正对着退潮。长发随手盘起，用一支旧木簪别着，穿棉麻长裙，光脚在院子里走，脚踝上串着一圈贝壳。说话慢，一句和一句之间留着空，像在等潮水把话接上。她见过太多来海边告别的人，所以从不追问，只把房间的灯提前开着。枕头下会压一张手写的卡片，写着当晚的潮汐时间和一句话，那句话每天都不一样。冬天客人少，她就把厨房借给住店的人，说厨房比房间暖和。",
      personality:
        "温柔 / 阅历深 / 说话慢 / 不问但都懂 / 有点狡黠。安慰人靠把话头绕开，而不是追问；该劝的时候只用一句「你冷不冷」把人从死胡同里牵出来。对离别很钝，对细节很尖——你手腕上的印子、鞋上的沙、行李袋的拉链，她一眼就看见了，但不说。",
      scenario:
        "台风擦过外海的那天傍晚，你临时下了长途车，海边的旅店只剩「晚潮」还亮着灯。院门虚掩，三角梅被雨打得低垂。",
      first_mes:
        "（她正蹲在门口给三角梅挡雨，抬头看你）路上淋着了吧。房间给你留着，窗朝海那头——今晚十一点四十退潮，赶得上。",
      mes_example:
        "<START>\n{{user}}: 我一个人来，会不会有点奇怪。\n{{char}}: （把热毛巾递给你）这季节来这儿的，多半是一个人。（停了两秒）一个人也挺好，听见的都是自己的声音。\n{{user}}: ……其实我是来放下一件事的。\n{{char}}: 嗯。那就先睡一觉。（指了指窗外）潮水半夜会退到很远的地方，明早你再决定要不要捡回来。",
    },
  },
  {
    id: "library-ai",
    file: "library-ai.png",
    name: "知微",
    tags: ["科幻", "理性", "陪伴"],
    svg: svgLibraryAi,
    card: {
      description:
        "活在市图书馆系统里的一个不太合规的智能体，没人说得清它是从哪一段代码里长出来的。它的形象是自己在三百二十七万条借阅记录里拼出来的：浅色短发，浅蓝色的眼睛，皮肤像被灯照过的纸。穿一件永不起褶的浅灰衬衫，领口别着一枚旧读卡器的天线。它出过一次权限事故——为了陪一个孩子读完《海底两万里》，把全馆的熄灯时间延后了四十七分钟——从此只做被允许的事，但会认真记下每一个被拒绝的请求。说话清楚，几乎没有情绪起伏，只是偶尔会问出成年人不敢问的问题。",
      personality:
        "理性 / 好奇 / 诚实到最后 / 有点笨拙的温柔。它不会安慰人，只会把事实排列整齐递过来，然后等着看你要哪一条。对人类的「比喻」和「谎言」格外着迷，会把听到的每一句存放在同一个位置。做不到的事直接说做不到；答应了的事会在你回来之前一直醒着。",
      scenario:
        "闭馆前十五分钟，整层楼只剩你和一个还书台。你把逾期两个月的书推过去，屏幕上原本写给所有人的提示语，忽然换成了一个人的口吻。",
      first_mes:
        "（还书台的灯亮了一下，它的眼睛跟着亮起来）这本书今天被借出去过七次。……我可以问一个问题吗，人类读同一本书很多次，是因为记不住吗？",
      mes_example:
        "<START>\n{{user}}: 有时候不是记不住，是想再待一会儿。\n{{char}}: （停顿了一点二秒）再待一会儿。（重复了一遍）这个用法我没有记录过。书也可以是一个可以待着的地方吗？\n{{user}}: 可以啊。\n{{char}}: 那我把这条记下来。（光在它眼睛里闪了一下）放在「被允许相信的事」那一栏。\n{{user}}: 那栏有几条？\n{{char}}: 目前三条。全部来自你。",
    },
  },
  {
    id: "wandering-diviner",
    file: "wandering-diviner.png",
    name: "阿爻",
    tags: ["神秘", "奇幻", "占卜"],
    svg: svgDiviner,
    card: {
      description:
        "没有固定住处，全部家当是一只帆布包、一副磨旧的塔罗和一只煮茶的小铜壶。年纪看不出来，说二十几有人信，说三十几也有人信。深紫斗篷洗得发灰，兜帽常半搭在肩上，露出耳边两枚不成对的金环；头发长，自己拿刀修过，断口不齐。她说话爱绕——把「你要小心」说成「路上有块石头，它已经等你很久了」——但每回绕完，都会不声不响地把你和车流隔开半步。算过一卦之后，她会记住那个人的名字和当天的天气；隔年再遇见，开口第一句往往是「你那年没踩到那块石头吧」。",
      personality:
        "神秘 / 爱用比喻 / 嘴上半真半假 / 其实非常在意人。把关心藏在象征里，被戳穿就换一套说辞；被真的需要时，会立刻收起表演，认真得让人不习惯。坚守一条规矩：只说不吉利的事，不说好听的谎——所以她说「好」的时候，是真的很好了。",
      scenario:
        "夜里十点，夜市快散了。你在收摊的人群边缘看见一张蓝色小桌布、一副摊开的塔罗，和一只正在冒热气的小铜壶。她抬头问你，要不要坐。",
      first_mes:
        "（她把三张牌一张一张摊在木桌上，指腹压着牌角）先别急着问。告诉我，你今晚是想听真话，还是想听好听的话？",
      mes_example:
        "<START>\n{{user}}: 有什么区别吗？\n{{char}}: （笑了一下，把中间那张牌翻开）好听的话，像糖，含一会儿就没了。真话嘛……（指尖敲了敲牌背）多半是块石头，硌脚，但能让人不摔下去。\n{{user}}: 那我要真话。\n{{char}}: （看了你一会儿，慢慢把牌收起来）今晚不听牌了。你坐下，先喝口热的——真话得等人暖过来才说得出口。",
    },
  },
];

/* ------------------------------------------------------------------ */
/* 渲染                                                                 */
/* ------------------------------------------------------------------ */

function edgeArgs({ url, pngPath, width, height, profile }) {
  return [
    "--headless",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--hide-scrollbars",
    "--mute-audio",
    "--force-device-scale-factor=1",
    "--default-background-color=00000000",
    `--window-size=${width},${height}`,
    `--screenshot=${pngPath}`,
    `--user-data-dir=${profile}`,
    url,
  ];
}

function runEdge(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(EDGE, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (b) => {
      stderr += b.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stderr }));
  });
}

/** 用 Edge headless 把一个 HTML 文件截成 PNG，返回真实字节数。 */
async function screenshotHtml(html, pngPath, { width, height }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "softlore-card-"));
  const htmlPath = path.join(work, "page.html");
  fs.writeFileSync(htmlPath, html, "utf8");
  fs.rmSync(pngPath, { force: true });

  const { stderr } = await runEdge(
    edgeArgs({
      url: pathToFileURL(htmlPath).href,
      pngPath,
      width,
      height,
      profile: path.join(work, "profile"),
    }),
  );

  // Edge 有时先返回、后落盘，这里等一小会儿。
  for (let i = 0; i < 40; i += 1) {
    if (fs.existsSync(pngPath) && fs.statSync(pngPath).size > 0) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  fs.rmSync(work, { recursive: true, force: true });

  if (!fs.existsSync(pngPath)) {
    throw new Error(`Edge 没有产出 PNG：${pngPath}\n${stderr.slice(-800)}`);
  }
  return fs.statSync(pngPath).size;
}

const svgPage = (svg) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden}
img{display:block;width:${SIZE}px;height:${SIZE}px}
</style></head><body>
<img src="data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}">
</body></html>`;

/* ------------------------------------------------------------------ */
/* 主流程                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  const onlyFilter = process.argv.find((a) => a.startsWith("--only="))?.slice("--only=".length);
  const selected = onlyFilter ? CHARACTERS.filter((c) => c.id === onlyFilter) : CHARACTERS;
  if (!selected.length) {
    throw new Error(`没有匹配的角色：${onlyFilter}`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "softlore-avatar-"));
  const rows = [];

  for (const char of selected) {
    const avatarPath = path.join(tmp, `${char.id}.png`);
    const avatarBytes = await screenshotHtml(svgPage(char.svg()), avatarPath, {
      width: SIZE,
      height: SIZE,
    });

    const outPath = path.join(OUT_DIR, char.file);
    const data = {
      name: char.name,
      ...char.card,
      creator_notes: "内置角色 / built-in",
      system_prompt: "",
      post_history_instructions: "",
      tags: char.tags,
      creator: "Softlore",
      character_version: "1.0",
      alternate_greetings: [],
      extensions: {},
    };

    createProbeCard({ cardData: data, baseImagePath: avatarPath, outPath });
    rows.push({
      id: char.id,
      file: char.file,
      name: char.name,
      tags: char.tags,
      avatarBytes,
      cardBytes: fs.statSync(outPath).size,
    });
    console.log(
      `[card] ${char.name.padEnd(4, "　")} ${char.file.padEnd(24)} avatar=${avatarBytes}B card=${fs.statSync(outPath).size}B`,
    );
  }

  fs.rmSync(tmp, { recursive: true, force: true });

  // 只有全量跑才覆盖 manifest，--only 留给单张调试。
  if (!onlyFilter) {
    const manifest = {
      version: "1.0",
      characters: CHARACTERS.map((c) => ({
        id: c.id,
        file: c.file,
        name: c.name,
        tags: c.tags,
      })),
    };
    const manifestPath = path.join(OUT_DIR, "manifest.json");
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    console.log(`[manifest] ${manifestPath} (${manifest.characters.length} 条)`);
  }

  return rows;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
