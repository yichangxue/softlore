"use strict";

// Renderer runs with sandbox: true + contextIsolation: true + nodeIntegration: false.
// Only a tiny, read-only bridge is exposed; nothing here can reach Node or the filesystem.
const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("softloreDesktop", {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
});
