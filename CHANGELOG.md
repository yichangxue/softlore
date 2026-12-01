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

## v0.3.0 — 浅色主题 · 二次元视觉 · AI 生成美术

> 这一版把界面从"暗金游戏风"改成了**浅色为主、粉紫调、圆润轻盈**的二次元风格，
> 并把所有图片素材换成了 AI 生成（不再使用原作者的任何图像）。

### 新增

- **主题系统**：`light` / `dark` / `system` 三态，默认浅色。
  - `<html data-theme>` 驱动 CSS 变量，`app/layout.tsx` 内联脚本在首屏绘制前定主题（无闪烁）
  - 持久化键 `softlore_theme`
  - 切换入口：侧栏底部图标按钮 + 设置下拉里的三态选择器
  - 变量覆盖页面底色、面板、描边、文字、强调色（樱粉 / 薰衣草紫 / 薄荷）、阴影
  - 浅色正文对比度实测 11.08:1，次要文字 4.71:1
- **全部美术资源替换为硅基流动生成**（`Kwai-Kolors/Kolors`，免费档）：
  - 5 张内置角色立绘（二次元插画，按角色卡人设生成，裁掉右下角水印）
  - 新 logo：鲸鱼从书页跃出、尾鳍勾成月牙（替换原作者的金龙 logo，`logo*.png`、`icon*`、`icon.icns` 全部换掉）
  - 首页横幅（`Qwen-Image` 直出 1600×600）、浅色樱花背景
  - PWA 宽截图 `banner.png` 换成浅色界面的真实截图（原来那张印着旧品牌名 "Narratium.ai"）
- `theme-legacy.css`：老组件色值的兼容层，让未逐个重写的弹窗在浅色下也能自动翻色
- 主题相关测试（新增 16 条，总数 27 → 43）

### 修复

- `verify-backup.mjs` 的断言过期：内置角色卡上线后角色数从 1 变 6，脚本现在显式跳过播种，
  保持"备份往返"这个测试原本的关注点
- `ChatHtmlBubble` 的正文在 iframe 里、拿不到父页面 CSS 变量，浅色下会白底白字；
  改为按 `data-theme` 取调色板

### 已知不足

- `CharacterSidebar`、各类编辑器弹窗、`MobileBottomNav` 等**没有逐个手改**，靠兼容层自动翻色，
  可用但不是精调过的粉紫设计——下一轮可以细修
- 内置角色卡用的是 `Kwai-Kolors/Kolors`（免费），单张 5–10 秒；换付费模型质量更高但没必要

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
