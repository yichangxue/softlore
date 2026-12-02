# 接手入口（NEXT-SESSION）

> 最近更新：v0.9.0 发布后、v0.10.0 准备中。**先读这一节，再往下看历史。**

## 当前状态速览

| 项 | 值 |
|---|---|
| 版本 | **0.10.0**（`package.json` / `desktop/package.json` / `lib/version.ts` / android 三处一致） |
| 线上 | <https://nai.pubowei.cn>（自定义域名；`*.vercel.app` 在本机网络被 SNI 层封锁） |
| 仓库 | <https://github.com/yichangxue/softlore> |
| APK | <https://github.com/yichangxue/softlore/releases/latest/download/softlore-debug.apk> |
| Windows 桌面端 | <https://github.com/yichangxue/softlore/releases/latest/download/softlore-desktop.exe> |
| 一键验收 | **`pnpm round`**（门禁 + 构建 + 8 套浏览器回归，打印一张 PASS/FAIL 表） |

## 开始工作前必读的七条

1. **`pnpm round` 是唯一可信的"做完了"标准。** 它跑 tsc / eslint / vitest / server:test /
   `next build` / 8 套 Playwright 回归。单跑 `pnpm test` 只覆盖单元层面。
2. **`components/ModelSidebar.tsx` 有两个 `return`**（移动端 / 桌面端各一套 JSX）。
   改任何 UI 前先 `grep -n "return ("`，否则只改到一半，桌面宽度下看不到效果。
3. **`.cmd` 脚本必须纯 ASCII**。UTF-8 中文会被 cmd.exe 按 GBK 读成乱码命令。
4. **`.vercelignore` 必须排除 `desktop/dist`、`desktop/webroot`、`out`、`android`**，
   否则 `vercel deploy` 会因为 100 MB 单文件上限失败。
5. **Vercel CLI 用 `vercel@68.0.0`**。68.1.0 在本机会 `Couldn't install the Vercel CLI binary for win32-x64`。
6. **`api.vercel.com` 在本机不可达**：先 `node scripts/local-connect-proxy.mjs --port 8899`，
   再带 `HTTPS_PROXY=http://127.0.0.1:8899` 跑 cli。
7. **不要在仓库里留 `next dev`**。它会占住 `.next`，让 `next build` 报
   `ENOENT .next/export/500.html` 或 `page-manifest.json`。构建前先
   `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` 清一遍。

## 这一轮（v0.8.0 → v0.10.0）新增的、容易再踩的坑

### 播种与卡面版本

- `lib/builtin-characters.ts` 的播种是**按 id 增量**的：清单里有、本地没有的才导入。
  所以**换立绘不会传播**给已经播过的用户——`manifest.json` 里每张卡的 `artVersion`
  就是为这件事加的；版本不一致时只替换头像 blob，**不碰用户可能改过的文字字段**。
  改图时记得把 `artVersion` +1。
- 存储集合名是 `characters_record`（不是 `character_record`），头像是
  `character_images` 里**以 `imagePath` 为 key 单存一份 Blob**（不是 `{key, blob}` 行）。

### 流式

- 真流式默认**关**（`softlore_streaming` 不设 = 关）。开着的路径：`page.tsx` →
  `handleCharacterChatRequest` → `DialogueWorkflow` → `LLMNode` → `LLMNodeTools.streamLLM`。
  `onToken` / `abortSignal` 是靠 entry 节点 `initParams` 传下去的，**不要用全局变量**。
- 中止被当成"成功"：半截内容照常过正则/落库，`parsedContent.incomplete = true`。
- 老的"打字动画"开关（现在叫「打字动画（回放已完成的回复）」）与真流式是两回事，
  别再把它们混在一起。

### 世界树

- 磁盘字段名是 **`currentNodeId`**，写成 `current_node_id` 是静默失效（指针回落 root、消息为空）。
- 节点 = 一轮对话（`userInput` + `assistantResponse` 同体），所以"兄弟"= 同一条用户消息的不同回复。
- 重新生成**不再删节点**；切换兄弟只移动指针 + 重载，**不重新请求模型**。
- 「重开这一局」会先导出 Markdown，导出失败就中止。

### 世界书

- `position` 已从 Softlore 旧的 5 值**改成 SillyTavern 的 8 值**，落点在
  `lib/core/prompt-assembler.ts`。老数据里 `position = 2/3/4` 的条目落点会变。
- "存下来了但运行时不用"的字段统一由 `getUnsupportedStFields(entry)` 报出来
  （sticky / cooldown / group / 递归 / 预算 / scanDepth / matchXxx / depth 换算…），
  编辑器里会显示琥珀色徽标。**加新字段时记得同步这个函数**。

### 正则

- 正则字段按 **JS 正则源码**处理（与 SillyTavern 一致），**不要加任何转义**。
  历史上这里转义了两次，`\n` 永远不命中且不报错。编译入口是
  `RegexProcessor.compileFindRegex`（纯函数，有单测）。

## 部署检查清单

```powershell
pnpm round                                     # 门禁 + 构建 + 回归，14/14 才算过
node scripts/build-android.mjs                 # APK（需 JAVA_HOME=jdk-21）
cd desktop; npm run dist                       # Windows 包
git tag -f vX.Y.Z; git push origin vX.Y.Z
node scripts/publish-release.mjs --tag vX.Y.Z --apply
# Vercel（需代理）
npx --yes vercel@68.0.0 deploy --prod --yes --token <token>
curl.exe -s -o NUL -w "%{http_code}" https://nai.pubowei.cn/     # 期望 200
```

---

## 三条最容易踩的坑

1. **`components/ModelSidebar.tsx` 有两个 `return`**（移动端 / 桌面端各一套 JSX）。
   改任何 UI 前先 `grep -n "return (" `，否则只改到一半，桌面宽度下看不到效果。
2. **`打开网站.cmd` 必须保持纯 ASCII**。它曾以 UTF-8 保存，而 cmd.exe 按 GBK 解析，
   中文全变成乱码命令。启动器里不要写中文。
3. **Vercel CLI 上传的是整个工作目录**，不只看 `.gitignore`。桌面端 exe 123 MB 会撞
   100 MB 单文件上限，`.vercelignore` 必须排除 `desktop/dist` 等。

## 网络限制（本机）

- `api.vercel.com` 解析到不可达 IP → 用 `scripts/local-connect-proxy.mjs` 起本地代理再部署：
  `$env:HTTPS_PROXY="http://127.0.0.1:8899"; npx vercel@68.0.0 deploy --prod`
  **必须锁 `vercel@68.0.0`**：68.1.0 的启动器要再下一个本地二进制，这台机器下不动，
  会报 `Couldn't install the Vercel CLI binary for win32-x64`。
- `*.vercel.app` 被封锁（DNS 污染 + SNI），**用自定义域名访问**
- GitHub releases 直连偶发超时，重试即可

## 下一步可做

- 弹窗第三批（WorldBookEditor / PresetEditor / RegexScriptEditor / AccountModal）仍是"能用但未精修"
- 桌面端无代码签名（SmartScreen 警告），要证书才能消
- macOS / Linux 桌面端未打包（当前环境只能出 Windows 包）

---

# NEXT-SESSION · 接手入口

> 跨工具/跨会话交接的**第一入口**。读完这一页就能开始干活；细节全在 `docs/handoff/` 与 `docs/` 下的专题文档里。
> 只想要一页速览？看 [`MORNING-BRIEF.md`](./MORNING-BRIEF.md)；路线进度看 [`ROADMAP-v2.md`](./ROADMAP-v2.md)。
> 最后更新：2026-12-01 上午（自主维护轮次 20）

## 0. 三句话现状

1. 项目现在叫 **Softlore（絮语）** —— `Narratium.ai`（上游 `HappyFox001/AI-Chat`，已 archived）的独立维护 fork。**品牌层已改名，GitHub 仓库名还没改**（等新仓库创建）。
2. 前端仍是**纯静态站点**（`output: "export"`），数据默认在浏览器 IndexedDB；**另有一个可选的零依赖后端**（`server/`），提供账号与服务器存储，两者可互相迁移。仓库已迁到 <https://github.com/yichangxue/softlore>（独立仓库，无 fork 标签）。
3. 门禁与验证都齐了：`tsc` / `lint` / `vitest`（27 条）/ `node --test server/test`（17 条）/ `build` / **9 个浏览器验证脚本（82 项断言）**，全部无需外网、无需真实 API Key。

## 1. 快速开始

```powershell
cd 'D:\000_蒲博伟_01_个人文件\GitHub\261130 Narratium.ai\Narratium'   # 注意外层目录只是壳

pnpm install --frozen-lockfile      # 依赖构建脚本按 pnpm-workspace.yaml 的策略跳过，属预期
pnpm dev                            # 开发模式（turbopack）
pnpm build                          # 产出静态站点到 out/
npx serve out -l 3000               # 预览产物 —— 不要加 -s（会把所有深链打回首页）
```

可选后端（不装也能用前端）：

```powershell
pnpm server                         # http://localhost:8787，数据落在 ./data
pnpm server:test                    # node:test，17 条
```

验证（改动前后都跑，全绿再提交）：

```powershell
npx tsc --noEmit
pnpm lint
pnpm test
pnpm build
pnpm server:test
```

浏览器端回归（需本机 Edge/Chrome + `playwright-core`）：

```powershell
# 一个终端常驻
npx serve out -l 3120

# 另一个终端
npm install --prefix "$env:TEMP\dsh-verify" playwright-core
$env:NODE_PATH="$env:TEMP\dsh-verify\node_modules"; $env:BASE="http://localhost:3120"
node scripts/verify-offline.mjs        # 12 项：不依赖上游 / 不删数据 / 无源时本地导入
node scripts/verify-user-journey.mjs   #  8 项：游客登录 + 导入角色卡
node scripts/verify-chat.mjs           # 10 项：发消息 → 回复 → 解析（自带假 OpenAI 端点）
node scripts/verify-backup.mjs         # 11 项：导出 → 删库 → 恢复
node scripts/verify-server-storage.mjs #  9 项：切到服务器存储（自带真后端）
node scripts/verify-migration.mjs      #  8 项：本地数据搬到服务器（自带真后端）
node scripts/verify-mobile.mjs         #  7 项：390×844 无横向溢出
node scripts/verify-mobile-journey.mjs # 11 项：手机上登录→导入→聊天→导出（含命中测试）
node scripts/verify-remote-source.mjs  #  6 项：远程角色市场（需按 DEPLOYMENT §6 用环境变量单独构建）
```

## 2. 里程碑进度（ROADMAP-v2）

| 阶段 | 状态 | 关键产物 |
|---|---|---|
| M1 改名 | ✅ | `scripts/rename-project.mjs --name Softlore`，品牌层已改；仓库名待新仓库 |
| M2 存储接缝 | ✅ | `lib/storage/{types,local-adapter,index}.ts`；`local-storage.ts` 变薄壳；7 条契约测试 |
| M3 后端 + 连接 | ✅ | `server/`（零依赖 API）+ `lib/storage/server-adapter.ts` + 存储设置弹窗；端到端 9/9 |
| M4 导出 + 迁移 | ✅ | Markdown 导出（7 条单测）+ 本地↔服务器双向迁移（5 条单测，端到端 8/8） |
| M5 部署 | ✅ | 后端镜像**已实测构建并运行**（189 MB，`/healthz` 200，集合/blob 读写通过）；前端 `web` 镜像需在有 NAT 的主机上构建（本机 WSL2 容器无出网）。见 [../DEPLOYMENT.md](../DEPLOYMENT.md) §10 |
| M6 打磨 | 进行中 | 手机端布局审计 + 修掉齿轮压按钮；**APK 已能构建**（见 [../MOBILE-APK.md](../MOBILE-APK.md)） |
| 发布 | ✅ | 自动部署**默认关闭**（ercel.json），重要更新手动发布；预算按滚动 24h 记（pnpm vercel:budget）。见 [../DEPLOYMENT.md](../DEPLOYMENT.md) §11 |
| 依赖健康 | ✅ | [DEPENDENCY-HEALTH.md](./DEPENDENCY-HEALTH.md)：审计怎么读、修了什么、为什么不修 |
| 本机环境 | ✅ | [../DEV-ENVIRONMENT.md](../DEV-ENVIRONMENT.md)：CMake/Ninja/MinGW/Clang/Android SDK 装在哪 |

## 3. 卡点（需要人做决定或补条件）

| 卡点 | 影响 | 怎么解 |
|---|---|---|
| ~~新仓库~~ | ✅ 已解决：<https://github.com/yichangxue/softlore>（`fork: false`） | — |
| ~~本机没 Docker~~ | ✅ 已解决：WSL2 装了 Engine 29.1.3，后端镜像实测通过 | — |
| 云服务器凭据 | 无法在真实目标环境验证部署 | 给 SSH 访问方式 |

## 4. 不要踩的坑（血泪版）

- ❌ **不要删** `components/Sidebar.tsx` 指向 `https://github.com/Narratium/Narratium.ai` 的链接 —— `LICENSE` 强制署名条款要求，删了等于违约。
- ❌ **不要改** `localStorage` 键名（`narratium_tour_completed`、`narratium_character_files`、`storageMode` 除外）与 Google Drive 备份目录名 `NarratiumBackup` —— 会让老用户丢数据或找不到备份。
- ❌ **不要用** `serve -s out` / SPA 回退 —— 静态导出每路由独立 HTML，`-s` 会把深链全打回首页。
- ❌ **不要想当然**把 `NEXT_PUBLIC_*` 当运行时变量 —— 构建期内联，改了必须重新 build。
- ⚠️ IndexedDB 事务**必须等 `oncomplete`** 再开下一个事务，否则在 fake-indexeddb 里直接死锁（真机偶发卡顿）。
- ⚠️ 验证脚本**不要**固定 sleep 等服务器 —— 用 `scripts/lib/wait-for-server.mjs`；`npx serve` 冷启动有时超过 10 秒。
- ⚠️ 构建偶发 `UNKNOWN: unknown error, open 'out\404.html'`：Windows 杀毒占用，删 `out/` 重跑即可。
- ⚠️ 断言全绿 ≠ 界面没问题：手机端"齿轮压住按钮"就是靠**看图**才发现的。

## 5. 下一步优先级

1. ~~建新仓库~~ → ✅ 已完成：<https://github.com/yichangxue/softlore>（`fork: false`），旧仓库留在 `legacy-origin`；
2. ~~装 Docker~~ → ✅ 已完成：WSL2 Engine 29.1.3，`docker compose build/up server` 实测通过；**`web` 镜像待云服务器上验证**；
3. M6 继续：APK 已能构建，但**没做真机实测**；下一步用 `adb install` 装到手机上看真实表现；
4. 中期：`next-pwa` 5.x 已老旧，考虑换 `@ducanh2912/next-pwa`；
5. 中期：给「角色市场」做一个开箱可用的自托管默认源（现在是可配置但默认空）。

## 6. 文档索引

见 `INDEX.md`。
