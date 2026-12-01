# 镜像仓库：名字占位与后续发布

> 最后更新：2026-12-01。
>
> 状态：**占位镜像已准备好，但还没推上去——缺凭据**。详见 §3。

## 1. 为什么要占坑

镜像名在 Docker Hub / ghcr 上**先到先得**。项目现在还在密集开发，正式镜像不该发布
（README 里承诺的东西还没全兑现），但名字被抢走后要嘛改名、要嘛加后缀，都得付代价。

所以先推一个**不含功能代码的空壳镜像**（约 9 KB），把 `softlore` 这个名字登记在
自己账号下，等稳定了再用真镜像覆盖同一个 tag 之外的版本。

## 2. 占位镜像是什么

`docker/placeholder/`：

```
FROM scratch
COPY README.md /README.md
```

带 OCI 标签（来源、许可证），推上去之后看着就像"作者预留了这个名字"，而不是废弃仓库。

真镜像将来是：

| 名字 | 内容 | Dockerfile |
|---|---|---|
| `softlore` | 前端静态站 | 仓库根 `Dockerfile` |
| `softlore-server` | 可选后端 | `server/Dockerfile` |

## 3. 怎么推（一条命令）

脚本已经写好，**默认 dry-run**，加 `--apply` 才真推：

### 方案 A：ghcr.io（GitHub 自己的仓库，推荐）

```bash
# 需要 classic PAT 带 write:packages 作用域
node scripts/publish-placeholder.mjs --registry ghcr --owner yichangxue           # 预演
node scripts/publish-placeholder.mjs --registry ghcr --owner yichangxue --apply   # 真推
```

- 镜像地址：`ghcr.io/yichangxue/softlore:placeholder`
- 免费，和 GitHub 账号绑定，不需要额外注册
- **实测**：现有 PAT（只有 `repo`）能 `docker login` 成功，但 `docker push` 被拒：
  ```
  error from registry: permission_denied: The token provided does not match expected scopes.
  ```
  即只差 `write:packages` 这个作用域。

### 方案 B：Docker Hub

```bash
export DOCKER_USER=<你的用户名>
export DOCKER_TOKEN=<Access Token>
node scripts/publish-placeholder.mjs --registry dockerhub --owner <你的用户名> --apply
```

- 镜像地址：`docker.io/<用户名>/softlore:placeholder`
- 要注册 Docker Hub 账号；Access Token 在 <https://hub.docker.com/settings/security> 建（Read & Write）

## 4. 当前卡点（需要人给凭据）

| 需要什么 | 怎么给 |
|---|---|
| **ghcr**：PAT 加 `write:packages` | <https://github.com/settings/tokens> → 编辑现有 token → 勾上 `write:packages` + `read:packages`，然后重新写回 `~/.dsh/github-token.txt` |
| **Docker Hub**：用户名 + Access Token | 建 token 后设置环境变量 `DOCKER_USER` / `DOCKER_TOKEN` |

**Docker Hub 的名字占用情况没能查证**：这台机器（Windows 与 WSL 两侧都试过）
访问 `hub.docker.com` 一律 HTTP 000，属于网络不可达，不是 404。所以"`softlore` 在
Docker Hub 上是否已被占"**目前未知**，需要在能访问的网络上确认一次。

ghcr 侧：`ghcr.io/yichangxue/softlore` 匿名查询返回 401（与"不存在"和"私有"同形，
无法据此判定是否已占），但从账号历史看应该没有推过任何包。

## 5. 正式发布时要做的事（将来）

1. 前后端镜像都用真实 Dockerfile 构建（已在 WSL2 实测通过，见 `../DEPLOYMENT.md` §10）
2. 打版本 tag，并给 `latest` 一个确定版本，不要推浮动 tag 后又反悔
3. 在 README 里补上 `docker pull` 用法
4. 占位 tag（`placeholder`）可以留着，也可以删掉——注意删掉镜像名不会释放
