# 仓库策略：从 fork 转为独立项目 / Repo Strategy

> **✅ 已执行（2026-12-01）**：新仓库 <https://github.com/yichangxue/softlore> 已创建（`fork: false`，无 fork 标签），完整历史与 tag 已推送，`origin` → softlore、`legacy-origin` → 旧 fork、`upstream` → 已归档上游。

> 要求来源：原消息第 7 项「原项目已归档，更新的代码不可合并回原项目的分支，是否可新建仓库（当前 GitHub 仓库显示为 fork 状态），在表明 fork 来源的前提下，以新项目进行更新，如 SillyTavern 与 Tavern 的关系」。

## 1. 现状（实测）

| 项 | 值 |
|---|---|
| 本地仓库 | `D:\000_蒲博伟_01_个人文件\GitHub\261130 Narratium.ai\Narratium`（外层目录只是壳，仓库在 `Narratium\`） |
| 远端 | `origin` → `https://github.com/yichangxue/softlore` |
| 分支 | `main`，跟踪 `origin/main`，HEAD = `0558a2f`（上游最后一次提交，2025-09-26） |
| fork 状态 | GitHub API `fork = true` |
| 上游 parent | `HappyFox001/AI-Chat`（`archived = true`） |
| 上游现状 | `Narratium/Narratium.ai` 亦 `archived = true`，两者 `pushed_at` 同为 `2026-03-30T03:30:03Z` —— 即同一仓库的「改名后 / 改名前的名字」，未鉴权 API 60 次/小时后已限流，故 id 未能核对 |
| 结论 | 上游已归档停更，**无法向上游提 PR，也没有合并回上游的路径** |

## 2. 三条路线

### 路线 A：继续用这个 fork 推送（不推荐）

- 表面上最省事，push 就行。
- 但 GitHub 会永久标注 `forked from HappyFox001/AI-Chat`，访客第一眼会以为是「上游的镜像/分支」，与「独立维护的新项目」定位冲突；
- Issues / PR / Releases 都挂在 fork 名下，未来有人向上游开 PR 会石沉大海；
- 且 fork 身份会让人误以为你的改动会被上游采纳 —— 上游已 archived，这是不可能的。

### 路线 B：新建独立仓库，保留 fork 来源声明（推荐 ✅）

这就是 SillyTavern ↔ Tavern 的关系处理方式：**代码谱系公开、项目身份独立**。

好处：
1. 仓库不再是 fork，没有 "forked from" 标签，定位清晰；
2. 完整保留上游提交历史（`git log` 一路可查，是最好的来源证明）；
3. 需要一个只读的 `upstream` remote，万一上游还有零散修复，可以 `cherry-pick`；
4. `LICENSE` 的署名条款靠 README + 页脚链接满足，与仓库身份无关。

### 路线 C：从 fork 再 fork 一个（画蛇添足）

GitHub 上 fork 一个 fork，仍然带 `forked from` 标签，问题同 A。放弃。

## 3. 路线 B 落地步骤

前置：需要 GitHub 写权限凭据（见第 5 节，本机目前**没有**）。

```powershell
# 0. 目录（外层是壳，仓库在子目录）
cd 'D:\000_蒲博伟_01_个人文件\GitHub\261130 Narratium.ai\Narratium'

# 1. 在 GitHub 网页上新建空仓库（不要勾 README / .gitignore / LICENSE），
#    名字建议见 NAMING.md，例如 storyweft（private/public 自行决定）

# 2. 把原来的 fork 降级为只读 upstream
git remote rename origin upstream
git remote set-url --push upstream DISABLED_archived_upstream
git remote add origin https://github.com/yichangxue/storyweft.git

# 3. 全量历史推过去（不是只有 main —— 保留 tag 与所有分支才有完整谱系）
git push -u origin main
git push origin --tags
git push origin --all

# 4. 之后 origin 是自家主仓，upstream 只用于查阅/挑拣
git fetch upstream --tags
```

> 如果新建仓库时误勾了自动初始化（生成了 README），先 `git pull --rebase origin main` 或强推 `git push -u origin main --force`（新仓库自己用，安全）。

**必须同时补的文件**：`FORK-NOTICE.md`

```markdown
# Fork Notice

This project is an independent fork of **Narratium.ai** (formerly
`HappyFox001/AI-Chat`), which was archived by its authors.

- Upstream (archived): https://github.com/Narratium/Narratium.ai
- Fork point: commit <上游最后提交 sha>
- Independent maintenance started: 2026-12

Code is licensed under AGPL-3.0 as declared in `LICENSE`; the original
attribution requirement ("Powered by Narratium.ai") is honoured in the app
footer. Brand assets of the original project are not used.
```

README 顶部也加一行同样意思的说明（中英各一句即可）。

## 4. 不要做的事

- ❌ 指望 GitHub 提供「脱离 fork 网络」按钮 —— 没有这个功能，只能新建仓库；
- ❌ 直接把 fork 改名为新项目名然后当独立项目用 —— 名字变了、`forked from` 标签还在；
- ⚠️ 删除旧 fork 前想清楚：会丢失该 fork 现有的 star / watch / 已开的 issue（目前 `stars = 0`，影响很小，但 issue 若有内容需要迁移）。

## 5. 推送凭据：当前是硬阻塞

实测结果（2026-11-30 21:0x）：

| 测试 | 结果 | 结论 |
|---|---|---|
| `git ls-remote --heads origin` | 成功（1.2s，3/3 次） | 网络可达、匿名读正常 |
| `git fetch --dry-run origin` | 第 1 次 `Recv failure: Connection was reset`，第 2 次成功 | 链路抖动，重试可过 |
| `git push --dry-run origin main` | 3/3 次失败：`could not read Username` / `Failed to connect` | **没有凭据 + 网络抖动** |
| `git credential fill`（github.com） | `Cannot prompt because user interactivity has been disabled` | GCM 里没有存储的 GitHub 凭据 |
| `GITHUB_TOKEN` 环境变量 | 无 | HMAC/API 走匿名，已触发 60 次/小时限流 |
| `gh` CLI | 未安装 | — |

**结论**：读（pull）没问题；**写（push）在本机当前非交互环境下不可用**。

**但有个好消息（轮次 3 补充实测）**：本机**已经有 SSH 密钥**，而且 `~/.ssh/config` 已把 `github.com` 指到 `ssh.github.com:443`（绕墙配置就绪）：

```
~/.ssh/id_ed25519      存在（2026-11-05 生成）
~/.ssh/config          Host github.com → HostName ssh.github.com / Port 443 / IdentityFile id_ed25519
ssh -T git@github.com  → Permission denied (publickey)   ⚠️ 说明公钥没加到 GitHub
```

公钥内容：

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOZZWCYv7udsfqec140yZLShsWYzio+Xzxik8vPk49Ly pubowei@qq.com
```

所以最短路径不是造 PAT，而是**把这行公钥加到 <https://github.com/settings/ssh/new>**（注意确认加到的账号是 `yichangxue`）。加完后：

```powershell
git remote set-url origin git@github.com:yichangxue/softlore.git
ssh -T git@github.com            # Hi <user>! You've successfully authenticated...
git push --dry-run origin main   # Everything up-to-date
```

如果 SSH 不通（企业网络封 22 端口也已被上面的 443 配置规避），再考虑 PAT：

1. **PAT**：GitHub → Settings → Developer settings → Personal access tokens → 勾 `repo`（或细粒度 `Contents: read/write`）→ 生成后写入凭据管理器：
   ```powershell
   git config --global credential.helper manager
   'https://<user>:<token>@github.com' | git credential approve
   ```
2. **`gh` CLI**：装 `gh`，`gh auth login` 一次搞定，并 `gh auth setup-git`。

网络抖动补充（不是鉴权问题，别误判）：

```powershell
git config --global http.postBuffer 524288000
git config --global http.lowSpeedLimit 1000
git config --global http.lowSpeedTime 60
# 或改走 SSH over 443
```

## 6. 授权与合规联动

- 新仓库不继承 fork 关系 ≠ 不继承许可证义务：AGPL-3.0 + 署名条款照样生效；
- 页脚 `Powered by Narratium.ai` 链接保留（`components/Sidebar.tsx:383`）；
- 改名后才可以用自己的品牌；换 Logo 时别把原 Logo 一起带进商业部署；
- 详见 `LICENSE-REVIEW.md`。


### 已经准备好一条命令

新仓库建好之后（网页建空仓库，或给 `repo` 权限的 token 让 API 建），执行：

```powershell
node scripts/migrate-to-new-repo.mjs --new-url git@github.com:<you>/softlore.git            # 先看计划
node scripts/migrate-to-new-repo.mjs --new-url git@github.com:<you>/softlore.git --apply    # 真执行
```

脚本会：检查工作区干净 → 旧 `origin` 改名 `legacy-origin`（不删）→ 加只读 `upstream` 保留谱系
→ `origin` 指向新仓库 → 推全部分支与标签 → 校验远端 `main` == 本地 HEAD。
