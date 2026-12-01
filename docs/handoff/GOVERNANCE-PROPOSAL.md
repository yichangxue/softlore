# 治理方案：已采纳方案 A（弃用 CLA，改用 DCO）

> **状态：已执行。** 项目所有者决定「弃用」上游那份 CLA，采用 DCO。
> 依据见 `LICENSE-REVIEW.md` 第 3.5 节；执行记录见 `NIGHT-LOG.md`「轮次 14」。

## 0. 已做的改动

| 动作 | 结果 |
|---|---|
| 删除 `CLA.md` | 已 `git rm`（历史里仍可追溯） |
| 新增 `DCO` | Developer Certificate of Origin 1.1 全文 + `git commit -s` 说明 |
| 重写 `CONTRIBUTING.md` | 去掉 CLA 与失效的上游链接，改为 sign-off 流程 + 本地检查清单（含三个浏览器验证脚本） |
| 保留 `LICENSE` | 原样不动（AGPL-3.0 + 社区内容许可 + 品牌与署名要求） |

## 1. 原状（留作记录）

| 文件 | 内容 | 问题 |
|---|---|---|
| `CLA.md` | 贡献者须把「永久、不可撤销、可商业使用、可再许可、可闭源发布」的权利授予 **Narratium 项目** | 授权对象是上游品牌方，不是你；且允许闭源商业化，与 AGPL 社区立场冲突 |
| `CONTRIBUTING.md` | 要求先签 CLA 再提 PR（链接指向已归档的上游） | 上游已归档，链接失效；继续要求签一份你无权收取的协议会产生法律歧义 |

## 2. 建议（二选一）

### 方案 A：弃用 CLA，改用 DCO（推荐）

- 删除 `CLA.md`；
- `CONTRIBUTING.md` 写明：**提交 PR 即表示同意以 AGPL-3.0 授权你的贡献**，并要求 commit 带 `Signed-off-by: Name <email>`（`git commit -s`）；
- 可选：加一个 CI 检查（如 `Tim-8580/dco-check`）保证 PR 都签了。

理由：AGPL 本身不要求 CLA；DCO 是 Linux 内核、GitLab 等主流开源项目的做法，对贡献者负担最小，也不会给未来留下「闭源分支」的法律口子。

### 方案 B：保留一份「双许可友好」的 CLA

如果未来打算像上游那样做闭源商业版，才需要 CLA。但要注意：

- 授权对象必须写成**你/新项目**，不能沿用 Narratium；
- 建议用成熟的模板（如 Apache ICLA），不要自己写；
- 这会显著降低社区参与意愿，个人维护项目一般不划算。

## 3. 如果采用方案 A，需要改的具体文件

1. 删除 `CLA.md`；
2. `CONTRIBUTING.md`：
   - 去掉「先签 CLA」这一步与失效链接；
   - 加一节 `Developer Certificate of Origin`，说明 `git commit -s`；
   - 把上游仓库链接换成当前仓库（等第 7 项拆仓完成后）；
3. `.github/`：可选加 DCO 检查 workflow；
4. `README.md` / `README_EN.md` 的「Contributing」段落同步一句话。

## 4. 我不动手的原因

这是**治理与法律姿态**的选择，不是技术问题：换 CLA 会影响未来所有贡献者的权利安排，应该由项目所有者决定并对外说明。技术侧的准备工作（文案、workflow 样例）可以随时补。
