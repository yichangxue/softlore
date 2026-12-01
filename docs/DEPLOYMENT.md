# 部署指南 / Deployment Guide

> 对应接手要求第 4 项：**部署方式需要维护，是否支持 Vercel 部署以及自由服务器部署？**
> 结论先给：**两种都支持**，因为项目是纯静态导出（`output: "export"`），产物是 `out/` 目录里的一堆 HTML/JS/图片，任何能托管静态文件的地方都能跑。但有 6 个坑，下面逐个说清并给出实测证据。

## 0. 一图看清架构

```
next build  →  out/   ← 静态站点（无服务端运行时、无 API 路由、无数据库）
                 │
    ┌────────────┼────────────────────┐
 Vercel      Docker + serve        任意静态托管
（推荐公网）  （推荐自建）          nginx / Caddy / 对象存储 / CF Pages
```

所有「后端能力」都在浏览器里：数据存 IndexedDB/localStorage，模型调用直连你配置的 OpenAI 兼容端点。所以**部署 = 托管静态文件**，没有服务器进程要维护。

## 1. 三条路怎么选

| 场景 | 选哪条 | 理由 |
|---|---|---|
| 想让朋友直接用、有 HTTPS 域名 | **Vercel** | 连 GitHub 自动部署，零运维；缺点是国内访问不稳 |
| 内网/自有 VPS、数据不出门 | **Docker + compose** | 一条命令起，自带健康检查 |
| 已有 nginx/Caddy、或想挂 CDN | **静态托管** | 只要拷 `out/`，配一条 rewrite 规则 |

## 2. Vercel

按 `docs/VERCEL_DEPLOYMENT.md` 操作，但有两点必须注意（该文档已就地更正）：

1. **输出目录别填 `.next`**。本项目 `output: "export"`，可部署产物是 `out/`；Vercel 能自动识别 Next.js 静态导出，保持默认即可。
2. **`NEXT_PUBLIC_*` 是构建期变量**。填在 Vercel 的环境变量面板里是在构建时注入的 —— 这点和自建 Docker 不同（见 2.3）。

## 3. 自建服务器（Docker）

```bash
# 1) 准备好构建期变量（可写进 .env 供 compose 读取）
export NEXT_PUBLIC_BASE_URL=https://your.domain
export NEXT_PUBLIC_API_URL=https://api.your-proxy/v1
export NEXT_PUBLIC_API_KEY=sk-xxx

# 2) 构建并启动
docker compose up -d --build

# 3) 验证（应当 200 且标题是角色页，不是首页）
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/character
curl -s http://localhost:3000/character | grep -o '<title>[^<]*</title>'
```

### 3.1 `serve -s` 是个坑（已修）

原 `Dockerfile` 的最后一行是 `npx serve -s out`。`-s`（single / SPA 模式）会让**所有路径都返回 index.html** —— 实测：

| 请求 | `serve -s out` | `serve out` |
|---|---|---|
| `/` | 首页，14019 B | 首页，14019 B |
| `/character` | **首页**，14019 B ❌ | 角色页，14597 B ✅ |
| `/character-cards` | **首页**，14019 B ❌ | 卡牌页，13942 B ✅ |
| `/nonexistent` | 首页，200 ❌ | 404 ✅ |

静态导出为每个路由预渲染了独立 HTML（`character.html` 等），SPA 回退会把它们全部盖住 —— 刷新 / 直接访问深链都会掉回首页。已改为 `serve out -l 3000 --no-clipboard`，`package.json` 的 `preview` 脚本同步修正。

### 3.2 Docker 镜像本身的修正

| 问题 | 原状 | 现状 |
|---|---|---|
| 锁文件与 `package.json` 不一致 | `pnpm install --frozen-lockfile` 直接失败（`@types/minimatch` 未进锁） | 删掉这个**代码里从未 import** 的多余依赖，锁文件回退，实测 `--frozen-lockfile` 通过 |
| pnpm ≥10 拒绝安装（跳过了依赖构建脚本） | `ERR_PNPM_IGNORED_BUILDS` 直接失败 | 新增 `pnpm-workspace.yaml` 显式声明 `allowBuilds: {…: false}`（better-sqlite3 等无需编译） |
| 构建上下文没排除 | 无 `.dockerignore`，`.git`（166 MB）+ `assets`（50 MB）全被塞进 daemon | 新增 `.dockerignore` |
| 运行层 `pnpm add serve` | 在最终镜像里装 pnpm 依赖，慢且不可复现 | `npm install -g serve@14.2.8` |
| pnpm 版本浮动 | `corepack prepare pnpm@latest` | 固定 `pnpm@12.14.0`（锁文件由它解析） |

### 3.3 `NEXT_PUBLIC_*` 必须在构建期给（重要）

这是自建部署最容易踩的坑：`NEXT_PUBLIC_*` 会被**内联进 JS 产物**，容器启动时再设环境变量没用。

- `docker-compose.yml` 里已把它们改成 `build.args`；
- 想换 API 地址/密钥，必须**重新 build**，不是 `docker compose restart`。

> 安全提醒：`NEXT_PUBLIC_*` 等同于公开可见。把服务端 API Key 写进去等于把 key 发给每个访客。项目自身就是这么设计的（方便朋友直接用），自己用没问题，对外公开请谨慎。

## 4. 任意静态托管（nginx / Caddy / 对象存储）

把 `out/` 整个拷过去，然后配置「无扩展名路径 → 对应 .html」：

```nginx
server {
  listen 80;
  root /var/www/storyweft/out;
  index index.html;

  # /character → /character.html，找不到就交给 404 页
  location / {
    try_files $uri $uri.html $uri/ =404;
  }

  # 带 hash 的构建产物，可以长缓存
  location /_next/static/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
  }

  error_page 404 /404.html;
}
```

Caddy 等价写法：

```
example.com {
    root * /var/www/storyweft/out
    try_files {path} {path}.html {path}/index.html
    file_server
}
```

对象存储（OSS/S3/R2）注意两点：① 开启「静态网站托管」并配置 404 文档；② 一般没有 clean-URL 能力，需要把 `/character` 之类的深链改成 `/character.html`，或前置 CDN 做 rewrite。

## 5. 构建与部署的实测记录（2026-11-30）

| 检查项 | 命令 | 结果 |
|---|---|---|
| 依赖安装（可复现） | `pnpm install --frozen-lockfile` | ✅ exit 0 |
| 类型检查 | `npx tsc --noEmit` | ✅ exit 0，无报错 |
| 生产构建 | `pnpm build` | ✅ `✓ Exporting (3/3)`，产出 4 个路由 |
| 构建产物 | `out/` | `/`、`/character`、`/character-cards`、`404.html` + `_next/` |
| 静态服务（正确姿势） | `npx serve out -l 3111` | ✅ 深链正常，未知路径 404 |
| 静态服务（SPA 姿势） | `npx serve -s out -l 3112` | ❌ 全部回首页（已废弃该用法） |
| **Linux 全链路构建** | WSL2 Ubuntu + Node v20.18.1 + pnpm 12.14.0，源码放在纯 Linux 路径 | ✅ `--frozen-lockfile` RC=0 / `pnpm build` RC=0 / `Exporting (3/3)`，四个路由 HTML 齐全（`install` 在 WSL 上耗时 25 分钟，是网络慢，非构建问题） |
| **pnpm 10 兼容**（推演 Vercel 可能用的版本） | `npx pnpm@10.17.0 install --frozen-lockfile` | ✅ exit 0 —— 「Ignored build scripts」只是**警告**，不是错误（pnpm 12 才会硬报错，但我们已声明 `allowBuilds`） |
| 模块路径大小写（Linux 杀手） | 静态扫描 373 个 `@/` 导入 + 70 个相对导入 | ✅ 0 处大小写不匹配或无法解析 |
| `public/` 资源引用 | 静态扫描 44 处 `"/xxx.ext"` | ✅ 全部存在（并补上了缺失的 `og-image.jpg`） |
| **Docker 镜像（后端）** | WSL2 Ubuntu 26.04 + Docker Engine 29.1.3：`docker compose build server` + `docker compose up -d server` | ✅ 镜像 189 MB；`/healthz` 经端口发布返回 `{"ok":true,"dataDir":"/data"}`；`docker compose exec` 容器内也正常；`down -v` 清理干净 |
| **Docker 容器内的 API** | 注册 → 写集合 → 读回 → blob 上传下载 | ✅ 集合写入落盘为 `u-<用户>/collections/characters_record.json`（带缩进的 JSON）；blob 8 KB 往返 `cmp` 字节一致；`users.json` 里只有 salt + hash，无明文口令 |
| **Docker 镜像（前端）** | `docker compose build web`（WSL2 + Docker 29.1.3） | ✅ 257 MB，深链 `/character-cards`、`/character` 均 200。**首次构建暴露了一个真 bug**：`corepack prepare pnpm@12.14.0` 在 node:20.12-alpine 上静默失败，已改用 `npm i -g pnpm`（见 §10.2） |

构建输出（供对照）：

```
Route (app)                              Size  First Load JS
┌ ○ /                                 4.04 kB         169 kB
├ ○ /_not-found                         138 B         102 kB
├ ○ /character                         664 kB        1.03 MB
└ ○ /character-cards                  20.2 kB         200 kB
```

> 构建偶发 `Error: UNKNOWN: unknown error, open 'out\404.html'` —— Windows 上杀毒软件/索引服务短暂占用刚写入的文件所致，删掉 `out/` 重跑即通过（本次即如此）。CI/Linux 不受影响。

## 6. 角色市场（可选功能）怎么配

上游的角色卡仓库已经 404，所以这个功能默认是**关**的：未配置时点「下载角色」会提示"来源未配置"，并给一个「改为导入本地角色卡」的按钮（已用无头浏览器验证）。

想恢复"在线市场"，只要让它指向**你自己控制的静态源**（GitHub raw、对象存储、任意静态站都行）：

```bash
# .env 或构建环境里（NEXT_PUBLIC_* 是构建期内联的，改完必须重新 build）
NEXT_PUBLIC_CHARACTER_CARD_API_URL=https://raw.githubusercontent.com/<you>/<repo>/main/contents.json
NEXT_PUBLIC_CHARACTER_CARD_RAW_BASE_URL=https://raw.githubusercontent.com/<you>/<repo>/main/cards/
```

- `..._API_URL` 需返回数组：`[{"name": "角色名--标签A(标签B).png", "download_url": "...", "sha": "..."}]`
- `..._RAW_BASE_URL` 是下载单张卡的基地址（`<base><文件名>`）；若列表里给了 `download_url` 则优先用它
- 文件名格式决定界面上的名字与标签：`显示名--题材(题材).png`

**验证这条路径没坏**（脚本自带假市场服务）：

```powershell
# 用指向本地假市场的地址构建
$env:NEXT_PUBLIC_CHARACTER_CARD_API_URL="http://localhost:3130/contents"
$env:NEXT_PUBLIC_CHARACTER_CARD_RAW_BASE_URL="http://localhost:3130/raw/"
pnpm build
npx serve out -l 3126

# 另开终端
npm install --no-save playwright-core
$env:NODE_PATH="node_modules"; BASE=http://localhost:3126 node scripts/verify-remote-source.mjs
# 期望：REMOTE SOURCE PATH OK（6 项）

# 验完记得用默认配置重新构建，别把 localhost 提交进产物
```

## 7. 已知部署风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 国内直连 Vercel 不稳 | 页面加载慢/超时 | 自建 Docker 或挂 CDN |
| PWA 缓存（`NetworkFirst` + `skipWaiting`） | 更新后个别用户仍拿到旧 chunk | 发版后提示刷新；后续可改用 `revision` 精确预缓存 |
| 社区内容源已消失 | 角色市场/预设仓库 404（已改为可选配置 + 本地导入） | 见 `docs/handoff/ASSESSMENT-2026-11-30.md` |
| 账号服务已停运 | 邮箱登录不可用，仅游客模式 | 已改为「未配置即明确报错」，不再向 `undefined/...` 发请求 |
| 无服务端 | 不能托管 API Key、不能做多用户隔离 | 定位为「自带 Key 的本地工具」，或自建反代 |

## 8. Vercel：换仓库与自动部署

### 8.1 现状（2026-12-01 起）

- 新仓库 <https://github.com/yichangxue/softlore> 已经建好并推完历史。
- 旧仓库 `yichangxue/Narratium.ai` **已 archive（只读）**，不会再有推送，
  `vercel.json` 现在是有意保留的：按 §11 的策略，**自动部署默认关闭**，发布是手动动作。
- 需要知道它的副作用：`"deploymentEnabled": { "main": false }` 会**静默阻止部署**，
  表现为"推了代码但什么都不发生"。这是刻意的（见 §11），不是故障。

### 8.2 能不能把已有 Vercel 项目改成连新仓库？—— 可以

Vercel 官方文档明确写了 Git 连接可以换（[Deploying GitHub Projects with Vercel](https://vercel.com/docs/git/vercel-for-github)：
"If you'd like to connect your Vercel Project to a different GitHub repository or disconnect it,
you can do so from the Git section in the Project Settings."）。

**面板操作**：

1. Vercel → 你的项目 → **Settings** → **Git**
2. Connected Git Repository 一栏点 **Disconnect**
3. 再点 **Connect Git Repository** → GitHub → 选 `yichangxue/softlore`
   - 列表里看不到就点 **Adjust GitHub App Permissions**，把 Vercel 的 GitHub App 授权到这个新仓库
4. 回 Deployments 点 **Redeploy**，或随便推一个提交

**CLI 操作**（等价）：

```bash
vercel git disconnect
vercel git connect https://github.com/yichangxue/softlore.git
```

**换连之后保留什么、丢什么**：

| 保留 | 说明 |
|---|---|
| 项目本身、域名、环境变量、构建配置 | 都挂在项目上，不跟着仓库走 |
| Deployment 历史 | 旧记录仍在 |

| 会变 | 说明 |
|---|---|
| 触发来源 | 从此只认新仓库的推送 |
| Git 集成权限 | 需要 Vercel GitHub App 对新仓库有访问权（第 3 步） |

> 如果不想动老项目，也可以**直接新建一个项目**导入 `yichangxue/softlore`，再把域名迁过去。
> 两种都行；换连更省事，因为域名和环境变量不用重配。

### 8.3 想临时暂停自动部署怎么做

| 方式 | 怎么做 | 特点 |
|---|---|---|
| A. 仓库里声明 | `vercel.json` 写 `"git": { "deploymentEnabled": { "main": false } }` | 跟着代码走；**记得及时删除，否则会挡住后续部署** |
| B. 面板断开 | Settings → Git → Disconnect | 最彻底，一次点击 |
| C. 跳过构建 | Settings → Git → Ignored Build Step 填 `exit 0` | 保留连接，但每次构建被跳过（仍会产生 deployment 记录） |

### 8.4 迁移到新仓库后的行为

- **只是给仓库改名**（GitHub rename）→ Vercel 会跟着重定向，**仍然会部署**。
- **新建一个仓库**（不同 URL）→ 旧项目仍连在旧仓库上（旧仓库已 archive，不会再部署）；
  要么按 8.2 换连，要么新建项目。

## 9. 可选后端（账号与服务器存储）

前端本身是纯静态应用，**不装后端也能完整使用**（数据在浏览器 IndexedDB）。后端只在这一种
需求下才需要：想让数据存在服务器、能在多台设备看到同一份。

### 启动

```bash
pnpm server                      # 等价于 node server/index.mjs
PORT=8787 DATA_DIR=./data pnpm server
```

- 零依赖：只用 Node 内置模块，不需要数据库、不需要编译工具链
- 数据是**纯文件**：`data/users.json`、`data/sessions.json`、`data/u-<用户名>/collections/*.json`、
  `data/u-<用户名>/blobs/*`。出问题直接用编辑器打开看，备份就是拷目录
- 口令用 scrypt 加盐存储；会话令牌只把 sha256 落盘（聊天内容按需求不加密，口令另说）

### 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz` | 健康检查 |
| POST | `/api/register` | `{username,password}` → `{username,token}` |
| POST | `/api/login` | 同上；失败统一 401，不区分"用户不存在/口令错" |
| POST | `/api/logout` | Bearer 令牌失效 |
| GET | `/api/me` | 当前用户 |
| GET/PUT | `/api/collections/:name` | 整集合读写（`{rows: [...]}`） |
| GET | `/api/blobs` | 列举 key |
| GET/PUT/DELETE | `/api/blobs/:key` | 头像等二进制 |

环境变量：`PORT`（默认 8787）、`DATA_DIR`（默认 `./data`）、
`ALLOWED_ORIGINS`（逗号分隔，默认 `*`；放公网时务必收紧成你的前端域名）。


### 限速（放公网前请确认）

`/api/login` 与 `/api/register` 有内存滑动窗口限速，默认对单个 IP：

| 变量 | 默认 | 含义 |
|---|---|---|
| `LOGIN_MAX_FAILURES` | 10 | 每个窗口允许的登录失败次数 |
| `LOGIN_WINDOW_MS` | 300000（5 分钟） | 窗口长度 |
| `REGISTER_MAX` | 20 | 每个窗口允许的注册次数 |

超过阈值返回 **429 + `Retry-After`**，并且**在被限流期间即使口令正确也拒绝**——不给爆破
留窗口。登录成功会清零该 IP 的失败计数。

注意：计数在内存里，进程重启清零；多实例部署时各实例独立计数。自用规模够，真要多实例
再考虑外部存储。

### 测试

```bash
pnpm server:test      # node:test，起真实子进程 + 临时数据目录，14 条断言
```

### 注意

- 后端**目前只提供 API**，前端的"切到服务器存储"开关还没接上（路线图 M3 剩余部分）。
- 反向代理要记得把 `/api/*` 与二进制 body 一起转发，并给足 body 大小（默认上限 32 MB JSON / 16 MB blob）。

## 10. Docker Compose 部署（前端 + 可选后端）

仓库里有两个镜像：

| 镜像 | Dockerfile | 作用 |
|---|---|---|
| 静态站 | `Dockerfile` | `next build` 的静态产物 + `serve`，**不装后端也能完整使用** |
| 可选后端 | `server/Dockerfile` | 零依赖 Node 服务，数据在 `/data` 卷里 |

```bash
docker compose up -d web      # 只要静态站
docker compose up -d          # 静态站 + 后端
```

- 后端地址：`http://<host>:8787`，健康检查 `/healthz`
- 数据卷：`softlore-data` → 容器内 `/data`。**备份就是 `docker run --rm -v softlore-data:/data -v $PWD:/backup alpine tar czf /backup/softlore-data.tgz /data`**
- 前端里打开「设置 → 存储位置」，把服务器地址填成 `http://<host>:8787`（或同域反代后的域名）即可
- 放公网时把 `ALLOWED_ORIGINS` 从默认 `*` 收紧成前端域名

### 同域反代（推荐）

静态站与后端同域可以少一层 CORS：

```nginx
location /api/ { proxy_pass http://server:8787; }
location /healthz { proxy_pass http://server:8787; }
location / { try_files $uri $uri.html $uri/ =404; }   # 静态导出必须这样映射
```

> ⚠️ **验证状态**：本机没有 Docker，镜像**构建本身尚未实测**。已完成的是等价验证：
> 把 `server/` 按 Dockerfile 的布局单独拷到空目录、用同样的 `CMD`（`node server/index.mjs`）
> 与 `HEALTHCHECK` 命令跑起来，注册 / 写集合 / 读回 / 落盘全部正常，说明镜像里没有
> 隐藏的路径依赖或未声明的依赖。`docker-compose.yml` 的 YAML 结构已解析校验。

## 10. Docker 实测记录（2026-12-01）

这一节记录**真的把两个镜像都构建并跑起来**的结果。

### 10.1 结果总览

| 镜像 | 构建 | 体积 | 运行 |
|---|---|---|---|
| `softlore-server` | ✅ 39 秒 | 189 MB | ✅ `/healthz` → `{"ok":true,"dataDir":"/data"}` |
| `softlore-web` | ✅ 8 分 23 秒（首次，含 `pnpm install` + `next build`） | 257 MB | ✅ `/`、`/character-cards`、`/character` 全部 HTTP 200 |

`docker compose up -d` 同时起两个服务：web 的 3000 与 server 的 8787 都通，
`docker compose down -v` 干净清理网络与卷。

### 10.2 构建时抓到的真 bug：corepack 静默失败

**这是验证的价值所在** —— 之前"未验证"的 Dockerfile，第一次真构建就挂了：

```
Error: Cannot find module '/root/.cache/node/corepack/v1/pnpm/12.14.0/bin/pnpm.cjs'
```

原因：`node:20.12-alpine` 自带 **corepack 0.25.2**，执行
`corepack prepare pnpm@12.14.0 --activate` 时它打印 "Preparing ... for immediate
activation..."，然后**什么也没装**——下一步 `pnpm install` 直接找不到模块。

修法（已提交）：删掉 corepack，改成

```dockerfile
RUN npm install --global pnpm@12.14.0
```

实测 pnpm 12.14.0 在 Node 20.12 上完全能跑，且这条路径是确定的。

**教训**：`corepack prepare` 的失败是**静默的**——它返回 0，只在下一步才炸。
除非实际构建一次，否则永远发现不了。

### 10.3 容器内 API 行为：已验证

| 操作 | 结果 |
|---|---|
| `POST /api/register` | 201，返回 token；`/data/users.json` 里只有 **salt + hash**，没有明文 |
| `PUT /api/collections/characters_record` | 204；落盘到 `/data/u-dockertest/collections/characters_record.json`（缩进过的 JSON） |
| `GET /api/collections/characters_record` | 读回内容与写入一致 |
| `PUT /api/blobs/avatar-abc123.png`（8 KB 随机字节） | 204；`GET` 回来 `cmp` **字节一致** |
| blob key 白名单 | 非 ASCII key（`avatar-测试.png`）返回 **404** —— 符合预期，路径白名单生效 |
| `HEALTHCHECK` | start-period 之后转为 `healthy` |

### 10.4 compose 项目名

原 compose 没写 `name:`，项目名会取目录名（本仓库目录叫 `Narratium`），
镜像就变成 `narratium-web` / `narratium-server`。已加：

```yaml
name: softlore
```

现在镜像与容器统一是 `softlore-*`。

### 10.5 WSL2 里跑 Docker 的两个坑（与项目无关）

**① Docker Hub 直连超时**（国内链路）。配镜像加速：

```json
{ "registry-mirrors": ["https://docker.1panel.live", "https://dockerproxy.net"] }
```

**② 默认 NAT 网桥起不来，但用 legacy iptables 可以修好**

现象：

```
failed to add jump rules to ipv4 NAT table
iptables v1.8.11 (nf_tables): Extension addrtype revision 0 not supported, missing kernel module?
```

WSL2 内核（5.10.16.3-microsoft-standard-WSL2）里 **nft 后端用不了**，但 **legacy 后端可用**：

```bash
update-alternatives --set iptables /usr/sbin/iptables-legacy
update-alternatives --set ip6tables /usr/sbin/ip6tables-legacy
sysctl -w net.ipv4.ip_forward=1
# 然后正常启动 dockerd（不需要 --iptables=false）
```

切过去之后 `dockerd` 用默认参数就能起，**容器可以访问外网**
（实测容器里 `fetch('https://registry.npmjs.org/next')` 返回 200），
这也正是能构建 `web` 镜像的前提。

> 上一版文档写的"容器不能出网、web 镜像造不出来"是因为当时用了
> `--iptables=false` 的绕法。legacy 后端解决了这个问题，结论已更正。

### 10.6 云服务器上的最短路径

```bash
git clone git@github.com:yichangxue/softlore.git && cd softlore
export ALLOWED_ORIGINS=https://你的域名     # 别留默认的 *
docker compose up -d --build
```

数据在 `softlore_softlore-data` 卷里，备份：

```bash
docker run --rm -v softlore_softlore-data:/data -v "$PWD":/backup busybox \
  tar czf /backup/softlore-$(date +%F).tar.gz -C /data .
```


## 11. 发布策略与预算（默认关闭自动部署）

### 11.1 策略

**开发期间 Vercel 自动部署默认关闭**，只在不重要的时候不用它；

**重要更新才手动发布一次**。这样做有两个理由：

1. 免费版（Hobby）是 **100 次部署 / 滚动 86400 秒**，见 §11.2；日常每次 push 都触发会很浪费；
2. 开发中的中间状态不该出现在线上。

实现方式：仓库根 `vercel.json`

```json
{ "git": { "deploymentEnabled": { "main": false } } }
```

推 main **不会**触发部署；要发布时**手动**来一下（二选一）：

| 方式 | 操作 | 说明 |
|---|---|---|
| 面板 | Vercel → 项目 → Deployments → 目标提交 → **Redeploy** | 手动部署**不受** `deploymentEnabled` 限制 |
| CLI | `vercel --prod` | 需要先 `vercel link` |

> ⚠️ 注意：`deploymentEnabled` 只关掉 **main 分支**的自动部署。给其它分支开 PR 仍可能产生
> **preview deployment**（未列出的分支默认是开启的），preview 也计入预算。
> 本项目是 main-only 工作流，正常情况下不会碰到。

### 11.2 预算到底怎么算（别按自然日算）

Vercel 官方社区的说法：

> "You are able to deploy 100 times every **86400 seconds** (1 day)...
> It is every 86400 seconds window, so ideally should reset **1 day after the first
> request in the previous window**."
> —— <https://community.vercel.com/t/daily-build-limit-not-resetting-when-does-it-actually-reset/25659>

所以它**不是"每天 0 点重置"，也不是 UTC 自然日**，而是**滚动 24 小时窗口**：
如果你在一小时内把 100 次用光，就要再等 23 小时，不看你所在的时区。

另一个容易搞错的点：**这个额度是账号级的，不是项目级的**。你账号下所有项目
（包括那些早就忘了的旧项目）的部署次数**合起来**算这 100 次。脚本因此默认统计整个账号，
并在输出里列出项目分布，方便看出是谁在吃额度。

触发上限时的报错长这样：

```
Resource is limited - try again in 1 hour
(more than 100, code: api-deployments-free-per-day)
```

### 11.3 记账脚本

```bash
pnpm vercel:budget           # 看最近 24 小时用了多少、下个名额什么时候释放
node scripts/vercel-budget.mjs record   # 手动记一次发布
node scripts/vercel-budget.mjs check    # 额度耗尽时退出码 1（可放进发布脚本前置检查）
node scripts/vercel-budget.mjs reset    # 清空本地台账
```

两种数据来源：

| 情况 | 数据来源 | 准确性 |
|---|---|---|
| 设了 `VERCEL_TOKEN` | 直接查 Vercel API（`/v6/deployments`） | **以线上为准**，含你在面板手动点的 Redeploy |
| 没设 | 本地台账 `.vercel-budget.json`（已 gitignore） | 只记录"我们自己发起的"，面板手动部署**看不到** |

`VERCEL_PROJECT` 默认**不设**（= 统计整个账号）。只有你显式设成某个项目名时才会过滤，
那时数字会偏少，脚本会明确警告。

> **国内网络注意**：`api.vercel.com` 解析到 76.76.21.21，这个 IP 在部分网络下**完全不通**
> （实测连续 6 次全失败，而 `vercel.com` 主站 200）。脚本为此内置了多层兜底：
> fetch → curl 直连 → `curl --resolve` 到 vercel.com 的 CDN IP → 若干可通的 anycast IP。
> 只要有一层通就能拿到真实数据，你会看到一行 `ℹ️ 直连不通，已用 --resolve … 取到数据`。

### 11.4 配置 Vercel token（一次即可）

不想看文档也行，脚本自带说明：

```bash
pnpm vercel:budget setup
```

**① 创建 token**

1. 打开 <https://vercel.com/account/tokens>（头像 → Settings → Tokens）
2. **Create**，名字随意，例如 `softlore-budget`
3. **Scope** 三选一：

   | Scope | 范围 | 建议 |
   |---|---|---|
   | Full Account | 整个个人账号 | 本项目够用、最省事 |
   | Team / All Projects | 团队下所有项目 | 有多团队时 |
   | 某个 Project | 只限 softlore | 最安全（2026-07 起支持） |

4. **Expiration** 选个期限（如 90 天），到期前记得换
5. Create 后**立刻复制**——关掉页面就看不到明文了

**② 存起来（脚本按这个顺序找）**

| 顺序 | 位置 | 说明 |
|---|---|---|
| 1 | 环境变量 `VERCEL_TOKEN` | 临时 / CI 用 |
| 2 | 文件 `~/.dsh/vercel-token.txt` | **推荐**，与 GitHub token 同一套习惯；文件里就一行 token |

**③ 验证**

```bash
pnpm vercel:budget
```

看到 `数据来源 : Vercel API（线上真实数据）` 就说明接通了。
如果看到 `403：token 无权访问该项目`，就是 scope 没覆盖到 softlore。

> token 只在本地用，**不要提交进仓库**；`.vercel-token.txt` 不在仓库里，不会被误推。

### 11.4 和 §8 的关系

- §8 讲**怎么换仓库 / 怎么临时暂停**；
- 本节讲**长期策略**：闸门默认就关着，部署是"手动动作"而不是"推送副作用"。
- 之前删除 `vercel.json` 是因为旧仓库要迁走；现在新仓库按这套策略把闸门**加回来了**，
  并且是有意长期保留的——别再当成"忘了删的历史遗留"。

## 12. 本地打开网站（最省事的方式）

```powershell
pnpm local          # 起静态服务并自动打开浏览器 → http://localhost:4173
```

或者**双击仓库根目录的 `打开网站.cmd`**（桌面上也有一个「Softlore 本地预览」快捷方式）。

它做三件事：

1. `out/` 不存在就自动 `pnpm build`；
2. 起一个零依赖静态服务器（`scripts/serve-local.mjs`）；
3. 打开默认浏览器。

不用 `npx serve` 的原因：静态导出每个路由是独立 HTML，`serve -s` 会把深链全打回首页
（这个坑踩过），而且 `npx` 需要联网拉包。

## 13. 线上部署记录

2026-12-01 用 Vercel CLI 部署成功（项目 `softlore`，已关联 GitHub 仓库）：

| 项 | 值 |
|---|---|
| 生产地址 | <https://softlore.vercel.app> |
| 部署专属 | `https://softlore-2w9yawykp-yichangxueya.vercel.app` |
| 状态 | `READY`（Vercel API 确认） |
| 构建 | 2 分钟，`✓ Generating static pages (6/6)` |

### ✅ 自定义域名可用（推荐入口）

`nai.pubowei.cn` 已绑到本项目（Vercel API 确认 `verified: true`），实测：

| 路径 | 状态 |
|---|---|
| `/` | 200 |
| `/character-cards` | 200 |
| `/logo-softlore.png` | 200 |

**为什么它能通、而 `*.vercel.app` 不能**：封锁是针对 `*.vercel.app` 这个**主机名**（SNI 层），
换一个域名就绕开了。所以**请用 <https://nai.pubowei.cn> 访问线上版本**。

> 绑定过程中发现该域名原先挂在旧项目 `narratium-ai` 上，已解绑并迁到 `softlore`。
> 同时补了环境变量 `NEXT_PUBLIC_BASE_URL=https://nai.pubowei.cn` 并重新部署，
> 否则 `og:image` 和 `hreflang` 会指向 `http://localhost:3000`。

### ⚠️ `*.vercel.app` 在这台机器上访问不了

实测结论（三条独立证据）：

- 系统 DNS 返回 `174.36.196.242`，而 DoH（doh.pub）返回真实 IP `216.198.79.131` / `64.29.17.131`
  → **DNS 污染**
- 用真实 IP `--resolve` 直连：**000**（超时）
- 试 Vercel 自有 CDN 边缘 IP（`64.239.123.x`、`76.76.21.x`）：**全部 000**

同时 `vercel.com` 本身是 **200**。所以是**针对 `*.vercel.app` 主机名的封锁**（SNI 层）。

**能用的做法**：挂代理/VPN、用手机流量试、或绑自己的域名（换掉 `*.vercel.app` 这个 SNI）。
**不能用**：改 hosts（封的是主机名不是 IP，而且 hosts 也需要管理员权限）。

日常自用建议直接用 §12 的本地预览——数据本来就在浏览器本地，功能完全一样。

### 部署命令（本机网络需要代理）

这台机器 `api.vercel.com` 也不通（解析到 76.76.21.21，不可达）。可用仓库自带的小代理绕过：

```powershell
# 终端 1：起代理（把 api.vercel.com 转到可达的 CDN IP）
node scripts/local-connect-proxy.mjs --port 8899

# 终端 2：部署
$env:HTTPS_PROXY="http://127.0.0.1:8899"
npx vercel deploy --prod --yes --token $env:VERCEL_TOKEN
```

> 这个代理只监听 127.0.0.1、不做鉴权、只在当前会话用，**不要设成系统代理**。
