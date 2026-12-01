# 更新日志 / Changelog

本文件记录**每次改动**。规则很简单：

1. 改动代码或资源 → **必须**动版本号（`package.json` + `lib/version.ts`，两者由测试强制一致）；
2. 同一次改动 → 在下面加一条，写清"改了什么、为什么"；
3. 版本号语义：修 bug 打补丁位、加功能打次版本位、破坏性变更打主版本位。

版本号的三个落点（改的时候要一起改）：

| 位置 | 用途 |
|---|---|
| `package.json` 的 `version` | 唯一来源 |
| `lib/version.ts` 的 `APP_VERSION` | 界面上显示 |
| `android/app/build.gradle` 的 `versionName` / `versionCode` | APK 包信息（`versionCode` 每次 +1，不能重复） |

`pnpm test` 会断言前两者一致，漏改直接红。

---

## v0.2.0 — 内置角色卡 · OpenCode Go 默认 · 下载页

### 新增

- **5 张内置角色卡**（`public/builtin-characters/`）：头像为 SVG 手绘后转 PNG，
  首次启动时自动写入本地角色库，不联网。
- **OpenCode Go 作为默认 API 地址**（`https://opencode.ai/zen/go/v1`）。
  抽了 `lib/config/defaults.ts` 作为单一来源；界面 placeholder、运行时兜底都走它。
- **下载弹窗**：Android 直接给 GitHub Release 的 APK 链接；Windows / macOS / iOS
  显示「即将支持」而不是弹 alert。
- **版本号盘点**：`lib/version.ts` + `lib/__tests__/version.test.ts`，版本漂移会测试失败。
- `CHANGELOG.md`（本文件）与 `docs/RELEASING.md`。

### 修复

- 下载弹窗里 iOS / Android / Windows / macOS 四个按钮原本全是 `url: "#"`，
  点了只弹一句"下载即将推出"，等于死链。

### 说明

- 内置角色卡不写入服务器存储，只在本地模式与首次运行时落库；用户删除后不会自动回来。

---

## v0.1.0 — 首个可运行版本

从已归档的上游 `Narratium.ai` 分叉出来之后的第一个可用版本：

- 品牌更名为 **Softlore · 絮语**
- 移除对已停运服务（角色市场 / 账号后端 / 统计）的连通依赖
- 存储适配层：本地 IndexedDB 与自建服务器可切换，支持双向迁移
- 可选零依赖后端：账号、服务器存储、登录限速
- Markdown 导出聊天记录、JSON 全量备份
- Docker Compose（前端 + 后端两个镜像）
- Capacitor Android 打包
- Next.js 升级到 15.5.29（修 React Server Components CVE 系列）
