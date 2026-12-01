#!/usr/bin/env node
'use strict';

/**
 * Copies the Next.js static export (`<repo>/out`) into `desktop/webroot` so
 * electron-builder can ship it as an `extraResources` directory.
 *
 * Why copy instead of pointing electron-builder's `files` at `../out`:
 * electron-builder resolves globs relative to the app dir and has historically
 * mangles parent-relative entries; an explicit, gitignored copy is boring and reliable.
 * `webroot` also lives outside the asar, so the protocol handler can stream real files.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const repoOut = path.resolve(desktopDir, '..', 'out');
const target = path.join(desktopDir, 'webroot');

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!(await exists(path.join(repoOut, 'index.html')))) {
    console.error(`[prepare-webroot] missing static export: ${path.join(repoOut, 'index.html')}`);
    console.error('[prepare-webroot] run `pnpm build` (or `npm run build`) in the repo root first.');
    process.exit(1);
  }

  await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(target, { recursive: true });
  await fs.cp(repoOut, target, { recursive: true });

  const files = await countFiles(target);
  console.log(`[prepare-webroot] ${repoOut} -> ${target} (${files} files)`);
}

async function countFiles(dir) {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) total += await countFiles(path.join(dir, entry.name));
    else if (entry.isFile()) total += 1;
  }
  return total;
}

main().catch((error) => {
  console.error('[prepare-webroot] failed:', error);
  process.exit(1);
});
