#!/usr/bin/env node
/**
 * 主题截图验收：浅色（首页 / 角色卡 / 聊天）+ 深色（角色卡）。
 *
 * 为什么要单独一条：主题是纯视觉改动，单测和 tsc 都看不出来。这里真开浏览器、
 * 真等内置角色播种完成，再按 data-theme 分别截图，出问题（比如浅色下正文变成
 * 奶油色看不清）能一眼看出来。
 *
 * 用法：
 *   node scripts/verify-theme.mjs                 # 自己起静态服务
 *   BASE=http://localhost:3157 node scripts/verify-theme.mjs   # 用已经在跑的服务
 *
 * playwright-core 不在 package.json 里（只在本地验证用），解析顺序：
 *   PLAYWRIGHT_CORE_PATH → 仓库 node_modules → D:\Users\Public\sl-tools\node_modules
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { waitForServer } from "./lib/wait-for-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = process.env.SHOTS_DIR || "D:\\Users\\Public";
const PORT = Number(process.env.PORT || 3157);
const BASE = process.env.BASE || `http://localhost:${PORT}`;
const SEED_TIMEOUT_MS = Number(process.env.SEED_TIMEOUT_MS || 60_000);
// 首屏有一段 3s 的 LoadingTransition 全屏动画，等它彻底退场再截图
const SPLASH_SETTLE_MS = Number(process.env.SPLASH_SETTLE_MS || 9000);

const BROWSER_CANDIDATES = [
  process.env.BROWSER_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

const MODULE_CANDIDATES = [
  process.env.PLAYWRIGHT_CORE_PATH,
  path.join(ROOT, "node_modules"),
  "D:\\Users\\Public\\sl-tools\\node_modules",
].filter(Boolean);

const executablePath = BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error("找不到可用的 Chromium 浏览器；请设置 BROWSER_PATH。");
  process.exit(2);
}

function loadPlaywrightCore() {
  for (const dir of MODULE_CANDIDATES) {
    try {
      const req = createRequire(path.join(dir, "noop.js"));
      return req("playwright-core");
    } catch {
      // 试下一个
    }
  }
  console.error(
    "缺少 playwright-core。装一下：npm install --no-save --prefix D:\\Users\\Public\\sl-tools playwright-core",
  );
  process.exit(2);
}

const { chromium } = loadPlaywrightCore();

/* ---------------- 静态服务（不依赖 `serve`） ---------------- */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".icns": "application/octet-stream",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".apk": "application/vnd.android.package-archive",
  ".webmanifest": "application/manifest+json",
};

/** Next 的静态导出里 /character 实际是 character.html，这里复刻 `serve` 的解析规则。 */
function resolveFile(rootDir, urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  const candidates = clean.endsWith("/")
    ? [path.join(rootDir, clean, "index.html")]
    : [
        path.join(rootDir, clean),
        `${path.join(rootDir, clean)}.html`,
        path.join(rootDir, clean, "index.html"),
      ];

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!resolved.startsWith(path.resolve(rootDir))) continue; // 防目录穿越
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }
  return null;
}

function startStaticServer(rootDir, port) {
  const server = http.createServer((req, res) => {
    const file = resolveFile(rootDir, req.url || "/");
    if (!file) {
      const notFound = path.join(rootDir, "404.html");
      if (fs.existsSync(notFound)) {
        res.writeHead(404, { "Content-Type": MIME[".html"] });
        res.end(fs.readFileSync(notFound));
      } else {
        res.writeHead(404).end("not found");
      }
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve({ url: `http://localhost:${port}`, close: () => server.close() }));
  });
}

/* ---------------- 截图流程 ---------------- */
const failures = [];
const shots = [];
const record = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const INIT_SCRIPT = (theme) => {
  try {
    localStorage.setItem("language", "zh");
    localStorage.setItem("isLoggedIn", "true");
    localStorage.setItem("loginMode", "guest");
    localStorage.setItem("username", "主题验收");
    localStorage.setItem("narratium_tour_completed", "true");
    localStorage.setItem("narratium_character_tour_completed", "true");
    localStorage.setItem("softlore_theme", theme);
  } catch {
    // 沙箱 iframe
  }
};

/** 等角色卡真的出现（首次访问会自动播种 5 张内置卡，IndexedDB 写入需要时间）。 */
async function waitForCards(page, timeoutMs = SEED_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const count = await page.evaluate(
      () => document.querySelectorAll('a[href^="/character?id="]').length,
    );
    if (count > 0) return count;
    await page.waitForTimeout(1000);
  }
  return 0;
}

const server = process.env.BASE ? null : await startStaticServer(path.join(ROOT, "out"), PORT);
const browser = await chromium.launch({ executablePath, headless: true });

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await waitForServer(BASE);

  const shoot = async (page, file) => {
    const target = path.join(OUT_DIR, file);
    await page.screenshot({ path: target });
    shots.push(target);
    console.log(`SHOT  ${target}`);
  };

  const openContext = async (theme) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      locale: "zh-CN",
    });
    await context.addInitScript(INIT_SCRIPT, theme);
    // 外网请求（版本检查、GA 之类）跟截图无关，而且会让 networkidle 永远等不到
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(BASE) || url.startsWith("data:") || url.startsWith("blob:")) {
        return route.continue();
      }
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    return { context, page, errors };
  };

  /** 静态导出页面里有 SW / 动画，networkidle 不稳定，统一用 domcontentloaded + 显式等待。 */
  const goto = (page, url) => page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });

  /* ---------- 浅色 ---------- */
  {
    const { context, page, errors } = await openContext("light");

    await goto(page, `${BASE}/`);
    await page.waitForTimeout(SPLASH_SETTLE_MS);
    record(
      "light: home renders in light theme",
      (await page.evaluate(() => document.documentElement.dataset.theme)) === "light",
    );
    await shoot(page, "theme-light-home.png");

    // 侧栏底部的太阳/月亮按钮：真点一下，确认切换 + 持久化都成立
    const toggle = page.locator('[data-tour="theme-toggle"]').first();
    await toggle.click();
    await page.waitForTimeout(500);
    const afterToggle = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem("softlore_theme"),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }));
    record(
      "theme toggle switches to dark and persists",
      afterToggle.theme === "dark" && afterToggle.stored === "dark",
      JSON.stringify(afterToggle),
    );

    // 设置下拉里的三段式选择器
    await page.locator('[data-tour="settings-button"]').first().click();
    await page.waitForTimeout(300);
    const modeButtons = await page.locator('button[aria-pressed]').count();
    record("settings dropdown exposes 3 theme modes", modeButtons === 3, `${modeButtons} buttons`);
    await page.keyboard.press("Escape");

    await toggle.click();
    await page.waitForTimeout(500);
    record(
      "theme toggle switches back to light",
      (await page.evaluate(() => document.documentElement.dataset.theme)) === "light",
    );

    await goto(page, `${BASE}/character-cards`);
    const cardCount = await waitForCards(page);
    await page.waitForTimeout(2500);
    record("light: character cards seeded", cardCount > 0, `${cardCount} cards`);

    const characterId = await page.evaluate(() => {
      const link = document.querySelector('a[href^="/character?id="]');
      if (!link) return null;
      const href = link.getAttribute("href") || "";
      return new URLSearchParams(href.split("?")[1] || "").get("id");
    });
    await shoot(page, "theme-light-cards.png");

    if (!characterId) {
      record("light: chat page reachable", false, "no character id from cards page");
    } else {
      await goto(page, `${BASE}/character?id=${characterId}`);
      // 等对话初始化完成：输入框出现 + 消息气泡渲染出来
      await page.waitForSelector('[data-tour="chat-input"]', { timeout: 60_000 }).catch(() => null);
      await page.waitForTimeout(SPLASH_SETTLE_MS);

      const chatInfo = await page.evaluate(() => {
        const input = document.querySelector('[data-tour="chat-input"]');
        const bubbles = document.querySelectorAll("iframe");
        return {
          hasInput: Boolean(input),
          inputBg: input ? getComputedStyle(input).backgroundColor : null,
          inputColor: input ? getComputedStyle(input).color : null,
          bubbleCount: bubbles.length,
          bodyBg: getComputedStyle(document.body).backgroundColor,
        };
      });
      record("light: chat input visible", chatInfo.hasInput, JSON.stringify(chatInfo));
      record("light: chat message bubble rendered", chatInfo.bubbleCount > 0, `${chatInfo.bubbleCount} bubbles`);
      await shoot(page, "theme-light-chat.png");
    }

    record("light: no uncaught page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
    await context.close();
  }

  /* ---------- 深色 ---------- */
  {
    const { context, page, errors } = await openContext("dark");

    await goto(page, `${BASE}/character-cards`);
    const cardCount = await waitForCards(page);
    await page.waitForTimeout(2500);
    record("dark: character cards seeded", cardCount > 0, `${cardCount} cards`);
    record(
      "dark: cards page renders in dark theme",
      (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark",
    );
    await shoot(page, "theme-dark-cards.png");
    record("dark: no uncaught page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
    await context.close();
  }
} finally {
  await browser.close();
  server?.close();
}

console.log(`\n截图: ${shots.join("\n      ")}`);
console.log(failures.length === 0 ? "\nTHEME SCREENSHOTS OK" : `\n${failures.length} CHECK(S) FAILED`);
process.exit(failures.length === 0 ? 0 : 1);


