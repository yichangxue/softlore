"use strict";

const { app, BrowserWindow, Menu, shell, session, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const {
  registerScheme,
  registerProtocolHandler,
  APP_INDEX_URL,
  isInternalUrl,
} = require("./lib/app-protocol");
const { installWebRequestHooks } = require("./lib/web-request");
const { restoreState, trackWindow } = require("./lib/window-state");

const isSelfTest = process.argv.includes("--self-test");
const isDevelopment = !app.isPackaged;

// Must be called before `app.whenReady()`.
registerScheme();

// A single instance keeps the `app://` origin (and therefore localStorage) coherent.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

/** Dev escape hatch: point the shell at `next dev` instead of the bundled export. */
const devUrl = process.env.SOFTLORE_DEV_URL || "";

/** Where the static export lives. */
function resolveWebRoot() {
  const candidates = [];
  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, "webroot"));
  } else {
    candidates.push(path.resolve(__dirname, "..", "out"));
    candidates.push(path.join(__dirname, "webroot"));
  }
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return null;
}

function openExternalSafely(target) {
  try {
    const { protocol } = new URL(target);
    if (protocol === "http:" || protocol === "https:" || protocol === "mailto:") {
      void shell.openExternal(target);
    }
  } catch {
    // Ignore malformed URLs rather than throwing out of an event handler.
  }
}

/** Window icon lives next to the export, wherever that happens to be in this build. */
function resolveWindowIcon() {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "webroot", "icon.ico")]
    : [path.resolve(__dirname, "..", "out", "icon.ico"), path.join(__dirname, "webroot", "icon.ico")];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function buildMenu(win) {
  const devOnly = isDevelopment;
  const template = [
    {
      label: "文件",
      submenu: [
        { label: "重新加载", accelerator: "CmdOrCtrl+R", click: () => win.webContents.reload() },
        { label: "强制重新加载", accelerator: "CmdOrCtrl+Shift+R", click: () => win.webContents.reloadIgnoringCache() },
        { type: "separator" },
        { label: "退出", accelerator: "Alt+F4", role: "quit" },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    {
      label: "视图",
      submenu: [
        ...(devOnly
          ? [
            {
              label: "开发者工具",
              accelerator: "CmdOrCtrl+Shift+I",
              click: () => win.webContents.toggleDevTools(),
            },
            { type: "separator" },
          ]
          : []),
        { label: "放大", accelerator: "CmdOrCtrl+Plus", click: () => win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5) },
        { label: "缩小", accelerator: "CmdOrCtrl+-", click: () => win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5) },
        { label: "实际大小", accelerator: "CmdOrCtrl+0", click: () => win.webContents.setZoomLevel(0) },
        { type: "separator" },
        { label: "全屏", accelerator: "F11", click: () => win.setFullScreen(!win.isFullScreen()) },
      ],
    },
    {
      label: "帮助",
      submenu: [
        {
          label: "关于 Softlore 桌面端",
          click: () => {
            void shell.openExternal("https://github.com/Narratium-ai/Narratium");
          },
        },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

function hardenNavigation(win, appUrl) {
  const contents = win.webContents;

  // Anything that would leave the app goes to the system browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (isInternalUrl(url, devUrl)) {
      void contents.loadURL(url);
    } else {
      openExternalSafely(url);
    }
    return { action: "deny" };
  });

  const guard = (event, url) => {
    if (!isInternalUrl(url, devUrl) && url !== appUrl) {
      event.preventDefault();
      openExternalSafely(url);
    }
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);

  // Renderers must never spawn privileged content.
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

async function createWindow(appUrl) {
  const state = restoreState();
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 880,
    minHeight: 600,
    show: false,
    title: "Softlore",
    icon: resolveWindowIcon(),
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  if (state.maximized) win.maximize();
  trackWindow(win);

  win.once("ready-to-show", () => {
    win.show();
    if (isDevelopment && process.env.SOFTLORE_DEVTOOLS === "1") {
      win.webContents.openDevTools({ mode: "detach" });
    }
  });

  await win.loadURL(appUrl);
  return win;
}

app.on("second-instance", () => {
  const [win] = BrowserWindow.getAllWindows();
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(async () => {
  const webRoot = resolveWebRoot();
  const appUrl = devUrl || APP_INDEX_URL;

  let echo = null;
  if (isSelfTest) {
    const { startEchoServer } = require("./lib/self-test");
    echo = await startEchoServer();
  }

  const hooks = installWebRequestHooks(session.defaultSession, {
    selfTestEchoUrl: echo?.url,
    onLog: isSelfTest ? (entry) => console.log("[webrequest]", JSON.stringify(entry)) : undefined,
  });

  // Every repeatable behaviour is announced once at boot so a bug report can be
  // diagnosed from the log alone.
  /*
   * 版本变化后清一次 service worker 与 cache storage。
   *
   * PWA 的 SW 会缓存整个应用；桌面端换版本后旧 SW 还在，就可能拿着上一版资源去
   * 渲染新的 app:// 页面，表现是白屏或样式错乱，重启也不修好。localStorage 不动，
   * 用户的角色与配置都在。
   */
  try {
    const markerPath = path.join(app.getPath("userData"), "webroot-cache-version.txt");
    const currentMarker = `${app.getVersion()}:${
      webRoot ? fs.statSync(path.join(webRoot, "index.html")).mtimeMs : "dev"
    }`;
    const previousMarker = fs.existsSync(markerPath) ? fs.readFileSync(markerPath, "utf8").trim() : "";
    if (previousMarker !== currentMarker) {
      await session.defaultSession.clearStorageData({ storages: ["serviceworkers", "cachestorage"] });
      fs.writeFileSync(markerPath, currentMarker);
      console.log("[softlore] cleared service worker caches", JSON.stringify({ previousMarker, currentMarker }));
    }
  } catch (error) {
    console.warn("[softlore] clearing service worker caches failed", error);
  }

  console.log(
    "[softlore] boot",
    JSON.stringify({
      appUrl,
      webRoot,
      packaged: app.isPackaged,
      opencodeSession: hooks.getSessionId(),
      userData: app.getPath("userData"),
    }),
  );

  if (!devUrl) {
    if (!webRoot) {
      const message = "Static export not found. Run `npm run build` in the repo root (produces out/), or set SOFTLORE_DEV_URL.";
      console.error(`[softlore] ${message}`);
      app.exit(1);
      return;
    }
    registerProtocolHandler(webRoot);
  }

  const win = await createWindow(appUrl);
  Menu.setApplicationMenu(buildMenu(win));
  hardenNavigation(win, appUrl);

  win.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame === false) return; // 子资源失败不该整页替换
    if (code === -3) return; // ERR_ABORTED：正常导航打断
    renderFailurePage(win, { code, description, url });
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    renderFailurePage(win, {
      code: details?.reason ?? "gone",
      description: "渲染进程退出：" + (details?.reason ?? ""),
      url: appUrl,
    });
  });

  if (isSelfTest) {
    // Renderer diagnostics land in the captured stdout log, which is what makes a
    // failing self-test debuggable instead of a mystery.
    win.webContents.on("console-message", (event) => {
      console.log(
        "[renderer-console]",
        JSON.stringify({
          level: event.level,
          message: event.message,
          line: event.lineNumber,
          source: event.sourceId,
        }),
      );
    });
    win.webContents.on("preload-error", (_event, preloadPath, error) => {
      console.log("[preload-error]", JSON.stringify({ preloadPath, message: error?.message }));
    });
    win.webContents.on("did-fail-load", (_event, code, description, url) => {
      console.log("[did-fail-load]", JSON.stringify({ code, description, url }));
    });
  }

  /*
 * 加载失败绝不能只剩一片白。
 *
 * 之前这里只在自测模式下打一行日志，普通用户遇到 app:// 资源缺失或协议没注册时，
 * 看到的是"未显示内容"——没有任何线索可反馈。现在写一份日志到 userData，
 * 并把窗口换成一张能读懂的错误页（带原因和重试）。
 */
  const renderFailurePage = (win, payload) => {
    if (!win || win.isDestroyed()) return;
    const detail = {
      code: payload.code ?? null,
      description: payload.description ?? "",
      url: payload.url ?? "",
      at: new Date().toISOString(),
      version: app.getVersion(),
    };
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "last-load-error.json"), JSON.stringify(detail, null, 2));
      console.log("[load-failure]", JSON.stringify(detail));
    } catch (error) {
      console.error("[load-failure] 写日志失败", error);
    }

    const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>Softlore 启动失败</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f6f7fb;color:#2c2a3a;font:15px/1.7 system-ui,"Microsoft YaHei",sans-serif}
  .box{max-width:620px;padding:32px 36px;background:#fff;border:1px solid #e6e6ef;border-radius:16px;box-shadow:0 12px 40px rgba(40,40,80,.08)}
  h1{margin:0 0 12px;font-size:20px}
  code{background:#f1f1f7;padding:2px 6px;border-radius:6px;font-size:13px}
  pre{margin:16px 0;padding:12px;background:#f7f7fb;border-radius:10px;font-size:12px;overflow:auto;white-space:pre-wrap}
  button{margin-top:8px;padding:9px 18px;border:0;border-radius:10px;background:#5b6cff;color:#fff;font-size:14px;cursor:pointer}
  .hint{color:#6b6880;font-size:13px}
</style></head><body><div class="box">
<h1>页面没能加载出来</h1>
<p class="hint">不是你的操作问题。把下面这段发给维护者，或者先点重试。</p>
<pre>${JSON.stringify(detail, null, 2)}</pre>
<button onclick="location.href='app://softlore/'">重试</button>
<p class="hint">日志已写入用户数据目录：<code>last-load-error.json</code></p>
</div></body></html>`;

    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).catch(() => {});
  };

  // Keep every window pointing at the app even if the renderer tries to navigate away.
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event, url) => {
      if (!isInternalUrl(url, devUrl)) {
        event.preventDefault();
        openExternalSafely(url);
      }
    });
  });

  if (isSelfTest) {
    let exitCode = 0;
    try {
      const report = await require("./lib/self-test").runSelfTest({ win, hooks, echo, appUrl });
      const ok = report.summary.corsPreflightPassed && report.summary.userAgentInjectedOnWire && report.summary.sessionHeaderInjectedOnWire;
      exitCode = ok ? 0 : 2;
    } catch (error) {
      console.error("[self-test] FAILED", error);
      exitCode = 3;
      if (echo) await echo.close().catch(() => {});
    }
    win.destroy();
    app.exit(exitCode);
    return;
  }

  ipcMain.handle("softlore:info", () => ({
    appUrl,
    packaged: app.isPackaged,
    opencodeSession: hooks.getSessionId(),
  }));
});

app.on("window-all-closed", () => {
  app.quit();
});
