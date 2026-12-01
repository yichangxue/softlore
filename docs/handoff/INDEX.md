# 文档索引 / Docs Index

> `docs/handoff/NEXT-SESSION.md` 是接手第一入口；本文件是历史与专题索引。

## handoff（交接与决策记录）

| 文档 | 内容 | 更新时机 |
|---|---|---|
| [MORNING-BRIEF.md](./MORNING-BRIEF.md) | **早上 2 分钟版**：当前状态、你需要做的三件事、自验命令、今晚改了什么 | 每轮夜间工作结束时 |
| [NEXT-SESSION.md](./NEXT-SESSION.md) | **接手入口**：现状、快速开始、卡点、必踩坑、下一步 | 每轮维护结束时 |
| [ASSESSMENT-2026-11-30.md](./ASSESSMENT-2026-11-30.md) | 8 项接手要求的逐条结论与证据（含轮次 2 的两个高危修复） | 本轮（2026-11-30/12-01） |
| [../../SECURITY.md](../../SECURITY.md) | **安全问题**：已修（删数据迁移 / iframe XSS）、遗留风险、对外部署检查清单 | 安全相关改动后 |
| [PROJECT-BRIEF.md](./PROJECT-BRIEF.md) | 项目架构简报：技术栈、目录职责、数据持久化、主链路、模型接入、外部依赖 | 代码大改后 |
| [NAMING.md](./NAMING.md) | 改名方案：候选名实测占用、推荐 Storyweft、改名清单（该改/不该改） | 定名后归档 |
| [LICENSE-REVIEW.md](./LICENSE-REVIEW.md) | 许可证审查：能不能继续开源、四条合规红线、CLA 建议 | 许可证或品牌变化时 |
| [REPO-STRATEGY.md](./REPO-STRATEGY.md) | 仓库策略：为什么脱 fork、命令级迁移步骤、push 凭据现状 | 拆仓执行后更新 |
| [GOVERNANCE-PROPOSAL.md](./GOVERNANCE-PROPOSAL.md) | **待拍板**：CLA vs DCO 的取舍与改动清单 | 主人确认后执行并归档 |
| [NIGHT-LOG.md](./NIGHT-LOG.md) | 夜间自主工作日志（每轮做了什么、踩了什么、发了什么邮件） | 每轮追加 |

## 项目文档（原有）

| 文档 | 内容 |
|---|---|
| [DEPENDENCY-HEALTH.md](./DEPENDENCY-HEALTH.md) | **依赖体检**：pnpm audit 结果怎么读、哪些是真风险、哪些是构建期噪音、为什么不修 |
| [../DEPLOYMENT.md](../DEPLOYMENT.md) | **部署总纲**：Vercel / Docker / 静态托管三条路 + 实测记录 + 已知风险 |
| [../VERCEL_DEPLOYMENT.md](../VERCEL_DEPLOYMENT.md) | 原 Vercel 指南（已就地修正输出目录写法） |
| [../GETTING_STARTED.md](../GETTING_STARTED.md) | 原快速开始（仍是上游口径，待按新项目名重写） |
| [../PROBLEM.md](../PROBLEM.md) | 原占位文件 |

## 约定

- 每轮维护结束时，**必须**更新 `NEXT-SESSION.md` 的「已完成 / 卡点 / 下一步」三节；
- 新的重大决策（改名、拆仓、许可证解释、架构分层）单独开一篇专题文档，并在本索引登记；
- 文档里出现的命令都应当是**本机实测过**的；没实测的要明确标注「未验证」。

## 可执行资产

| 脚本 | 作用 |
|---|---|
| [`../../scripts/verify-offline.mjs`](../../scripts/verify-offline.mjs) | 离线冒烟测试：证明「不再外联 + 不刷错误 + 不删数据 + 无源时能走本地导入」。需本机 Edge/Chrome + `playwright-core`（不下载浏览器） |
| [`../../scripts/verify-remote-source.mjs`](../../scripts/verify-remote-source.mjs) | 证明「配了远程角色市场」这条路真的通：自带假市场服务，断言两张探针卡被列出、无报错 |
| [`../../scripts/rename-project.mjs`](../../scripts/rename-project.mjs) | 一键改名（12 文件 35 行 + Logo 重命名），带 dry-run 与保护规则（不碰 localStorage 键、备份目录名、署名链接） |
| [`../../scripts/verify-user-journey.mjs`](../../scripts/verify-user-journey.mjs) | **核心功能冒烟**：游客登录 + 导入角色卡（脚本自己合成 SillyTavern 卡），证明断网/无后端时应用仍可用 |
| [`../../scripts/verify-chat.mjs`](../../scripts/verify-chat.mjs) | **聊天链路冒烟**：自带假 OpenAI 端点，跑通「发消息 → 回复 → thinking/next_prompts 解析」，10 项断言 |
| [`../../scripts/verify-backup.mjs`](../../scripts/verify-backup.mjs) | **备份往返**：导出 JSON → 删库 → 恢复 → 校验角色/对话/头像都回来（唯一的数据兜底路径） |
| [`../../scripts/verify-server-storage.mjs`](../../scripts/verify-server-storage.mjs) | **服务器存储**：真起后端 → 注册连接 → 切存储位置 → 导入卡 → 断言卡写到服务器磁盘且本地为空 |
| [`../../scripts/verify-migration.mjs`](../../scripts/verify-migration.mjs) | **数据迁移**：本地造数据 → 连服务器 → 上传 → 断言服务器有、本地没删、切过去仍可见 |
| [`../../scripts/verify-mobile-journey.mjs`](../../scripts/verify-mobile-journey.mjs) | **手机端完整旅程**：390×844 下登录 → 导入卡 → 聊天 → 导出，含命中测试（控件没被底栏挡住） |
| [`../../scripts/lib/probe-card.mjs`](../../scripts/lib/probe-card.mjs) | 公共模块：合成 SillyTavern v2 角色卡 PNG，供上面几个脚本复用 |
