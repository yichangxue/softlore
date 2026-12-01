"use strict";

/**
 * Remembers window bounds in `<userData>/window-state.json`.
 * Saved rectangles are only reused when they still land on a connected display,
 * otherwise the window is re-centred (unplugging a second monitor is common).
 */

const { app, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULTS = { width: 1280, height: 820 };

function stateFile() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function readState() {
  try {
    const raw = fs.readFileSync(stateFile(), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed;
  } catch {
    return null;
  }
}

function visibleOnSomeDisplay(bounds) {
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return false;
  return screen.getAllDisplays().some((display) => {
    const a = display.workArea;
    // Require a reasonable chunk of the title bar to be reachable.
    return (
      bounds.x + 80 < a.x + a.width &&
      bounds.x + bounds.width - 80 > a.x &&
      bounds.y >= a.y - 10 &&
      bounds.y + 40 < a.y + a.height
    );
  });
}

function restoreState() {
  const saved = readState();
  if (!saved) return { ...DEFAULTS, maximized: false };

  const width = Number(saved.width) > 400 ? Math.round(saved.width) : DEFAULTS.width;
  const height = Number(saved.height) > 300 ? Math.round(saved.height) : DEFAULTS.height;
  const bounds = { x: Number(saved.x), y: Number(saved.y), width, height };

  if (!visibleOnSomeDisplay(bounds)) {
    return { width, height, maximized: Boolean(saved.maximized) };
  }
  return { ...bounds, maximized: Boolean(saved.maximized) };
}

function trackWindow(win) {
  let timer = null;

  const save = () => {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getNormalBounds();
    const payload = { ...bounds, maximized: win.isMaximized() };
    try {
      fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
      fs.writeFileSync(stateFile(), JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // Losing the window size is not worth crashing the app over.
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  };

  for (const event of ["resize", "move", "maximize", "unmaximize"]) {
    win.on(event, schedule);
  }
  win.on("close", () => {
    clearTimeout(timer);
    save();
  });
}

module.exports = { restoreState, trackWindow, stateFile };
