"use strict";

/**
 * `electron . --self-test` — headless-ish acceptance harness.
 *
 * It does three things and then quits:
 *   1. screenshots the real Softlore home page rendered from `out/`;
 *   2. runs real cross-origin `fetch` calls from the renderer against opencode.ai
 *      and asserts they are NOT blocked by CORS (a 401 from the gateway is the win);
 *   3. asks a throwaway loopback echo server what headers actually arrived on the wire,
 *      which proves the injected UA / x-opencode-session are not just callback-local.
 *
 * Output: `desktop/artifacts/*.png` + `self-test-report.json`, and the JSON on stdout.
 */

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

// Inside a packaged build `__dirname` lives in app.asar, which is read-only — so the
// report location is overridable, and defaults to the repo's desktop/artifacts in dev.
const ARTIFACT_DIR = process.env.SOFTLORE_ARTIFACT_DIR || path.join(__dirname, "..", "artifacts");
const ECHO_PATH = "/__self_test_echo";

/** Loopback echo server: reports the headers it actually received. */
function startEchoServer() {
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(ECHO_PATH)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
      return;
    }
    const body = JSON.stringify({
      url: req.url,
      method: req.method,
      headers: req.headers,
    });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Content-Length": String(Buffer.byteLength(body)),
    });
    res.end(body);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}${ECHO_PATH}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The export opens with a 3 s intro transition (`LoadingTransition duration={3000}`), so
 * "document complete" is not "the home page is on screen". Wait for the intro to hand over
 * to real content, then let the eruption of mount/anim effects calm down.
 *
 * Stability polling is useless here: the home carousel auto-advances ("1 / 4"), so the
 * visible text never stops changing. Length + a fixed settle delay is the honest signal.
 */
async function waitForHomeRendered(webContents, { minLength = 250, settleMs = 1800, timeoutMs = 30000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let text = "";

  while (Date.now() < deadline) {
    text = await webContents
      .executeJavaScript("(document.body?.innerText || '').trim()", true)
      .catch(() => "");
    if (text.length >= minLength) {
      await sleep(settleMs);
      const grown = await webContents
        .executeJavaScript("(document.body?.innerText || '').trim()", true)
        .catch(() => text);
      return { text: grown, settled: true };
    }
    await sleep(400);
  }
  return { text, settled: false };
}

/**
 * Clicks through the first-run onboarding (language pick -> 4-step tour) so the smoke
 * screenshot shows the actual home page instead of a dialog.
 */
async function dismissOnboarding(webContents, maxSteps = 5) {
  const clicked = [];
  for (let i = 0; i < maxSteps; i += 1) {
    const result = await webContents
      .executeJavaScript(
        `(() => {
           const labels = ['中文', 'English', '跳过', 'Skip'];
           const button = [...document.querySelectorAll('button, [role="button"]')]
             .find((el) => labels.includes((el.textContent || '').trim()) && el.offsetParent !== null);
           if (!button) return null;
           const label = (button.textContent || '').trim();
           button.click();
           return label;
         })()`,
        true,
      )
      .catch(() => null);
    if (!result) break;
    clicked.push(result);
    await sleep(900);
  }
  return { dismissed: clicked.length > 0, clicked };
}

/** Waits until the Next.js bundle has actually hydrated something onto the screen. */
async function waitForAppReady(webContents, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probe = await webContents
      .executeJavaScript(
        `(() => ({
           readyState: document.readyState,
           textLength: (document.body?.innerText || '').trim().length,
           title: document.title,
           href: location.href,
         }))()`,
        true,
      )
      .catch(() => null);
    if (probe && probe.readyState === "complete" && probe.textLength > 80) return probe;
    await sleep(500);
  }
  return webContents.executeJavaScript(
    "({ readyState: document.readyState, textLength: (document.body?.innerText||'').trim().length, title: document.title, href: location.href })",
    true,
  );
}

async function screenshot(webContents, name) {
  const image = await webContents.capturePage();
  const file = path.join(ARTIFACT_DIR, name);
  await fsp.mkdir(ARTIFACT_DIR, { recursive: true });
  await fsp.writeFile(file, image.toPNG());
  const size = image.getSize();
  return { file, width: size.width, height: size.height, bytes: (await fsp.stat(file)).size };
}

function buildRendererTestScript(echoUrl) {
  return `(async () => {
  const result = {
    origin: location.origin,
    href: location.href,
    userAgentVisibleToPage: navigator.userAgent,
    tests: [],
  };

  const record = async (name, fn) => {
    const started = Date.now();
    try {
      const value = await fn();
      result.tests.push({ name, ok: true, ms: Date.now() - started, ...value });
    } catch (error) {
      result.tests.push({
        name,
        ok: false,
        ms: Date.now() - started,
        errorName: error?.name,
        errorMessage: String(error?.message || error),
      });
    }
  };

  // T1 — the exact call the web app needs: POST + Authorization + JSON body.
  //      Triggers a CORS preflight (opencode.ai answers OPTIONS with a bare 404).
  await record('POST /zen/go/v1/chat/completions', async () => {
    const response = await fetch('https://opencode.ai/zen/go/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer softlore-self-test-invalid-key',
      },
      body: JSON.stringify({
        model: 'deepseek-v4.1-flash',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
    });
    const text = await response.text();
    return {
      status: response.status,
      statusText: response.statusText,
      bodyReadableAcrossOrigin: text.length > 0,
      body: text.slice(0, 300),
      corsHeaderSeen: response.headers.get('access-control-allow-origin'),
    };
  });

  // T2 — plain GET, confirms the response body is actually readable cross-origin.
  await record('GET /zen/go/v1/models', async () => {
    const response = await fetch('https://opencode.ai/zen/go/v1/models');
    const text = await response.text();
    let modelCount = null;
    try { modelCount = JSON.parse(text)?.data?.length ?? null; } catch {}
    return {
      status: response.status,
      bodyReadableAcrossOrigin: text.length > 0,
      modelCount,
      body: text.slice(0, 160),
    };
  });

  // T3 — wire-level proof: what did the loopback echo server actually receive?
  await record('GET loopback echo', async () => {
    const response = await fetch(${JSON.stringify(echoUrl)}, { cache: 'no-store' });
    const payload = await response.json();
    const h = payload.headers || {};
    return {
      status: response.status,
      receivedUserAgent: h['user-agent'] || null,
      receivedSession: h['x-opencode-session'] || null,
      receivedOrigin: h.origin || null,
      receivedHeaderNames: Object.keys(h),
    };
  });

  return result;
})()`;
}

/**
 * @param {object} ctx
 * @param {Electron.BrowserWindow} ctx.win
 * @param {ReturnType<import('./web-request')['installWebRequestHooks']>} ctx.hooks
 * @param {{url: string, close: () => Promise<void>}} ctx.echo
 */
async function runSelfTest({ win, hooks, echo, appUrl }) {
  const webContents = win.webContents;
  const report = {
    generatedAt: new Date().toISOString(),
    appUrl,
    loadsFrom: appUrl,
    steps: [],
  };

  const push = (step) => {
    report.steps.push(step);
    console.log("[self-test]", JSON.stringify(step));
  };

  const ready = await waitForAppReady(webContents);
  push({ step: "app-ready", ...ready });

  const settled = await waitForHomeRendered(webContents);
  report.visibleText = settled.text.slice(0, 1200);
  push({
    step: "home-rendered",
    settled: settled.settled,
    textLength: settled.text.length,
    textHead: settled.text.slice(0, 300),
  });

  const modal = await dismissOnboarding(webContents);
  push({ step: "first-run-onboarding", ...modal });

  const home = await screenshot(webContents, "smoke-home.png");
  push({ step: "smoke-screenshot", ...home });

  const renderer = await webContents.executeJavaScript(buildRendererTestScript(echo.url), true);
  report.renderer = renderer;
  push({ step: "renderer-fetch-tests", ...renderer });

  report.injectedHeaders = hooks.getTrace();
  push({ step: "injected-headers-trace", count: report.injectedHeaders.length, trace: report.injectedHeaders });

  report.summary = summarise(report);

  // Paint the evidence over the real page so a screenshot alone tells the story.
  const overlay = await webContents.executeJavaScript(
    `(() => {
      document.getElementById('softlore-self-test-overlay')?.remove();
      const data = ${JSON.stringify({ summary: report.summary, renderer, trace: report.injectedHeaders })};
      const el = document.createElement('pre');
      el.id = 'softlore-self-test-overlay';
      el.style.cssText = [
        'position:fixed','left:0','top:0','width:100vw','height:100vh','z-index:2147483647',
        'margin:0','padding:18px','overflow:auto','background:#0b0f1a','color:#7CFFB2',
        'font:12px/1.5 ui-monospace,Consolas,monospace','white-space:pre-wrap','word-break:break-all',
        'display:block','opacity:1'
      ].join(';');
      el.textContent = 'SOFTLORE DESKTOP --self-test\\n' + JSON.stringify(data, null, 2);
      document.body.appendChild(el);
      el.scrollTop = 0;
      const rect = el.getBoundingClientRect();
      return { attached: el.isConnected, width: rect.width, height: rect.height, textLength: el.textContent.length };
    })()`,
    true,
  );
  push({ step: "overlay-injected", ...overlay });
  // capturePage would otherwise reuse the frame that was composited before the injection.
  await sleep(900);
  const overlayShot = await screenshot(webContents, "core-verify.png");
  push({ step: "core-verify-screenshot", ...overlayShot });

  report.screenshots = { home: home.file, coreVerify: overlayShot.file };

  await fsp.mkdir(ARTIFACT_DIR, { recursive: true });
  const reportFile = path.join(ARTIFACT_DIR, "self-test-report.json");
  await fsp.writeFile(reportFile, JSON.stringify(report, null, 2), "utf8");
  report.reportFile = reportFile;

  console.log("===SELF-TEST-REPORT-BEGIN===");
  console.log(JSON.stringify(report, null, 2));
  console.log("===SELF-TEST-REPORT-END===");

  await echo.close();
  return report;
}

function summarise(report) {
  const tests = report.renderer?.tests ?? [];
  const byName = Object.fromEntries(tests.map((t) => [t.name, t]));
  const chat = byName["POST /zen/go/v1/chat/completions"];
  const models = byName["GET /zen/go/v1/models"];
  const echo = byName["GET loopback echo"];

  const uaOk = /^opencode\//.test(echo?.receivedUserAgent || "");
  const sessionOk = /^ses_[0-9a-f]{12}[A-Za-z0-9]{14}$/.test(echo?.receivedSession || "");
  const sessions = new Set((report.injectedHeaders || []).map((t) => t.session).filter(Boolean));

  return {
    // The gateway answers 401 without a key — that means the request reached it.
    corsPreflightPassed: Boolean(chat?.ok) && chat?.status === 401,
    chatReachedUpstream: Boolean(chat?.ok) && chat?.status === 401,
    corsBlocked: tests.some((t) => String(t.errorMessage || "").includes("Failed to fetch")),
    modelsBodyReadable: Boolean(models?.ok) && models?.modelCount > 0,
    userAgentInjectedOnWire: uaOk,
    sessionHeaderInjectedOnWire: sessionOk,
    sessionStableAcrossRequests: sessions.size === 1,
    sessionId: echo?.receivedSession || null,
    userAgent: echo?.receivedUserAgent || null,
    origin: report.renderer?.origin,
  };
}

module.exports = { runSelfTest, startEchoServer, ARTIFACT_DIR };
