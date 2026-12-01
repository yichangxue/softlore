<div align="center">

<img src="public/logo-softlore.png" alt="Softlore" width="120" />

# Softlore

**Stay with your characters for a long time**

A local-first AI roleplay and companionship app.
Your data can stay on this device, or live on a server you own.

**Try it online**: <https://nai.pubowei.cn>

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-000)](https://nextjs.org)
[![PWA](https://img.shields.io/badge/PWA-ready-5a0fc8)](#install-on-your-phone)

</div>

![Character cards](docs/images/characters.jpg)

---

## What it is

Softlore is an AI character chat app you host yourself. It talks to no service of
ours, collects nothing, and depends on nothing that can disappear: you point it at
a model endpoint, and it gives you a world you can stay in.

It is maintained by one person and fully open source. You do not have to take any
promise on faith, because your data never leaves your control — it lives either in
this browser's IndexedDB or in a directory on your own machine.

## What it does

| | |
|---|---|
| **Character cards** | Import SillyTavern PNG cards: avatar, persona, first message, world book and regex scripts all come with them |
| **Long conversations** | The dialogue is a tree: branch and rewind instead of starting over |
| **World books, regex, presets** | Keyword-triggered lore, text transforms before/after replies, swappable prompt presets |
| **Any model** | Any OpenAI-compatible endpoint, or a local Ollama. Configured in the app; nothing is proxied through us |
| **Your choice of storage** | Local by default; run a zero-dependency backend if you want accounts and server-side storage |
| **Take it with you** | Export every conversation as Markdown, or the whole library as JSON (avatars included); restoring is one file picker |
| **Works on phones** | PWA ready — "add to home screen" gives you a full-screen app. An Android APK can also be built locally: `pnpm android:apk` (see [`docs/MOBILE-APK.md`](docs/MOBILE-APK.md)) |

## A look

Reasoning folded away, suggested replies, token usage — all in the chat view.

![Chat](docs/images/chat.jpg)

Where your data lives, and how to move it, is a first-class setting:

![Storage settings](docs/images/storage.jpg)

<p align="center">
  <img src="docs/images/mobile.jpg" alt="Mobile" width="260" />
</p>

## Quick start

Node 20+ and pnpm required.

```bash
git clone git@github.com:yichangxue/softlore.git
cd softlore
pnpm install --frozen-lockfile
pnpm dev            # http://localhost:3000
```

Or run the static build:

```bash
pnpm build
npx serve out -l 3000     # no -s: each route is its own HTML file
```

On first run: **Settings → Model settings** to add your endpoint, then import a
character card and start talking.

### Optional: accounts and server storage

The front end is complete without a backend. You only need one if you want the
same data on several devices:

```bash
pnpm server                       # http://localhost:8787, data in ./data
```

Then **Settings → Storage**, enter the server URL, register, and press *upload
local data to server*. It **copies without deleting**, so your local copy stays.

Data is plain files: `data/users.json`, `data/u-<user>/collections/*.json`,
`data/u-<user>/blobs/*`. Inspect it with any editor; back it up by copying it.

## Where your data lives

| Mode | Good for | How |
|---|---|---|
| **Local** (default) | One person, one device | Nothing to configure |
| **Server** | Multiple devices, accounts | The optional backend above |
| **Export / backup** | Migrating, disaster recovery, reading | Settings → export chats (Markdown) / export data (JSON) |

Switching storage does not silently copy data — that is deliberate, so a failed
move cannot leave both sides half-written. Moving is a separate, explicit button
that works in both directions.

## Deployment

| Way | Entry point |
|---|---|
| **Vercel** | Connect the repository; `output: "export"` is served as a static site |
| **Any static host** | Upload `out/`, mapping extensionless paths to their `.html` |
| **Docker Compose** | `docker compose up -d` (optional `server` service plus a `softlore-data` volume) |
| **Android APK** | `pnpm build && pnpm android:apk`, output under `android/app/build/outputs/apk/debug/`; see [`docs/MOBILE-APK.md`](docs/MOBILE-APK.md) |

Full steps, nginx snippet and volume backup recipe: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
Before exposing it publicly, read [`SECURITY.md`](SECURITY.md) §3.5 — especially
narrowing `ALLOWED_ORIGINS` from its default `*`.

## Project status

- The core paths (import → chat → export → backup/restore → local/server switch and
  migration) all have automated end-to-end coverage.
- **Known unverified**: actually building the Docker image (no Docker on the
  development machine; the container layout was verified equivalently).
- The character market is optional and off by default; see `docs/DEPLOYMENT.md` §6.

## Development

```bash
pnpm lint          # ESLint 9
pnpm test          # vitest, 27 tests
pnpm server:test   # backend, node:test, 17 tests
pnpm build
```

Browser regression scripts (drive a locally installed Edge/Chrome, nothing to download):

```bash
npx serve out -l 3120        # keep this terminal open
npm install --prefix "$TEMP/verify" playwright-core
export NODE_PATH="$TEMP/verify/node_modules" BASE=http://localhost:3120

node scripts/verify-offline.mjs          # no upstream calls, no data loss
node scripts/verify-user-journey.mjs     # login + card import
node scripts/verify-chat.mjs             # message round trip
node scripts/verify-backup.mjs           # export → wipe → restore
node scripts/verify-server-storage.mjs   # writes land on the server
node scripts/verify-migration.mjs        # local → server migration
node scripts/verify-mobile-journey.mjs   # whole journey on a phone viewport
```

Design decisions, pitfalls and the backlog live in [`docs/handoff/`](docs/handoff/INDEX.md).

## License and attribution

This project is **not original**. It stands on someone else's work:

- **Code**: [AGPL-3.0](LICENSE). Use, modify and redistribute freely; if you ship a
  modified version, it must stay open under the same license.
- **Community content** (character cards etc.): CC BY-NC-SA 4.0, non-commercial.
- **Brand**: the upstream project's name and marks are not ours; they are used only
  within the attribution described below.
- **Attribution that must be kept**: the upstream license requires any web
  deployment to display a visible link to
  <https://github.com/Narratium/Narratium.ai> labelled **"Powered by Narratium.ai"**.
  This app keeps that link in the sidebar footer (`components/Sidebar.tsx`) —
  **do not remove it**.
- **Provenance**: Softlore is an independently maintained line of
  [Narratium.ai](https://github.com/Narratium/Narratium.ai) (formerly
  [`HappyFox001/AI-Chat`](https://github.com/HappyFox001/AI-Chat)). Upstream is
  archived; this project has evolved on its own since December 2026. The full
  upstream history is preserved in `git log`. See [`FORK-NOTICE.md`](FORK-NOTICE.md).

## Contributing

Issues and PRs are welcome. This project uses the [DCO](DCO) instead of a CLA —
sign your commits:

```bash
git commit -s -m "fix: describe the change"
```

No agreement to sign, no copyright to assign.
