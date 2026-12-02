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

## v0.11.0 — 世界书定时效果 · depth 换算 · 换封面

### 换封面（任意角色卡）

角色卡右上角新增「换封面」：选一张图就替换头像，**名字/描述/开场白一个字不动**。
用 `<label>` 包住文件输入做原生关联，不依赖 ref——第一版用 ref 转发点击，在自动化里
根本没法可靠验证。

### 世界书：`depth` 真的按"倒数第 N 条"插入了

之前 `position = @D` 的条目一律贴在 `<userInput>` 之前，`depth` 被忽略。现在按 SillyTavern
的 `populationInjectionPrompts` 反推插入位置（`depth = 0` 在最后一条之后，`depth = N`
后面还隔着 N 条），并能在 `chatHistory` 内部按消息切槽插入，渲染出来的历史除插入块外
一个字符没变。

### 世界书：sticky / cooldown / delay 生效

会话级状态挂在**对话树上**（`timedWorldInfo`），不碰全局 localStorage，同样历史 + 同样状态
→ 同样结果。判定顺序照 ST：`delay` 抑制 → `cooldown && !sticky` 抑制 → `sticky` 直接放行
（不重掷概率）→ 再走 constant / 主键 / 次键 / 概率。

实测（sticky:4 / cooldown:3）：

```
N=0 关键词命中  → [粘性条目, 冷却条目]
N=1..3 无关文本 → [粘性条目]        ← sticky 生效、cooldown 抑制
N=4 关键词命中  → [粘性条目, 冷却条目] ← cooldown 窗口结束
```

### 预设：可以新增自定义提示词了

「+ 添加提示词」→ 复用同一个编辑弹窗（显示名 / role / position / 内容）→ 写回预设。
`identifier` 用 `custom_N` 前缀（保证永不撞进内置槽位——撞进去会把 `{{chatHistory}}` 顶掉），
`position` 取 max+1，`role` 默认 user（追加到末尾时它本来就在 user 侧）。

### 修掉一个由我引入的问题

上一版的「换封面」给每张卡加了 `<input type="file">`，导致三个回归脚本里的
`input[type="file"]` 取到的是换封面输入框而不是导入弹窗那个——导入永远拿不到文件。
现在导入框有稳定的 `data-testid`，脚本按它定位，`pnpm round` 回到 14/14。

### 测试

vitest **298 个用例 / 21 个文件**（本轮新增 43 条）。`pnpm round` 14/14。

仍不生效（编辑器里都标着）：世界书条目的 `role` 注入、`group` / `scanDepth` / 递归 /
`characterFilter*`、`position = 7`（outlet）、正文里以 `User:` 开头的行会被当成新消息。

---

## v0.10.0 — 世界树交互 · 世界书真正生效 · 预设可排序

### 旧封面终于会更新了（主人报的问题）

16 张立绘在 v0.8.0 就重画过了，但**已经播过卡的用户看到的还是旧图**——播种逻辑是
"清单里有、本地没有的才导入"，换图永远不传播。

`manifest.json` 里每张卡加了 `artVersion`，本地记住每张卡装的是哪一版，版本不一致时
**只替换头像图片**，名字/描述/开场白一律不动（那些用户可能改过）。
自己删掉的卡不会被复活。实测：把版本改回 1、头像换成 1KB 假图、描述改成自定义文本后刷新 →
头像刷回 456KB 真图、版本回到 2、**自定义描述保留**、无重复导入（9/9 断言）。

### 世界树交互：五个手滑点

1. **点正文 = 展开/收起**（原来点正文会弹编辑框），编辑收进右上角铅笔按钮；
   内容没改动直接关窗，一次 LLM 都不调
2. 加**缩放控件**与「聚焦当前节点」
3. 标题 `line-clamp-2` + 字数，展开区改**两栏**（左"我说"/右"它回"）
4. 跳转按钮命中区 24×24、跳转后 toast + 居中
5. 聊天页头部加第四个按钮「剧情分支」，并补进新手引导

顺手修了一个连带问题：ReactFlow 点击也会触发 `onNodeDragStop`，随手点十个节点就把十个
节点钉成"手动位置"、自动布局从此摆不动——加了位移阈值。

### 消息级操作条

助手消息 hover 出现：**复制 / 编辑 / 在此开分支**。"在此开分支"复用兄弟分支能力：
把指针挪到该回复的父节点并回填当时的输入，改完发送就长出新版本。

### 编辑消息不再依赖模型

原来是先让模型生成摘要，**摘要失败就整个编辑失败**，而且写入时把 `parsedContent`
整体替换、把 `regexResult` / `nextPrompts` 抹掉。现在：正文先本地落库（断网也成功），
摘要降级成可选二次任务，合并写入。

额外发现：世界树里保存编辑读的是 `modelName / apiKey / modelBaseUrl` 三个**根本不存在的
localStorage key**——这就是摘要过去永远失败的原因。

### 世界书：从"存下来但不用"到真正生效

导入时 20+ 个字段是保存了，但运行时一个都不看，界面上也看不出来。两步：

- **先做"不静默"**：编辑器列出"参与匹配"的开关，以及"存了但未生效"的字段（琥珀色徽标）
- **再对齐 SillyTavern 语义**：`constant` / `selective` + `keysecondary`（四种 selectiveLogic）/
  `disable` / `probability` / `position`（**8 个位置**）/ `insertion_order` /
  `caseSensitive` / `matchWholeWords` / `use_regex`

修掉一个根 bug：旧代码用 `selective !== false` 当"启用"，于是 `selective: false` 的条目
被整条吞掉。

⚠️ **行为变更**：`position` 从 Softlore 旧的 5 值改成 SillyTavern 的 8 值，
老数据里 `position = 2/3/4` 的条目**落点会变**。

仍未生效（编辑器里都标出来了）：sticky / cooldown / delay / group / scanDepth / matchXxx /
递归 / token 预算 / `depth` 的"倒数第 N 条"换算。

### 预设：顺序可调

- 两张写死顺序的数组降级成"缺省回落"，改为按 `position` 排序；实测 user 侧顺序
  从 `jailbreak → chatHistory → dialogueExamples` 修正为 `dialogueExamples → chatHistory → jailbreak`
- 编辑器加**拖拽排序**（独立手柄，不抢按钮点击）
- 编辑弹窗补 `name` / `role` / `position`
- 修掉 `updatePromptInPreset` 用 `{identifier,name,position,...updates}` **重建**条目、
  改一次内容就丢掉 `marker` / `role` / `forbid_overrides` 的老问题

### 测试

vitest **255 个用例 / 20 个文件**（新增 69 条世界书/预设、7 条编辑断网）。
`pnpm round` 14/14。

---

## v0.9.0 — 真流式 · 世界树真分支 · 重开一局

### 真流式输出（默认关闭，可在设置里开）

原来所谓的"流式"是**把已经全部到齐的文本重放成打字动画**——首字延迟等于整个生成时间。
现在打通了整条链（`page.tsx` → `handleCharacterChatRequest` → `DialogueWorkflow` →
`LLMNode` → `LLMNodeTools`），用 `ChatOpenAI({ streaming: true }).stream()` 逐块上屏：

- 首块 **1121ms** 上屏，整体完成 **5539ms**（12 块 × 320ms 的本地假端点实测）
- 开关在「设置 → 模型设置」，键 `softlore_streaming`，**不设 = 关**
- **自动降级**：模型/代理不支持 SSE（回整段 JSON 或中途断线）时，自动换非流式重试一次，
  `console.warn` 一条，用户拿到完整回复而不是半截
- 老打字动画加了闸：`liveStreamed` 的消息不再被回放重打一遍

### 停止生成

- 生成中发送按钮变成「■ 停止生成」，`AbortController` 一路透到 LLM 调用
- **中止按"成功"处理**：已收到的内容照常过正则/插件并落库，标记 `incomplete`
- 界面上气泡里有「⏹ 未完成（已停止生成）」角标，**刷新后角标还在**
- 实测：服务端观测到 clientAbort、522ms 内状态复位、刷新后半截内容与角标都在

### 世界树：重新生成 = 建兄弟分支

- 原来「重新生成」是**先删旧回复再重发**，旧内容直接没了，世界树永远长不出第二支
- 现在：新增 `function/dialogue/branch.ts`（`planRegenerate` 只读算出该挂到哪个 parent），
  重新生成**不删任何节点**，在同一 parent 下新增兄弟，指针移过去
- 气泡上方出现 `‹ 2/3 ›` 切换控件，切换只移动指针 + 重载消息，**不重新请求模型**
  （E2E 用假模型调用计数断言 `calls === 1`）
- 世界树节点显示「版本 2/3」角标

### 重开这一局

- 角色名旁一个 ⟳ 按钮 → 确认弹窗 → **先把当前对话导出成 Markdown 下载**，导出失败则中止
- 备份落盘后才重建对话树；角色、世界书、正则、预设、记忆一律不动

### 顺手修的

- `dialogue.messages` 为空时页面会 `TypeError` 崩溃（重开必然触发）
- 三个 `current_node_id` 错拼注释改正为 `currentNodeId`（全仓库核查过：**没有任何代码用错名写入**）
- 旧的「启用流式输出」开关其实是打字动画回放，与新的真流式同名易混淆 → 改名为「打字动画（回放已完成的回复）」
- `pnpm round`：一条命令跑完门禁 + 构建 + 8 套浏览器回归，夜间按小时迭代用

### 测试

- vitest **179 个用例 / 16 个文件**
- 世界树单测 9 条（含三兄弟角标、空回复不产生空白气泡、重开先导出再清空）
- 流式单测 15 条（增量聚合、多模态 part、中止保留半截、降级标记）
- 浏览器 E2E：世界树 17/17；`pnpm round` 14/14

---

## v0.8.0 — 布局重做 · SillyTavern 兼容 · 立绘日系化

这一版对着主人提的 10 条具体要求逐条落地。

### 1. 布局：把被底部吃掉的 84px 还回来

| 指标 | 改前 | 改后 |
|---|---|---|
| 输入区容器 | 137px | **53px** |
| 聊天区可见高度 | 690px | **774px** |

- **侧栏可拖宽**：180–420px，`localStorage` 记忆，双击复位，←/→ 键也能调。
  连带把 `MainLayout` 里写死的 `md:ml-72` 换成跟着变量走——不改这一处，侧栏一拖宽就压住正文。
- **底部控制区瘦身**：「展开控制」从独占一行压成 32px 图标按钮，和输入框同行；
  四个模式按钮收进浮层（限高 + 内部滚动 + 记忆展开状态）。
- **输入区可调**：`<input>` 换成 `<textarea>`，自动增高但有上限（8 行与视口 25% 取小，
  移动端 4 行），超出框内滚动；顶部手柄可手动拖高，手动定过之后自动增高让位，
  另有「恢复自动」复位。Enter 发送 / Shift+Enter 换行，拦了 `isComposing` 防中文输入法误发。
- 顺手修掉一个被这次改动**暴露**的老 bug：角色页根节点带着 `left: var(--app-sidebar-width)`，
  变量以前从没被设过所以看不出来，一旦有了值整页被右推。

### 2. 默认主题改为「清」（neutral）

`DEFAULT_THEME_MODE`、首屏防闪烁兜底、`<html data-theme>` 三处一起改。老用户的
`softlore_theme` 仍然优先。

### 3. 立绘统一为日系二次元 × 东亚面孔

16 张全部重出（22 次请求，1 次撞限流后重试成功）。美术方向靠**正向 prompt** 达成
（`(chinese:1.1)`、`(east asian facial features:1.2)` + 日系上色/柔和轮廓），
负面只有画风与质量词——没有写任何按族裔筛选的逻辑。

逐张自检：无糊图、无多余肢体、无露骨内容；水印用「16 张叠加取平均」定位后统一裁 72px，
放大核验无残留。`chara` 数据逐字段未变，`data.name` 全部有值。

### 4. SillyTavern 兼容

- **角色卡 v3**：`ccv3` 优先、v2/v1 都能读；14 个字段全取，`alternate_greetings` /
  `group_only_greetings` / `assets` 不丢；**新增导出**（PNG + JSON，v3/v2 可选）。
- **世界书**：新旧格式都吃，20+ 字段进 `stExtra` 原样保留，编辑不再洗掉字段，导出 ST 可直接导入。
- **正则**：字段全映射；`placement` 的语义冲突做了拆分（ST 的「作用阶段」与 Softlore 的
  「执行顺序」分开存）。**并修掉一个真 bug**：正则被转义两次，含 `\n` 的正则永远不命中且不报错，
  现已与 ST 语义对齐（整段转义去掉），抽出 `compileFindRegex` 并补 8 条单元测试。
- 新增 95 条单元测试、E2E 用真实 ST 卡（`default_Seraphina.png`，自带 chara+ccv3）
  跑通导入导出 29+11 项断言。

### 5. 角色卡导出终于有入口了

导出能力上一轮就写好了，但界面上没有任何入口。现在每张卡右上角都有「导出」按钮，
优先导 PNG（SillyTavern 直接能用），拿不到立绘时退回 JSON。实测导出 440KB 的卡。

### 6. 顺手修掉的

- **三个叙事开关是假的**：「剧情推进/小说视角/主角视角/场景过渡」注入给模型的是
  i18n key 字符串（4 个 key 在语言包里根本不存在），看着能点、实际什么也没发生。已补齐。
- **开场白被备用问候顶掉**：有 `alternate_greetings` 时 `getFirstMessage()` 直接返回备用问候，
  丢掉 `first_mes`，而调用方取 `[0]` —— 从 ST 导入的卡拿备用问候当开场。
- 角色 id 同毫秒批量导入会撞车、超大卡导出栈溢出。

### 7. 功能与设计审查

`docs/reviews/design-audit.md`：对照 SillyTavern 1.19.1 的 8 张功能对照表、9 组界面问题、
15 条可派工清单，以及**我们比它做得好、不该改**的 9 件事（世界树真分支模型、结构化输出直连 UI、
iframe 沙箱渲染等）。

### 门禁

tsc / eslint / **155 个前端测试 + 18 个后端测试** / build / **8 套浏览器回归** 全过。

---

## v0.7.2 — 审查报告第三批：缓存、孤儿图片、导入

### 换账号后读到上一个人的数据

`lib/storage/index.ts` 把适配器缓存下来，但缓存的是**实例**，不看配置。
适配器里带着服务器地址和登录令牌——登出后换一个账号登录，拿到的还是旧实例、旧令牌，
读写都会落到上一个人那里。这类问题不报错，只会让人觉得"数据怎么乱了"。

现在缓存键是「模式 + 服务器地址 + 令牌」，配置一变自动重建，调用点一行没改。
另加 `invalidateStorageCache()` 供需要时手动清。

### 删角色不删头像

头像存成 `${characterId}.png` 的 blob，删除角色时只清了记录和对话树，图片一直留着。
删得越多孤儿图片越多，备份文件也跟着变大，而用户在界面上完全看不到这些残留。
现在一起删（失败不影响角色删除本身）。

### 见缝插针的两处

- 前一批的 `showLoader` 文案修复之后，空回复的提示走 i18n（`characterChat.emptyReply`），
  中英文都有。
- `pnpm lint` / `build` 恢复全绿，八套浏览器回归重跑通过。

---

## v0.7.1 — 审查报告第二批修复

接着 v0.7.0 的 P0，把报告里剩下的几类修掉了。

### 崩溃风险

- **`ChatHtmlBubble` 的条件 return 在 4 个 hook 之前**：消息一旦从"片段"变成"完整 HTML
  文档"（或反过来），hook 数量就变，React 会抛 `Rendered more hooks than during the
  previous render`。改成**所有 hook 先跑完、末尾再按 `isFullDoc` 分叉**，并给那个会覆写
  iframe body 的 effect 加守卫（完整文档自带 body，不能再被片段覆盖）。
  功能不变，只是位置挪对了——聊天/用户旅程/离线三套回归都重跑过。

### 安全

- **用户名 `.` / `..` 被放行**：用户名会被拿去做目录名（`data/users/<name>/`），
  旧规则 `[A-Za-z0-9_.-]{2,32}` 恰好允许这两个值 —— 等于开了个路径穿越的口子。
- **blob key `.` 被放行**：`/api/blobs/.` 能通，`.` 是"当前目录"本身，拼路径会落到意料之外。
- 两者都补了后端测试（后端用例 17 → 18）。

### 体验

- **加载中不再喊"没收到回复"**：`showLoader` 的取值是 `isLoading || 内容为空`，
  于是**还没生成完**的时候界面就在显示
  "No response received. Please check your network connection or API configuration."
  现在加载中是三个安静的脉冲点；真正空回复才提示"这条回复是空的，可以点重新生成"。

---

## v0.7.0 — 五套主题 · 16 张角色卡 · 一轮严肃代码审查

### 主题：从 2 套变 5 套，深色整份重做

| 主题 | 定位 | 主色 |
|---|---|---|
| `light` | 原来的奶油白，保留不动 | 樱粉 + 薰衣草 |
| **`sakura` 樱** | 粉紫最浓的甜系 | `#f78ab5` / `#b294f0` |
| **`neutral` 清** ★ | **中性、男生女生都不会觉得走错房间** | 雾青 `#9cc3e0` + 靛紫 `#a9a1d9` |
| **`mint` 薄荷** | 清爽系 | `#7fd6b4` / `#8fd0e8` |
| **`dark`** | **重做**：从暗金游戏风换成带紫调的深色 | 樱粉 `#d9a6c2` + 薰衣草 `#a99ae0` |

- `neutral` 刻意反着"二次元=粉"来：底色是极浅冷白 `#f7f8fb`，三个主色全压低饱和，
  强调色落在能当正文用的深色（青蓝 `#28638a` 白底 6.48:1）。二次元感靠大圆角、
  双层柔和阴影、大留白，不靠粉色。
- 深色这次是重画：四层明度（`surface-2` → `surface` → `surface-3` → `surface-hover`）做出层次，
  正文 `#e9e4f3` 对卡片 13.12:1，**不用纯白**避免过曝；金色降成沙色 `#d3b389`，不再当主角。
- 主题切换：侧栏按钮改成**循环切换**，设置里换成可横向滚动的胶囊列表。
- 首屏防闪烁脚本认识全部主题名；`softlore_theme` 持久化实测有效。

**对比度实测**（脚本读 computed style）：`neutral` 正文 14.16:1 / 次要 8.30:1，
`dark` 14.52:1 / 7.76:1，真实 DOM 遍历最低样例也都 > 4.5:1。

### 修掉一个深色下"看不见字"的 bug

聊天气泡的正文渲染在 `iframe` 的 `srcdoc` 里，而那个文档的画布默认是**白色**，
深色主题下正文却是奶黄 `#f4e8c1` —— 对比度 1.2:1，等于隐形。现在画布底色按主题显式给出，
并声明 `color-scheme`。

`theme-legacy.css` 的兼容规则原来被包在 `[data-theme="light"]` 里，深色下老色值会原样漏出
（褐底 + 米黄字）。规则体只引用语义变量，与配色无关，所以去掉包裹，五套主题一次覆盖。
生成脚本同步改掉，`--check` 通过。

### 角色卡：5 张 → 16 张

一般向 6 张（韩霁 / 程小满 / 沈鲤 / 闻野 / 鄂温 / 迟屿），成人向 5 张
（江照 32 / 温瑜 35 / 姜雪 33 / 傅清 37 / 柳岸 40）。成人向走**氛围路线**：
`chara` 里标 `extensions.rating = "mature"` 与年龄，画面克制（睡袍、开背裙、浴衣），
不生成露骨图像——油烟不是不能，是图像模型那一端过不去。

全部 512×512、`data.name` 逐张核验、底部裁 72px 去水印、无重复哈希。

### 播种逻辑改成增量补卡（重要）

原来只在"角色库为空"时播种，且只播一次 —— **老用户永远看不到新卡**。
现在：按已播 id 集合增量补，导入前按角色名去重（兜住只有旧时间戳标记的老用户），
已播齐时先比 id 集合就返回，不读 IndexedDB。实测四个场景 17 项全过：
全新 profile 播 16 张 / 老用户迁移补 11 张零重名 / 增量 / 连进两次幂等。

实测中还挖出一个真 bug：React StrictMode 开发态把 `useEffect` 跑两次，两个播种并发
各导一批 → 20 张、4 个重名。已加模块级单飞闸门 + 逐张记账。

### 代码审查：3 个 P0

报告在 `docs/reviews/night-audit.md`（21 条问题 + 11 条风险）。已修：

- **P0 上传到服务器会整体覆盖**：界面写"只复制，不删除"，实现却是整段替换 ——
  电脑 B 点一次上传，电脑 A 的聊天记录全没。现在按 id 求并集（同 id 更新、目标端独有保留），
  删除不同步（自用场景下"宁可多留，不可误删"）。
- **P0 用户消息用 `dangerouslySetInnerHTML`**：内容可来自导入的备份或模型返回的 nextPrompts，
  能执行脚本读走 `openaiApiKey` / `serverToken`。改成纯文本渲染。
- **P0 全量备份漏 `preset_data`**：用户调好的预设换机就丢。已补。
- P1：代理不再接受用 `Authorization` 认证（否则会话令牌会被转发给上游）；
  `sessionIdFor()` 补齐到 12 位 hex 与桌面端一致；登录成功清失败计数；
  新增 `TRUST_PROXY` 支持，反代后不再让全站共用一个限流桶。

### 体验

- 没配置模型时，聊天输入框上方常驻提示缺什么，发送前也会拦下来。
  之前是：发出去 → 界面永远停在「正在输入…」→ 没有任何错误提示。

---

## v0.6.0 — 编辑器弹窗收尾（971 处硬编码色值清零）

界面统一工程的最后一批。前两批做完了主页面、通用弹窗和遮罩，这一批是**编辑器类**弹窗——
它们是用户真正花时间的地方，之前只靠兼容层自动翻色，浅色下"能用但脏"。

### 改动

| 组件 | 硬编码色值 |
|---|---|
| `WorldBookEditor` | 295 → **0** |
| `RegexScriptEditor` | 187 → **0** |
| `PresetEditor` | 193 → **0** |
| `DialogueTreeModal` | 137 → **0**（含 ReactFlow 节点/边、MiniMap） |
| `PluginManagerModal` | 105 → **0** |
| `AccountModal` | 54 → **0**（其中 `amber-*` 14 处） |
| **合计** | **971 → 0** |

统计口径：arbitrary 色类（`text-[#…]`）、Tailwind 调色板类（`amber-*`/`stone-*`…）、
以及 `style` / SVG `fill`·`stroke` / 内联滚动条里的裸 `#rrggbb`。

### 做法

- 面板统一 `breathing-bg` + `.sl-modal`，标题用现成的 `.sl-grad-text`
- 工具栏按钮从金绿渐变改为樱粉/薰衣草软底胶囊
- 状态 chip（启用/停用/常驻/全局/关键词）接到 `--accent*` / `--success` / `--border*`
- `DialogueTreeModal` 的 ReactFlow 节点底色补上 `--surface`（浅色下原先透明、站不住），
  三套节点配色改为 `--accent-2` / `--accent` / `--accent-strong`，`fill`/`stroke` 属性也用 `var()`
- 深色主题保留原来的暗金气质（`--accent-strong` 在深色下仍是 `#f8d36a`）

### 验收

- 6 个编辑器全部**实际打开并截图**（浅色 5 张、深色 1 张、390px 手机 1 张、总览 1 张）
- `tsc` / `eslint` / 50 个单元测试 / `build` / 7 套浏览器回归 全过

### 还没做的

`CharacterSidebar`、`WorldBookEntryEditor`、`RegexScriptEntryEditor` 等仍有硬编码色值，
是下一批的候选。

---

## v0.5.0 — Windows 桌面端（直连 OpenCode Go）

> 这一版的重心是补上网页端**物理上做不到**的一件事。

### 为什么需要桌面端

OpenCode Go 无法从浏览器调用：它要求每个推理请求带 `x-opencode-session`，
且 `User-Agent` 必须以 `opencode/` 开头——而**浏览器禁止页面设置 User-Agent**；
它也不返回任何 CORS 头。上一版用自建服务器代理绕过了这一点，但那需要用户额外跑一个后端。

桌面端用 Electron 的 `webRequest` 钩子直接在网络层补上这两个头，并给响应补 CORS，
**不需要任何额外服务**。

### 新增（`desktop/`）

- **Electron 45.5.0 + electron-builder 26.18.0**，独立工程，不碰网页端的依赖
- **自定义协议 `app://softlore`** 提供打包进去的网页产物
  - 不用 `file://`（Next 静态导出是绝对路径，会全 404）
  - 不用内部静态服务：随机端口的 origin 每次启动都变，localStorage 按 origin 隔离，
    用户填的 API Key 会"每次启动都消失"
- **三个 webRequest 钩子**：
  1. `onBeforeSendHeaders`：对 `opencode.ai` 注入 `User-Agent: opencode/1.0.0 softlore-desktop/...`
     与稳定的 `x-opencode-session`（`ses_<hex><base62>`，每次启动一个）
  2. `onHeadersReceived`：回显具体 Origin 的 CORS 头，并把预检的 404 改写成 204
  3. `onBeforeRequest`：只保留预检观察日志（不短路——CORS 规范把预检重定向当失败）
- `SOFTLORE_DEV_URL` 环境变量可切到本地开发服务器联调
- 窗口大小/位置记忆、外链走系统浏览器、`contextIsolation` + `sandbox` 全开
- 打包产物：便携版 exe + NSIS 安装包

### 实测证据（不是"应该能跑"）

在渲染进程里对 `https://opencode.ai/zen/go/v1/chat/completions` 做真实跨域 `fetch`：

```
POST  => 401, body: {"error":{"type":"authentication_error","message":"Invalid credential"}}
GET   /models => 200, 35 个模型，响应体可读
echo 服务器回报线上真实收到的头：
      user-agent: opencode/1.0.0 softlore-desktop/0.1.0
      x-opencode-session: ses_<...>
```

401 是上游的鉴权错误，说明**请求确实到达了上游**；关键是没有出现 `TypeError: Failed to fetch`。
断言汇总：`corsPreflightPassed / chatReachedUpstream / modelsBodyReadable /
userAgentInjectedOnWire / sessionHeaderInjectedOnWire / sessionStableAcrossRequests` 全为 true。

### 关于 C/C++

按要求先评估了 C/C++ + WebView2：本机**没有 MSVC 与 Windows SDK**（安装需要管理员权限），
而 WebView2 的 C++ SDK 依赖 WRL（MSVC 专属），MinGW 需手搓 COM 垫片，风险与收益不成正比。
故采用 Electron。理由写在 `desktop/README.md`。

### 其他

- 下载页的 Windows 条目从"即将支持"改为**可直接下载**（指向 release 固定资产名
  `softlore-desktop.exe`）
- 模型列表修复：候选清单与错误提示之前只渲染在移动端分支，桌面宽度下看不到（已修，两端都有）

---

## v0.4.0 — OpenCode Go 支持 · 模型清单 · 弹窗精修

### 新增

- **模型请求代理（`server/proxy.mjs`）**：让浏览器能用上原本用不了的服务商。
  - 起因：OpenCode Go 要求每个请求带 `x-opencode-session`（`ses_<12hex><14alnum>`，用于
    路由与提示词缓存亲和），且 `User-Agent` 必须以 `opencode/` 开头；而**浏览器禁止页面设置
    User-Agent**，它又不返回任何 CORS 头（实测预检 404）。所以浏览器直连在物理上不可能。
  - 代理替浏览器补上这两个头，把响应（含 SSE 流）原样回传；**只有登录用户能用**，
    上游地址由服务端 `PROXY_UPSTREAM` 固定（默认 OpenCode Go），因此它不是开放代理。
  - 会话用专用头 `x-softlore-session`，把 `Authorization` 留给上游 API Key。
  - 实测：`GET /api/proxy/models` 返回 **35 个模型**；无上游 Key 时聊天请求被上游以
    `401 OpenCode Go requires an API key` 拒绝（说明路由头已生效，不再报 `MissingSessionID`）。
- **内置模型清单（`lib/config/model-catalog.ts`）**：收录 OpenCode Go 的 35 个模型
  （2026-12-01 实地拉取）以及 DeepSeek / OpenAI / 硅基流动的常用模型，作为输入联想
  （`<datalist>`）——**不联网也有候选**，不受 CORS 影响。
- **服务商快选**：设置里一排小按钮（OpenCode Go / DeepSeek / OpenAI / 硅基流动），
  点一下自动填好地址与默认模型。
- **「获取模型列表」重写**：原来地址为空时会请求 `/models` 相对路径、失败只闪一下不报原因。
  现在会处理结尾斜杠、支持走代理、20 秒超时，并把失败原因**明确显示**出来
  （空地址 / 401 / CORS / 空列表各有不同提示）。

### 修复

- **默认 API 地址改为空**：之前默认指向 OpenCode Go，但它浏览器直连不了，
  开箱即用的人会看到一个连不上的地址。现在留空并给示例占位符，配合内置清单使用。
- **`打开网站.cmd` 编码错误**：文件被存成 UTF-8，而 cmd.exe 按系统 ANSI（GBK）解析，
  中文注释被拆成乱码命令（`'o.' 不是内部或外部命令`）。已改为**纯 ASCII** 并在注释里写明原因。
- **弹窗与遮罩统一**（上一轮遗留）：30 个文件，浅色下遮罩从黑压压一层改成
  `rgba(80,60,90,0.18)` + 模糊，30 个弹窗/浮层统一到 `.sl-modal` / `.sl-scrim`。
- **`<Toaster>` 从未挂载**：导致所有 `toast.success/error` 静默失效，已补上并接主题配色。

### 测试

- 新增 `lib/config/__tests__/llm-endpoint.test.ts`（7 条）：直连/代理的 baseURL 与请求头换算、
  缺服务器/缺登录时的报错、`needsProxy` 识别。
- 前端 50 条测试全过，后端 17 条全过。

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
