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
