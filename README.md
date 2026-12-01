<div align="center">

<img src="public/logo-softlore.png" alt="Softlore" width="120" />

# Softlore · 絮语

**与你的角色，长久地聊下去**

一个本地优先的 AI 角色扮演 / 情感陪伴应用。
数据可以只留在这台设备，也可以放回你自己的服务器。

**在线体验**：<https://nai.pubowei.cn>（也可以下载 Android 版，见下方「装到手机上」）

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-000)](https://nextjs.org)
[![PWA](https://img.shields.io/badge/PWA-ready-5a0fc8)](#装到手机上)

</div>

![角色卡](docs/images/characters.jpg)

---

## 这是什么

Softlore 是一个可以自己部署、自己用的 AI 角色聊天应用。它不联网、不收集数据、不依赖任何第三方服务——**你给它一个模型接口，它还你一个可以长期待在里面的世界**。

它由一个人维护，代码全部开源。你不必相信任何承诺，因为数据就在你自己手里：要么在这个浏览器的 IndexedDB 里，要么在你自己服务器的目录里。

## 能做什么

| | |
|---|---|
| **角色卡** | 导入 SillyTavern 格式的 PNG 角色卡，头像、人设、首句、世界书、正则脚本一次性带进来 |
| **长期对话** | 对话树支持分支与回溯：想回到三句之前重来一次，不必开新会话 |
| **世界书 / 正则 / 预设** | 该有的都有：关键词触发的设定注入、回复前后的文本处理、多套 prompt 预设随时切换 |
| **接什么模型都行** | 任何 OpenAI 兼容接口，或者本地跑的 Ollama。地址和 Key 填在设置里，不经任何中转 |
| **数据你说了算** | 默认存在浏览器（本地模式）；想要多设备同步，跑一个零依赖的小后端就有账号和服务器存储 |
| **随时带走** | 一键导出全部聊天记录为 Markdown，或整库备份为 JSON（含头像）。恢复只需选中文件 |
| **装到手机上** | 带 PWA 支持，手机浏览器里「添加到主屏幕」即可全屏使用；也可以打包成 Android APK（`pnpm android:apk`，见 [`docs/MOBILE-APK.md`](docs/MOBILE-APK.md)） |

## 看一眼

对话界面：思考过程折叠、建议回复、token 统计一目了然。

![聊天](docs/images/chat.jpg)

数据存在哪、怎么搬，都在设置里，写得明明白白：

![存储设置](docs/images/storage.jpg)

<p align="center">
  <img src="docs/images/mobile.jpg" alt="手机端" width="260" />
</p>

## 快速开始

需要 Node 20+ 与 pnpm。

```bash
git clone git@github.com:yichangxue/softlore.git
cd softlore
pnpm install --frozen-lockfile
pnpm dev            # http://localhost:3000
```

想直接跑构建产物：

```bash
pnpm build
npx serve out -l 3000     # 不要加 -s：静态导出每个路由是独立 HTML
```

首次打开后：**设置 → 模型设置** 填入你的模型接口（OpenAI 兼容或 Ollama），然后去「角色卡」导入一张卡，就能开始了。

### 加上账号与服务器存储（可选）

不装后端也能完整使用。只有当你想要"换个设备也能看到同一份数据"时才需要：

```bash
pnpm server                       # http://localhost:8787，数据落在 ./data
```

然后在应用里 **设置 → 存储位置** 填服务器地址，注册或登录，点「上传本地数据到服务器」即可把现有内容搬过去。**只复制不删除**，搬完本地那份还在。

数据是纯文件：`data/users.json`、`data/u-<用户名>/collections/*.json`、`data/u-<用户名>/blobs/*`。出问题用编辑器就能看，备份就是拷目录。

## 数据放在哪

| 方式 | 适合 | 怎么切 |
|---|---|---|
| **本地**（默认） | 一个人、一台设备 | 无需任何配置 |
| **服务器** | 多设备、想要账号 | 见上面「可选后端」 |
| **导出 / 备份** | 迁移、防灾、想直接读 | 设置 → 导出聊天记录（Markdown）/ 导出数据（JSON） |

切换存储位置不会自动搬运数据——这是刻意的，避免半路失败两边都乱。搬运有独立按钮，方向双向。

## 部署

| 方式 | 入口 |
|---|---|
| **Vercel** | 直接连仓库即可；`output: "export"` 会被识别为静态站点 |
| **任意静态托管** | 把 `out/` 传上去，记得把无扩展名路径映射到对应 `.html` |
| **Docker Compose** | `docker compose up -d`（可选后端：`server` 服务 + `softlore-data` 卷） |
| **Android APK** | `pnpm build && pnpm android:apk`，产物在 `android/app/build/outputs/apk/debug/`，见 [`docs/MOBILE-APK.md`](docs/MOBILE-APK.md) |

完整步骤、nginx 片段、卷备份命令见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。
放公网前请务必读 [`SECURITY.md`](SECURITY.md) 第 3.5 节——尤其是把 `ALLOWED_ORIGINS` 从默认的 `*` 收紧。

## 项目状态

- 核心链路（导入 → 聊天 → 导出 → 备份恢复 → 本地/服务器切换与迁移）都有**自动化端到端验证**，见下方「开发」。
- **已知未验证**：Docker 镜像的实际构建（本机无 Docker，容器布局已等价验证）。
- 角色市场是**可选功能**：默认关闭，配置了自己的静态源才会出现（见 `docs/DEPLOYMENT.md` 第 6 节）。

## 开发

```bash
pnpm lint          # ESLint 9
pnpm test          # vitest，27 条
pnpm server:test   # 后端 node:test，17 条
pnpm build
```

浏览器端回归脚本（需本机 Edge/Chrome，无需下载浏览器）：

```bash
npx serve out -l 3120        # 一个终端常驻
npm install --prefix "$TEMP/verify" playwright-core
export NODE_PATH="$TEMP/verify/node_modules" BASE=http://localhost:3120

node scripts/verify-offline.mjs          # 不依赖上游 / 不删数据
node scripts/verify-user-journey.mjs     # 登录 + 导入角色卡
node scripts/verify-chat.mjs             # 发消息 → 回复 → 解析
node scripts/verify-backup.mjs           # 导出 → 删库 → 恢复
node scripts/verify-server-storage.mjs   # 数据存到服务器
node scripts/verify-migration.mjs        # 本地 → 服务器迁移
node scripts/verify-mobile-journey.mjs   # 手机端完整旅程
```

设计取舍、踩过的坑、待办，都在 [`docs/handoff/`](docs/handoff/INDEX.md)。

## 许可证与署名

这个项目**不是原创**，它站在别人的肩膀上：

- **代码**：[AGPL-3.0](LICENSE)。可以自由使用、修改、再分发，但分发修改版时必须同样开源。
- **社区内容**（角色卡等）：CC BY-NC-SA 4.0，非商业使用。
- **品牌**：上游项目的名称与标识不归本项目所有，仅在下述署名范围内使用。
- **必须保留的署名**：按上游许可证要求，任何 Web 部署都必须显示指向
  <https://github.com/Narratium/Narratium.ai> 的可见链接，并标注 **"Powered by Narratium.ai"**。
  本应用在侧栏底部保留了这个链接（`components/Sidebar.tsx`），**请勿删除**。
- **来源**：Softlore 是 [Narratium.ai](https://github.com/Narratium/Narratium.ai)（原名
  [`HappyFox001/AI-Chat`](https://github.com/HappyFox001/AI-Chat)）的独立维护分支。上游已归档停更，
  本项目自 2026 年 12 月起独立演进。完整的上游提交历史保留在 `git log` 中。
  详见 [`FORK-NOTICE.md`](FORK-NOTICE.md)。

## 贡献

欢迎 issue 与 PR。本项目使用 [DCO](DCO) 而非 CLA——提交时请 `git commit -s`：

```bash
git commit -s -m "fix: 描述这个改动"
```

不需要签署任何协议，也不需要转让版权。
