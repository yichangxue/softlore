"use strict";

// Renderer runs with sandbox: true + contextIsolation: true + nodeIntegration: false.
// Only a tiny, read-only bridge is exposed; nothing that can reach Node or the filesystem.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("softloreDesktop", {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
  // Used only by --self-test to hand results back to the main process.
  reportSelfTest: (payload) => ipcRenderer.send("softlore:self-test-result", payload),
});
