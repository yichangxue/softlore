# Softlore 桌面端（Electron / Windows）

一个**只做网页端做不到的事**的壳：把 `out/` 里的静态导出装进 Chromium，并在网络层把
OpenCode Go 需要的请求头与 CORS 响应头补上去。界面一行没重写。

```
desktop/
├─ main.js                  主进程：窗口、菜单、导航守卫、自测入口
├─ preload.js               sandbox 下唯一的桥（只暴露只读信息）
├─ lib/
│  ├─ app-protocol.js       app://softlore → out/ 的协议处理器
│  ├─ web-request.js        三个 webRequest 钩子（UA / 会话 ID / CORS）
│  ├─ window-state.js       窗口大小位置的读写
│  └─ self-test.js          `--self-test` 验收harness
├─ scripts/prepare-webroot.mjs   打包前把 ../out 拷成 webroot/
├─ build/icon.png           打包用图标（512×512）
├─ webroot/                 构建产物，gitignore
├─ artifacts*/              自测截图与报告，gitignore
└─ dist/                    electron-builder 产物，gitignore
```

---

## 1. 为什么是 Electron，为什么不走 C / C++

这是被环境逼出来的选择，不是图省事。

1. **本机没有 MSVC / Windows SDK。** 装 Visual Studio Build Tools 需要管理员权限，
   当前没有。没有 MSVC 就没有 `cl.exe`、没有 Windows SDK 的导入库。
2. **WebView2 的 C++ SDK 依赖 WRL。** `Microsoft::WRL::ComPtr`、`Callback<>` 这一套是
   MSVC 独占的头文件；MinGW 下没有 WRL，要自己手搓 COM 垫片（`IUnknown`/`ICoreWebView2` 的
   引用计数、事件回调的 `Invoke` 分发、`ICoreWebView2WebResourceRequest` 的
   `IStream` 构造……）。这些不是"多一点代码"的问题，而是任何一处引用计数错了就崩、
   崩了又没有调试器（没装 SDK 就没有 WinDbg 的符号链路）。
3. **而真正要解决的问题恰好只有网络层能做：**
   - 浏览器把 `User-Agent` 列为 forbidden request header，页面**无论如何**设不上；
   - `https://opencode.ai/zen/go/v1/chat/completions` 的响应**不带任何 CORS 头**，
     预检 `OPTIONS` 直接回 `404`（实测见 §3），普通网页 `fetch` 必然 `TypeError: Failed to fetch`。

Electron 用 Chromium 的网络栈，`session.defaultSession.webRequest` 的
`onBeforeSendHeaders` / `onHeadersReceived` 能在**网络栈内部**改这两个东西——这正是
纯网页做不到、而 C++ WebView2 因为 SDK 门槛过不去的那一格。所以：

> Electron 不是"给网页套个壳"，它是当前机器上**唯一**能在不装 MSVC 的前提下，
> 同时解决 UA 伪造和 CORS 注入的可交付方案。

（顺带：`electron` 二进制从 npmmirror 下载，见 §7。）

## 2. 加载方式：自定义协议 `app://softlore`

**选它，不用 `file://`，也不用 127.0.0.1 内部静态服务。**

- **`file://` 直接排除**：静态导出的资源路径是绝对的（`/_next/static/css/xxx.css`），
  在 `file://` 下解析到盘符根目录，107 个文件里绝大多数会 404。
- **内部静态服务也否掉了**，理由是 origin：

  | 方案 | origin | 后果 |
  | --- | --- | --- |
  | `file://` | `null` | 资源全 404 |
  | `127.0.0.1:<随机端口>` | 每次启动都不同 | `localStorage` / `IndexedDB` 按 origin 隔离 → **用户填的 API Key 和设置每次启动都"消失"** |
  | `127.0.0.1:<固定端口>` | 固定 | 端口被占用时启动失败或退化成随机端口，问题同上 |
  | **`app://softlore`** | **稳定、唯一、无监听端口** | 设置持久化正常，也不占用任何 TCP 端口 |

  这是一条硬约束：Softlore 的模型配置、API 配置都存在 `localStorage` 里，
  换 origin 等于换了个空应用。

实现要点（`lib/app-protocol.js`）：

- `protocol.registerSchemesAsPrivileged` 在 `app.whenReady()` **之前**注册，权限给到
  `standard: true`（真 origin，`localStorage`/`IndexedDB`/history 才可用）、
  `secure: true`（可信来源，不被当成不安全上下文）、`supportFetchAPI`、`corsEnabled`、
  `stream`、`allowServiceWorkers`、`codeCache`。
- `protocol.handle('app', …)` 把 pathname 落到 `webroot/` 下，路由规则对齐 Next 静态导出：
  精确命中 → `<path>.html` → `<path>/index.html` → 仅对导航请求回退 `index.html`（资源 404 不掩盖）。
- 显式给 `Content-Type`（20 多个后缀的 MIME 表），**不靠猜**——Chromium 严格 MIME 检查下，
  一个 `.js` 被当成 `text/plain` 就整站白屏。
- 越界防护：`path.relative(webRoot, target)` 出现 `..` 直接 403；`\0` 直接 403。

## 3. 三个 webRequest 钩子（核心）

过滤器：`https://opencode.ai/*` + `https://*.opencode.ai/*`（`--self-test` 时额外挂一个
loopback echo 地址，见 §8）。

### 3.1 `onBeforeSendHeaders` —— 伪造 UA + 稳定会话 ID

```js
const OPENCODE_UA = `opencode/1.0.0 softlore-desktop/${require('../package.json').version}`;
// 每个桌面会话生成一次，模块级变量持有；绝不每请求随机
// ses_<12 hex><14 alnum>
sessionId = `ses_${hex}${tailAlnum14}`;

ses.webRequest.onBeforeSendHeaders({ urls }, (details, callback) => {
  const headers = { ...details.requestHeaders };
  setHeader(headers, 'User-Agent', OPENCODE_UA);              // 大小写不敏感地替换，不留重复键
  setHeader(headers, 'x-opencode-session', getSessionId());
  callback({ requestHeaders: headers });
});
```

- `setHeader()` 先删同名（忽略大小写）再写，避免 `user-agent` / `User-Agent` 并存导致
  Chromium 取错。
- 会话 ID **每次启动生成一次**，同一进程内所有请求共用；网关的分片 / 缓存亲和因此连续。
  实测 4 个请求（OPTIONS/POST/GET/echo）拿到的都是同一个 `ses_…`。
- 顺手把请求上的 `Origin` 和 `Access-Control-Request-Headers` 按请求 `id` 记下来给
  下一个钩子用 —— `onHeadersReceived` 的 `details` 里**没有**请求头。

### 3.2 `onHeadersReceived` —— 补 CORS，并把预检的 404 改成 204

```js
const meta = requestMetaById.get(details.id);          // { origin, requestedHeaders }
const isPreflight = details.method === 'OPTIONS';

const responseHeaders = mergeResponseHeaders({ ...details.responseHeaders },
  buildCorsResponseHeaders(meta?.origin, isPreflight, meta?.requestedHeaders));
//  → Access-Control-Allow-Origin: <回显请求的 Origin>
//  → Access-Control-Allow-Credentials: true   （仅在回显具体 origin 时加；和 * 不能共存）
//  → Access-Control-Allow-Methods: GET,POST,PUT,PATCH,DELETE,OPTIONS
//  → Access-Control-Allow-Headers: *          （非预检）
//    Access-Control-Allow-Headers: <原样镜像 Access-Control-Request-Headers>（预检）
//  → Access-Control-Expose-Headers: *  /  Access-Control-Max-Age: 600

if (isPreflight) {
  responseHeaders['Content-Length'] = ['0'];
  return callback({ responseHeaders, statusLine: 'HTTP/1.1 204 No Content' });  // ← 关键
}
callback({ responseHeaders });
```

两个容易踩的点，都是实测出来的：

1. **`Access-Control-Allow-Origin` 必须回显具体 Origin，不能写死。** 渲染进程的 origin
   在生产是 `app://softlore`、开发是 `http://127.0.0.1:3000`。实测两种都通过
   （`corsHeaderSeen` 分别拿到两个值）。
2. **`Access-Control-Allow-Headers: *` 只在非预检响应里够用。** 一旦请求带 credentials
   （`credentials: 'include'`），预检里 `*` 会被当作字面量头名，匹配不上。所以预检走
   "镜像 `Access-Control-Request-Headers`"——那永远是正确的超集，任何 credentials 模式下都成立。
   非预检仍按约定给 `*`。

### 3.3 预检（OPTIONS）—— 实测结论，不是想当然

opencode.ai 对预检的真实回答是 **`404` 且无任何 CORS 头**（`curl -X OPTIONS` 实测）。
预检必须是 2xx 才能过，所以必须把状态行改掉。

**实测结论（Electron 45.5.0 / Chromium 156.0.8078.109）：Chromium 的 CORS 预检会完整经过
`onBeforeRequest` → `onBeforeSendHeaders` → `onHeadersReceived`，三处都拿到同一个请求 id，
并且 `onHeadersReceived` 支持的 `statusLine` 改写对预检生效。**

实测日志（`--self-test` 原样输出）：

```
[webrequest] {"stage":"onBeforeRequest[preflight-seen]","url":"https://opencode.ai/zen/go/v1/chat/completions","resourceType":"xhr"}
[webrequest] {"stage":"onBeforeSendHeaders","method":"OPTIONS","userAgent":"opencode/1.0.0 softlore-desktop/0.1.0","session":"ses_…"}
[webrequest] {"stage":"onHeadersReceived[preflight]","fromStatus":"HTTP/1.1 404","toStatus":"HTTP/1.1 204 No Content","origin":"app://softlore"}
[webrequest] {"stage":"onBeforeSendHeaders","method":"POST", …}
[webrequest] {"stage":"onHeadersReceived","status":401,"origin":"app://softlore"}
```

所以**没有**走"在 `onBeforeRequest` 里短路返回 204"这条路——那还需要
`redirectURL`，而 CORS 规范把预检的重定向当作失败，属于挖坑。`onBeforeRequest` 只留下
一条预检观察日志（`onBeforeRequest[preflight-seen]`），万一将来某个 Electron 版本不再把
预检交给 `onHeadersReceived`，这条日志会立刻暴露问题，而不是让人对着
`TypeError: Failed to fetch` 猜。

## 4. 安全与体验

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`。
  渲染进程碰不到 Node，也不关同源策略——CORS 是靠**真的把响应头补齐**过的，不是靠关安全检查。
- `preload.js` 只 `contextBridge.exposeInMainWorld` 一个只读对象
  （`isDesktop` / `platform` / `versions`），没有 `ipcRenderer` 的任意通道暴露。
- 外部链接走系统浏览器：`setWindowOpenHandler` 一律 `deny` + `shell.openExternal`；
  `will-navigate` / `will-redirect` 拦截非应用内 URL；`will-attach-webview` 直接 `preventDefault`。
  只放行 `http:` / `https:` / `mailto:`。
- 窗口大小位置写 `<userData>/window-state.json`（实测
  `C:\Users\<user>\AppData\Roaming\softlore-desktop\window-state.json`，内容
  `{"x":0,"y":0,"width":1232,"height":663,"maximized":false}`）。恢复时校验矩形是否还落在
  某块显示器上（拔掉副屏是常事），不在就重新居中。
- 主题：**不覆盖**。没有调用 `nativeTheme.themeSource`，页面自己按
  `localStorage.softlore_theme` 决定深浅色；`show: false` + `ready-to-show` 只为消掉白闪。
- 菜单：文件（重新加载 `Ctrl+R` / 强制重载 `Ctrl+Shift+R` / 退出）、编辑、视图
  （**开发者工具 `Ctrl+Shift+I` 只在未打包时出现**、缩放、F11 全屏）、帮助。
  `SOFTLORE_DEVTOOLS=1` 可在开发时自动打开。

## 5. 开发模式 / 生产模式

| 模式 | 条件 | 加载地址 |
| --- | --- | --- |
| 开发 | 环境变量 `SOFTLORE_DEV_URL=http://localhost:3000` | 直接加载该地址（改网页时联调） |
| 生产（未打包） | 无环境变量 | `app://softlore/` → 仓库根的 `out/` |
| 生产（已打包） | 无环境变量 | `app://softlore/` → `<resources>/webroot/` |

`SOFTLORE_DEV_URL` 生效时**不注册**协议处理器，且 `will-navigate` 用该 URL 的 origin
作为"应用内"判断基准。

> ⚠️ 如果当前 shell 里设了 `ELECTRON_RUN_AS_NODE=1`（某些 Electron 宿主进程会继承下来），
> `electron` 会用纯 Node 模式启动、`require('electron')` 拿到的是一个路径字符串，
> 表现为 `TypeError: Cannot read properties of undefined (reading 'isPackaged')`。
> 先 `Remove-Item Env:ELECTRON_RUN_AS_NODE`（PowerShell）或 `unset ELECTRON_RUN_AS_NODE`。

## 6. 常用命令

```powershell
cd desktop
npm install                 # 见 §7 的镜像环境变量
npm start                   # 生产模式跑未打包版本
npm run selftest            # 验收 harness：截图 + 真实 fetch + 断言
$env:SOFTLORE_DEV_URL="http://localhost:3000"; npm start   # 联调
npm run dist                # 拷 webroot + 打 portable 和 nsis
```

## 7. 打包

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
cd desktop; npm install; npm run dist
```

GitHub releases 直连超时，npmmirror 可达（实测 `HEAD /mirrors/electron/` → 200）。
`ELECTRON_MIRROR` 管 `electron` 的二进制，`ELECTRON_BUILDER_BINARIES_MIRROR` 管
electron-builder 自己拉的 `winCodeSign` / `nsis` / `nsis-resources` / `7zip`。

**`out/` 怎么带进产物：** 用构建前拷贝脚本 `scripts/prepare-webroot.mjs` 把 `../out`
拷到 `desktop/webroot/`，再用 `extraResources` 原样塞进 `<resources>/webroot/`。
不走 electron-builder 的 `files: ["../out"]`——那些 glob 相对 app 目录解析，父级相对路径
历史上会被处理得很难预期；显式拷贝一目了然，而且 `webroot` 落在 asar 外面，协议处理器
读的是磁盘上的真文件。`webroot/` 已加入 `.gitignore`，二进制不进仓库。

产物（`desktop/dist/`，x64，未签名）：

| 文件 | 体积 |
| --- | --- |
| `Softlore-0.1.0-portable.exe` | 123.21 MB |
| `Softlore-0.1.0-setup.exe` | 134.12 MB |
| `dist/win-unpacked/`（未压缩目录） | 379.36 MB |

## 8. 验收：`npm run selftest`

`electron . --self-test` 会：等首页真正渲染出来 → `capturePage()` 截图 → 在渲染进程里
对 opencode 发**真实的跨域 `fetch`** → 把结果叠在页面上再截一张 → 写 JSON 报告 → 退出
（全过 exit 0）。报告与截图落在 `desktop/artifacts/`（可用 `SOFTLORE_ARTIFACT_DIR` 改）。

三条断言（`summary` 字段）：

| 字段 | 含义 |
| --- | --- |
| `corsPreflightPassed` | POST 拿到了 `401` 而不是 `TypeError: Failed to fetch` |
| `userAgentInjectedOnWire` | **线上**收到的 UA 以 `opencode/` 开头（由一个 loopback echo 服务器回报真实收到的头，不是只信回调里的对象） |
| `sessionHeaderInjectedOnWire` | 线上收到的 `x-opencode-session` 符合 `ses_<12hex><14alnum>`，且多次请求一致 |

第三条的关键设计：echo 服务器是**独立进程外**的真 HTTP 服务，它回报的是"网线上真的到了
什么"，而不是我们准备发什么——这样"回调里改了、实际没发出去"这种坑就藏不住。

## 9. 已知限制

- **未做代码签名。** 没有证书，`dist/*.exe` 首次运行会触发 SmartScreen 警告。
- **`Access-Control-Allow-Origin` 回显的是渲染进程 origin，不是 `*`。** 这样做是为了
  兼容 credentials 模式；代价是这个 handler 只对应用自身的页面有效（本来也不需要别的）。
- **只对 `opencode.ai`（含子域）生效。** 其他站点的 CORS 一律不碰，避免把桌面端变成
  "关掉同源策略的浏览器"。
- **`x-opencode-session` 是每次**启动**生成，不是每次请求。** 关掉应用重开就是新会话——
  如果将来网关要求跨启动的稳定设备标识，这里要改成持久化。
- **本机无法做桌面级截屏验证。** 当前会话没有可交互桌面，`Graphics.CopyFromScreen()`
  抓到的是空桌面。所以打包产物的启动证明用的是**打包后的 exe 自己 `capturePage()` 的截图**，
  见 `artifacts-packaged/`——比外部截屏更强的证据（截的就是那个进程渲染的内容）。
- **Portable exe 首跑有解压延迟**（本机实测约 15–70 秒才出窗口），不是卡死。
