<h1 style="border-bottom: none" align="center">
  Softlore <sub>· 絮语</sub>
  <br />
  <p>Create, play, and stay with your characters</p>
</h1>

> [!NOTE]
>
> **This repository is an independently maintained fork of**
> [`Narratium/Narratium.ai`](https://github.com/Narratium/Narratium.ai) (formerly
> `HappyFox001/AI-Chat`), which its authors have archived. The upstream project
> name, its attribution requirement and the original license all still apply —
> see [`FORK-NOTICE.md`](FORK-NOTICE.md).
>
> Everything upstream that is dead has been removed: the character market, the
> account backend, the analytics. What is left runs entirely in your browser and
> with the model endpoint you configure yourself.
>
> Start here: [`docs/GETTING_STARTED.md`](docs/GETTING_STARTED.md) ·
> maintenance notes: [`docs/handoff/NEXT-SESSION.md`](docs/handoff/NEXT-SESSION.md) ·
> verification scripts: [`docs/handoff/INDEX.md`](docs/handoff/INDEX.md)

<div align="center">
  <blockquote>
    <em><strong>The world is vast, let imagination lead, but human hearts remain forever inscrutable</strong></em><br>
    <em><strong>世界广阔无垠，让想象力引领前行，但人心永远不可直视</strong></em>
  </blockquote>
</div>

> [!IMPORTANT]
>
> * 本项目仅供个人学习使用，且不提供任何技术支持
> * 使用者必须在遵循 OpenAI 等模型服务商的使用条款以及法律法规的情况下使用，不得用于非法用途
> * 根据《生成式人工智能服务管理暂行办法》的要求，请勿对中国地区公众提供一切未经备案的生成式人工智能服务

<br>

![Softlore](/public/banner.png)

<p align="center">
  <em>An open-source AI character platform to build, customize, and chat with virtual personas</em>
  <br>
  <em>For writers, developers, and storytellers building interactive worlds</em>
</p>

<div align="center">
  <a href="./docs/GETTING_STARTED.md">🚀 Getting started</a> &nbsp;|&nbsp;
  <a href="./docs/DEPLOYMENT.md">📦 Self-hosting</a> &nbsp;|&nbsp;
  <a href="./docs/handoff/INDEX.md">🧪 Verification</a> &nbsp;|&nbsp;
  <a href="./README_ZH.md">🇨🇳 中文文档</a>
</div></div>

<br>

<div align="center">

![GitHub stars](https://img.shields.io/github/stars/yichangxue/softlore?style=social)
![GitHub commits](https://img.shields.io/github/commit-activity/m/yichangxue/softlore)
![License](https://img.shields.io/badge/license-AGPL--3.0-blue)

</div>

<div align="center">
  <em><strong>Characters, worlds, and conversations — beautifully unified in Softlore</strong></em>
</div>

<br>

<img src="./assets/demo_show.gif" style="width: 100%"/>

## Getting started & staying tuned with us

<div align="center">
  <strong>Star us, and you will receive all release notifications from GitHub without any delay!</strong>
</div>

<br>

<img src="./assets/welcome_star.gif" style="width: 100%" />

| What is Softlore |
| :---------------- |

Softlore is an open-source platform for creating AI characters, immersive worlds, and dynamic conversations. It's your creative studio for building personalized roleplay adventures — from emotional journeys to epic sagas. Everything runs in your browser: bring your own model endpoint, keep your data local, and take it with you whenever you like.

| Where your data lives |
| :---------------- |

You choose, and you can move it later:

- **Local (default)** — browser IndexedDB. Nothing leaves your machine; the app is a static site.
- **Your own server** — run `pnpm server` (zero dependencies, plain files on disk) to get accounts plus server-side storage, then point the app at it under *Settings → Storage*. Both directions are one click (`upload local data to server` / `download server data to local`), and exporting everything as Markdown or JSON is always available.

See [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) §9–10 for the server, Docker images and backup recipe.

| Experience & Play |
| :---------------- |

<div align="center">
  <a href="./docs/GETTING_STARTED.md">🧪 Run it locally</a>
</div>

| Version Information |
| :---------------- |

- **main**: Stable version branch, regularly builds desktop versions through pake.
- **dev**: Development version branch, with multiple commits daily.

| Quickly Start |
| :---------- |

For detailed installation and setup instructions, please refer to our [Getting Started Guide](./docs/GETTING_STARTED.md).

For detailed Vercel deployment instructions, please refer to the [Vercel Deployment Guide](./docs/VERCEL_DEPLOYMENT.md).

For the desktop build, see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — the same static bundle runs as a PWA or inside Electron.

| Features |
| :------- |

- **Immersive Adventure Mode**: Create personalized worlds and make decisions that matter.
- **Visual Memory Management**: React Flow-powered session tracing and branching.
- **Character Cards & Lore**: Compatible with SillyTavern cards, manage everything in one place.
- **Powerful Plugin System**: Supports a rich plugin ecosystem, extensible features, and custom UI components. See [Plugin Development Guide](./public/plugins/HOW_TO_ADD_PLUGINS.md) for details.

| API Recommendations & Configuration |
| :-------------- |

**Recommended API Services**:
- **OpenAI**: Directly supports models using the OpenAI API format.
- **OpenRouter**: Recommended to use [OpenRouter](https://openrouter.ai/) for unified access to various models.
- **Relay Service Deployment**: Recommended [new-api](https://github.com/QuantumNous/new-api).
- **Local Deployment**: Supports local inference services like Ollama, LM Studio, etc.

| Softlore vs. Other AI Roleplay Platforms |
| :---------------------------------------- |

<table style="width: 100%;">
  <tr>
    <th align="center">Feature</th>
    <th align="center">Softlore</th>
    <th align="center">SillyTavern</th>
    <th align="center">AI Dungeon</th>
    <th align="center">fount</th>
  </tr>
  <tr>
    <td><strong>Open Source</strong></td>
    <td align="center">✅</td>
    <td align="center">✅</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Beginner Friendly</strong></td>
    <td align="center">✅</td>
    <td align="center">❌ (complex setup)</td>
    <td align="center">✅ (but limited flow)</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Character Memory &amp; Tracking</strong></td>
    <td align="center">✅</td>
    <td align="center">⚠️ (plugin-based)</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Worldbook Support</strong></td>
    <td align="center">✅</td>
    <td align="center">⚠️ (via extensions)</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Long-term Conversation Support</strong></td>
    <td align="center">✅</td>
    <td align="center">✅</td>
    <td align="center">❌ (limited context)</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Offline / Local Deployment</strong></td>
    <td align="center">✅</td>
    <td align="center">✅</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Visual Interface / UI Polish</strong></td>
    <td align="center">✅</td>
    <td align="center">❌ (minimal)</td>
    <td align="center">✅</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>Infinite Branching Storylines</strong></td>
    <td align="center">✅</td>
    <td align="center">⚠️ (manual effort)</td>
    <td align="center">✅ (but unstable)</td>
    <td align="center">❌</td>
  </tr>
</table>

| License Overview |
| :--------------- |

This project consists of two distinct parts with independent licenses:

- 🔐 Code: AGPL-3.0 License — copyleft license requiring source code disclosure for network services, with mandatory GitHub attribution.
- 🔒 Content: CC BY-NC-SA 4.0 — non-commercial use only, with attribution and same-license sharing required.
- 🌐 Web Deployment: Must display visible link to https://github.com/Narratium/Narratium.ai

> For full license details, please refer to the [LICENSE](./LICENSE).


| Code Contributer |
| :--------------- |

[![Contributors](https://contrib.rocks/image?repo=yichangxue/softlore)](https://github.com/yichangxue/softlore/graphs/contributors)

| Others |
| :----- |

Thanks all Official Website Test API Sponsor

| Star Growth |
| :---------- |

[![Stargazers over time](https://starchart.cc/yichangxue/softlore.svg?variant=adaptive)](https://starchart.cc/yichangxue/softlore)

