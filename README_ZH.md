<h1 style="border-bottom: none" align="center">
  Softlore <sub>· 絮语</sub>
  <br />
  <p>与你的角色，长久地聊下去</p>
</h1>

> [!NOTE]
>
> **本仓库是 [`Narratium/Narratium.ai`](https://github.com/Narratium/Narratium.ai)
> （原名 `HappyFox001/AI-Chat`）的独立维护 fork。** 上游已被作者归档，但原始项目名、
> 署名义务与许可证要求依然有效，见 [`FORK-NOTICE.md`](FORK-NOTICE.md)。
>
> 上游那些已经死掉的东西都摘掉了：角色市场、账号后端、统计上报。留下来的部分
> **完全在你的浏览器里跑**，模型接口由你自己配置。
>
> 上手看 [`docs/GETTING_STARTED.md`](docs/GETTING_STARTED.md) ·
> 维护入口 [`docs/handoff/NEXT-SESSION.md`](docs/handoff/NEXT-SESSION.md) ·
> 验证脚本 [`docs/handoff/INDEX.md`](docs/handoff/INDEX.md)

<div align="center">
  <blockquote>
    <em><strong>世界广阔无垠，让想象力引领前行，但人心永远不可直视</strong></em><br>
    <em><strong>The world is vast, let imagination lead, but human hearts remain forever inscrutable</strong></em>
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
  <em>一个开源的AI角色平台，用于构建、定制和与虚拟角色聊天</em>
  <br>
  <em>为构建互动世界的作家、开发者和故事讲述者而设计</em>
</p>

<div align="center">
  <a href="./docs/GETTING_STARTED.md">🚀 快速上手</a> &nbsp;|&nbsp;
  <a href="./docs/DEPLOYMENT.md">📦 部署</a> &nbsp;|&nbsp;
  <a href="./docs/handoff/INDEX.md">🧪 验证脚本</a> &nbsp;|&nbsp;
  <a href="./README.md">🇬🇧 English</a>
</div></div>

<br>

<div align="center">

![GitHub stars](https://img.shields.io/github/stars/yichangxue/softlore?style=social)
![GitHub commits](https://img.shields.io/github/commit-activity/m/yichangxue/softlore)
![License](https://img.shields.io/badge/license-AGPL--3.0-blue)

</div>

<div align="center">
  <em><strong>角色、世界和对话 — 在 Softlore 中完美统一</strong></em>
</div>

<br>

<img src="./assets/demo_show.gif" style="width: 100%"/>

## 开始使用并关注我们

<div align="center">
  <strong>给我们星标，您将及时收到GitHub的所有发布通知！</strong>
</div>

<br>

<img src="./assets/welcome_star.gif" style="width: 100%" />

| 什么是 Softlore |
| :---------------- |

Softlore 是一个用于创建 AI 角色、沉浸式世界和动态对话的开源平台，是你打造个性化角色扮演冒险的创意工作室——从情感之旅到史诗传奇。所有东西都在浏览器里跑：自带模型接口、数据留在本地、随时可以导出带走。

| 数据存在哪 |
| :---------------- |

你说了算，而且以后可以搬：

- **本地（默认）** —— 浏览器 IndexedDB。什么都不离开你的机器，应用本身是纯静态站。
- **你自己的服务器** —— 跑 `pnpm server`（零依赖，数据就是磁盘上的纯文件）就有账号和服务器存储，然后在「设置 → 存储位置」里指过去。两个方向都是一键（上传本地数据到服务器 / 从服务器拉回本地），而且随时可以导出成 Markdown 或 JSON。

服务器、Docker 镜像与备份方法见 [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) §9–10。

| 体验与游玩 |
| :---------------- |

<div align="center">
  <a href="./docs/GETTING_STARTED.md">🧪 本地跑起来</a>
</div>

| 版本说明 |
| :---------------- |

项目采用双分支开发模式：

- **main**: 稳定版本分支，定期通过 pake 构建桌面端版本。
- **dev**: 开发版本分支，每天会有多次提交。

| 快速开始 |
| :---------- |

如需详细的安装和设置说明，请参阅我们的[快速开始指南](./docs/GETTING_STARTED.md)。

如需详细的 Vercel 部署说明，请参阅 [Vercel 部署指南](./docs/VERCEL_DEPLOYMENT.md)。

如需桌面版，见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)——同一份静态产物可以当 PWA 用，也可以塞进 Electron。

| 功能特性 |
| :------- |

- **沉浸式冒险模式**: 创建个性化世界并做出重要的决策。
- **可视化记忆管理**: 基于React Flow的会话追踪和分支。
- **角色卡片与背景**: 兼容SillyTavern卡片，在一处管理所有内容。
- **强大的插件系统**: 支持丰富插件生态，可扩展功能和自定义UI组件。详见[插件开发指南](./public/plugins/HOW_TO_ADD_PLUGINS.md)。

| API 推荐与配置 |
| :-------------- |

**推荐API服务**:
- **OpenAI**: 直接支持 OpenAI API 格式的模型。
- **OpenRouter**: 推荐使用 [OpenRouter](https://openrouter.ai/) 统一访问多种模型。
- **中转站部署**: 推荐 [new-api](https://github.com/QuantumNous/new-api)。
- **本地部署**: 支持 Ollama、LM Studio 等本地推理服务。

| Softlore 与其他 AI 角色扮演平台对比 |
| :---------------------------------------- |

<table style="width: 100%;">
  <tr>
    <th align="center">功能</th>
    <th align="center">Softlore</th>
    <th align="center">SillyTavern</th>
    <th align="center">AI Dungeon</th>
    <th align="center">fount</th>
  </tr>
  <tr>
    <td><strong>开源</strong></td>
    <td align="center">✅</td>
    <td align="center">✅</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>新手友好</strong></td>
    <td align="center">✅</td>
    <td align="center">❌ (复杂设置)</td>
    <td align="center">✅ (但流程有限)</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>角色记忆与追踪</strong></td>
    <td align="center">✅</td>
    <td align="center">⚠️ (基于插件)</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>世界书支持</strong></td>
    <td align="center">✅</td>
    <td align="center">⚠️ (通过扩展)</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>长期对话支持</strong></td>
    <td align="center">✅</td>
    <td align="center">✅</td>
    <td align="center">❌ (上下文有限)</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>离线/本地部署</strong></td>
    <td align="center">✅</td>
    <td align="center">✅</td>
    <td align="center">❌</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>可视化界面/UI精美</strong></td>
    <td align="center">✅</td>
    <td align="center">❌ (极简)</td>
    <td align="center">✅</td>
    <td align="center">❌</td>
  </tr>
  <tr>
    <td><strong>无限分支故事情节</strong></td>
    <td align="center">✅</td>
    <td align="center">⚠️ (需要手动努力)</td>
    <td align="center">✅ (但不稳定)</td>
    <td align="center">❌</td>
  </tr>
</table>

| 许可证概览 |
| :--------------- |

本项目由两个具有独立许可证的不同部分组成：

- 🔐 代码: AGPL-3.0许可证 — 左版权许可证，要求网络服务必须公开源代码，并强制显示GitHub归属。
- 🔒 内容: CC BY-NC-SA 4.0 — 仅限非商业用途，需要署名和相同许可证共享。
- 🌐 Web部署: 必须显示到 https://github.com/Narratium/Narratium.ai 的可见链接。

> 有关完整许可证详情，请参阅 [LICENSE](./LICENSE)。


| 代码贡献者 |
| :--------------- |

[![Contributors](https://contrib.rocks/image?repo=yichangxue/softlore)](https://github.com/yichangxue/softlore/graphs/contributors)

| 其他 |
| :----- |

感谢所有官方网站测试API赞助商

| 星标增长 |
| :---------- |

[![Stargazers over time](https://starchart.cc/yichangxue/softlore.svg?variant=adaptive)](https://starchart.cc/yichangxue/softlore)

