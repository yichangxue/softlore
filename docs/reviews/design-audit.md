# Softlore 功能与界面设计审查（只读）

- 审查对象：`Narratium/`（Softlore 0.7.2），参照系 `SillyTavern-reference/`（1.19.1，只读）
- 线上：<https://nai.pubowei.cn>（HEAD 请求 200，Vercel，`Content-Type: text/html`）
- 审查范围：聊天主界面 / 角色卡 / 世界书 / 正则 / 预设 / 剧情分支（世界树）/ 设置与模型配置
- 本轮**只写了这一个文件**，没有跑 `pnpm build`，没有 `git commit`，没有起服务改动任何产物。
- 审查人：design-audit（子 agent）

## 0. 方法与三个必须先说的前提

### 0.1 我实际做了什么

逐文件通读了范围内的组件与它们背后的数据层/装配层（`components/*`、`app/character/page.tsx`、`app/character-cards/page.tsx`、`lib/core/*`、`lib/data/roleplay/*`、`lib/nodeflow/*`、`function/dialogue/*`、`utils/character-parser.ts`、
`app/i18n/locales/{zh,en}.json`），对 SillyTavern 侧对照读了
`public/scripts/world-info.js`、`public/scripts/extensions/regex/{engine.js,editor.html}`、
`public/script.js`（消息行/会话/导出）、`public/index.html`（`#mes_stop`、`#export_format_popup`、swipe 相关）、
`src/character-card-parser.js`、`public/scripts/{tags.js,preset-manager.js,PromptManager.js,swipe-picker.js}`。
正则双重转义这一条用 `node` 在仓库外（`%TEMP%\regexcheck.mjs`）实测复现过，不是读出来的推断。

### 0.2 审查期间仓库在被别的 agent 改（很重要）

我开工时 `CharacterChatPanel.tsx` 的输入框还是 `<input type="text">`、底部控制区是一整行常驻按钮；
审查过程中它变成了自适应 `textarea`（含中文输入法 Enter 保护、拖拽手柄、高度持久化），控制区压成了一个 32px 图标 + 角标。
`git status` 当时是：

```
 M app/globals.css                          M components/CharacterChatPanel.tsx
 M app/layout.tsx                           M components/MainLayout.tsx
 M components/Sidebar.tsx                   M contexts/ThemeContext.tsx
 M lib/models/regex-script-model.ts         M lib/models/world-book-model.ts
?? utils/sillytavern/{card,regex,worldbook,index}.ts
```

所以：

1. **报告里凡是"输入框单行/控制区占地大"这类结论，在定稿时已经被别人做掉了，我一律不列**；
2. 新增的 `utils/sillytavern/*` 是一层 **SillyTavern 格式互换库（卡 / 世界书 / 正则）**，
   我核过：`normalizeWorldBookJson`、`toStWorldBookJson`、`normalizeRegexScriptJson`、`toStRegexJson`、
   `buildCharacterCard`、`toStoredCharacterCard` 在定稿时**还没有任何 UI 调用方**。
   而在报告收尾阶段又出现了 `function/{character,worldbook,regex}/export.ts`（`buildCharacterCardExport` /
   `buildCharacterCardPng` / `buildWorldBookExport` / `buildRegexScriptExport`），**UI 里同样零调用**。
   也就是说"跨格式导入导出"这件事处在"能力齐了、门没装"的状态——这决定了下面清单里它写成"接线"，而不是"重写"。
3. 行号会漂。**引用一律以代码片段/函数名为准**，行号只是审计时刻的快照。

### 0.3 我没能做到的

- 没有浏览器截图能力，**所有界面判断来自读 JSX/Tailwind 与主题变量，不是看渲染结果**。
  涉及"视觉上刺眼"的判断都有硬编码色值计数兜底（见 §2.1），但"好不好看"这一层请你以真机为准。
- 线上站点只做了可达性探测，没有登录态、没有真实账号数据，因此**没有验证线上部署版本与本机工作区是否一致**。
- SillyTavern 侧只读了实现与 UI 标记，没有跑起来对照交互。

严重度标尺（沿用 `docs/reviews/night-audit.md` 的口径）：
**P0** 会毁东西或功能对外宣称存在却完全不工作 / **P1** 天天用得到但明显缺或明显别扭 /
**P2** 有更好 / **P3** 锦上添花。

---

## 1. 一句话结论

**Softlore 的数据模型比 SillyTavern 先进一代（世界树是真分支，ST 是平铺 + swipe），但界面把这份先进性锁在门外**：
最常做的四个动作——"重开一局""这条重写""停下"和"换条分支试试"——前三个不存在或有破坏性，第四个要开一个画布弹层点 14px 的图标。
同时有一批"看起来做完了、其实没接线"的功能（三个叙事开关注入的是 i18n key 字符串；世界书的二次键/插入顺序/正则键不参与命中；
预设的排序字段无人读；角色卡没有导出；新写的 ST 互换层没有入口），
以及一批"新皮没盖到"的旧界面（16 个文件仍有写死的暗金色值，ModelSidebar 一处就有 198 处）。
所以这一轮最该做的不是继续加功能，而是**把已有的东西接上、把破坏性的默认值改掉、把旧皮扫干净**。

---

## 2. 功能对照表

优先级是"这个差距值不值得补"的判断，不是 ST 有没有：**P0 必补（我们在骗人/在丢东西）**、
**P1 该补（日常摩擦大）**、**P2 可以补（有人要再做）**、**P3 不必补（历史包袱/不适合我们）**。

### 2.1 聊天主界面

| 功能 | SillyTavern 1.19.1 怎么做 | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| **停止生成** | `index.html` `#mes_stop`（`title="Abort request"`）随时可点，中断后保留已生成的部分文本 | **完全没有**。`components/CharacterChatPanel.tsx` 里 grep `abort|AbortController|停止` 零命中；请求是单次 `await response.json()` | 慢网关下只能干等，没有退路 | **P0** |
| **真流式输出** | `streaming-display.js` + SSE 逐 token 渲染 | `function/dialogue/chat.ts` 里 `streaming: false` 写死，返回 `{type:"complete", ...}` 一整个 JSON；`ChatHtmlBubble` 的"流式"是把**已经到齐**的文本按 `requestAnimationFrame` 分批放出来 | 首字延迟 = 整段生成时间；打开"流式"开关反而更慢（多了一段动画时间），标签含义与用户预期相反 | **P0** |
| **重新生成** | swipe：新回复进 `swipes[]`，旧回复留档，⟨ ⟩ 来回翻（`swipe-picker.js`） | `app/character/page.tsx` `handleRegenerate()`：**先 `deleteDialogueNode()` 删掉旧节点，再重新发一次请求** | 旧回复永久消失；生成失败就什么都没有；**世界树因此永远长不出第二支**（与世界树的核心承诺直接相反） | **P0** |
| **多会话**（一个角色多局） | 每角色一个 chat 列表：可新建/改名/删除/分支（`script.js` rename/delete chat + `/branch`） | 一个角色**只有一份**对话树：`LocalCharacterDialogueOperations.createDialogueTree()` 会先把同角色的旧树过滤掉；`DialogueTree.id = characterId` | 想重开只能删角色连数据一起删；老周目不可能保留 | **P0** |
| 消息级操作（编辑/删除/复制/重发/隐藏） | 每条消息一行按钮：`mes_edit`（含 `mes_edit_delete`/`mes_edit_copy`/`mes_edit_up`/`mes_edit_down`）、`mes_copy`、`mes_hide`、`mes_bookmark` checkpoints | **只在最后一条助手消息**上有一个重发按钮 + API/模型二级下拉（`shouldShowRegenerateButton()` 里 `index !== messages.length - 1` 就返回 false）；编辑只能去世界树里点节点 | 改一个错字要开画布弹层；想复制一段得手选 | **P1** |
| 输入框多行 / 快捷键 | `#send_textarea` 自适应高度、Ctrl+Enter 可配 | 刚做完（自适应 textarea、Enter 发送 / Shift+Enter 换行、中文输入法组字保护、拖拽手柄、高度记忆） | 已是我们的强项，别再动 | — |
| 建议回复 | 无（quick-reply 需用户自建） | 模型返回的 `<next_prompts>` 变成底部可点芯片 | **我们独有** | — 保留 |
| 叙事模式开关（剧情推进/视角/场景过渡） | 无对应概念 | 三个胶囊开关，展开后会往消息里拼 `<response_instructions>` | **见 §1 与清单 T1：开关注入的是 i18n key 字符串，不是提示词，三个开关实际全坏** | **P0** |
| 上下文可见性（token/用量） | `tokenizers.js` + `extensions/token-counter` 逐条与整体计数 | 全仓库无 tokenizer；`responseLength` 是"字符数"提示 | 用户不知道自己还剩多少上下文 | **P1** |

### 2.2 世界树（我们独有，重点看"好不好用"）

| 功能 | SillyTavern | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| 分支的数据模型 | 平铺 messages + 每条的 `swipes[]`；跨消息分叉要另开 chat（`/branch`） | `DialogueNode{nodeId,parentNodeId,...}` + `current_nodeId`，天然多叉、可回溯（`lib/models/node-model.ts`、`character-dialogue-operation.ts`） | **我们结构上更好** | 保留 |
| 分支可视化 | 无 | ReactFlow + ELK 分层布局 + MiniMap + 用户拖拽位置记忆 + 增量加载 + 重置布局 | 方向对，细节糙（见 §3.3） | P1（打磨） |
| 从聊天里查看/切换分支 | swipe 就地翻 | 必须：左侧角色列表 → 找到当前角色 → 菜单 → 对话树 → 找到节点 → 点 14px 跳转图标 | 把"就地翻一下"变成六步操作 | **P1** |
| 点击节点 | — | **点节点正文 = 打开编辑弹窗**（`handleNodeClick` → `onEditClick`）；点左侧小箭头才是展开 | 阅读和编辑共用同一个热区，误触就会改内容 | **P1** |
| 编辑节点内容 | 就地 textarea，纯本地，立刻生效 | 走 `editDialaogueNodeContent()`：**先调一次 LLM `compressStory()` 生成摘要**，失败就 `throw`；并把 `parsedContent` 整个替换成 `{compressedContent}` | 改错字要联网+耗额度；API 挂了就改不了；`nextPrompts` 等字段被顺手抹掉 | **P1** |
| 节点信息密度 | — | 标题 = 用户输入原文（不限行，`w-72` 宽）；展开只显示助手回复 | 长输入会把节点撑成一面墙；一条支线的"我说了什么/它回了什么"无法同屏对照 | P1 |
| 缩放/视口 | — | 注释写着"minimap and zoom controls"，但 `Controls` **既没 import 也没渲染**；只有 `MiniMap` + `Background` | 没有一键 fit、没有 +/−，触控板用户可以忍，鼠标用户只能滚轮 | P1 |
| 跳转反馈 | chat 立即切换 | `handleJumpToNode` 只重算路径颜色，**不关弹层、不提示** | 用户不确定"跳过去了没" | P1 |
| 节点定位/搜索 | — | 无搜索、无"回到当前节点"、无面包屑/深度显示 | 树一长就找不到自己 | P2 |
| 世界树引导 | — | `hooks/useTour.ts` 的角色引导 4 步（世界书/正则/预设/输入框），**没有世界树** | 最难学的功能零引导 | P1 |

### 2.3 世界书

| 功能 | SillyTavern | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| 命中逻辑 | `world-info.js` `world_info_logic`：AND_ANY / NOT_ALL / NOT_ANY / AND_ALL（主键与次键的四种组合），`caseSensitive`、`matchWholeWords` | `lib/core/world-book.ts` `getMatchingEntries()`：`entry.keys.some(k => fullText.includes(k))`，**次键完全不参与** | 二次键字段在编辑器里可填、在激活时被忽略 | **P1** |
| 启用开关 | 条目级 `disable`/`enabled` | 用 `entry.selective !== false` 当"启用"用；**`entry.enabled` 从头到尾没人读** | ST 里 `selective:false` 是"次键不做 AND"，到了我们这儿被当成"禁用"→ 导入的书写会静默失效；已在 ST 里关掉的条目反而照样触发 | **P1** |
| 正则键 / 概率 / sticky / cooldown / delay / 递归 / 预算 | 全有（`extensions.probability|sticky|cooldown|delay|preventRecursion|excludeRecursion|ignoreBudget`） | 全无 | 属于"可选项"，但**导入后这些设置静默失效**比"不支持"更糟 | P2（先做到"不静默"） |
| 插入顺序 | `order` 参与排序 | 编辑器的"插入顺序"可填，`WorldBookManager.organizeEntriesByPosition()` 写好了却**从未被调用**；装配时按命中顺序拼 | 一个用户可见的字段完全不生效 | **P1** |
| 位置（0-4） | before char / after char / AN top / AN bottom / at depth | `position` 0-1 → `{{worldInfoBefore}}`、2 → `{{worldInfoAfter}}`、3/4 → `<userInput>` 前后 | 大致等价，够用 | — |
| 注入包裹 | 可配 | 硬编码 `<world information>`（**标签名里带空格**，`lib/core/prompt-assembler.ts`） | 不合法的 XML 标签，模型对结构的理解会打折 | P2（成本极低，建议顺手改） |
| 书籍导入 | `.json`（ST 格式） | 有（`ImportWorldBookModal`，accept `.json`） | 缺 ST 形状的**统一归一化**——`utils/sillytavern/worldbook.ts` 写好了但没接 | P1（接线，不是重写） |
| 书籍导出 | 有 | **没有导出入口**（`function/worldbook/export.ts` 的 `buildWorldBookExport` 已就绪，UI 零调用） | 只能进不能出 | **P1** |
| 条目搜索/过滤 | 有搜索 + 全选/批量 | 有排序与状态过滤（all/enabled/disabled/constant/imported）、批量启停 | 没有关键词搜索 | P2 |
| token 预算 | `#world_info_budget` + 逐条计数 | 编辑器显示"未计算"（`t("worldBook.notCalculated")`），全程没有 tokenizer | 长书用户无法判断塞不塞得下 | P1 |
| 命中调试（"这段文本会激活哪些条目"） | World Info 面板可见激活结果 | 无 | 调世界书全靠猜 | P2 |

### 2.4 正则

| 功能 | SillyTavern | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| 正则语法正确性 | 非法正则报错，编辑器里有 **Input/Output 实时测试面板**（`extensions/regex/editor.html`） | 非法正则被**静默降级**：先去尾反斜杠、再转字面量（`lib/core/regex-processor.ts` 的三级 catch），用户看到的替换结果"看起来对"，其实匹配的是别的东西 | 无反馈 + 猜错语义 | **P1** |
| `\n` 之类的转义 | 原样交给 RegExp | `handleEscapeSequences()` 被**调了两次**（先整串、再 `/.../flags` 里的 pattern 分组），实测：`/hello\nworld/g` → `hello\\\nworld`，**永远不命中真实换行** | 最常用的一类清洗脚本（删空行、删换行）直接失效 | **P0**（功能坏掉，不是缺功能） |
| 作用阶段 | `replace_position`：1 用户输入 / 2 AI 输出 / 3 slash / 5 世界书 / 6 推理 | 只有全局 `applyToResponse` 一个开关 + `placement[0]` 当**优先级**用（同名字段不同语义，已有人在 `lib/models/regex-script-model.ts` 里加注释区分 `stPlacement`） | 无法"只清洗显示"，也无法"只改提示" | **P1** |
| 只改显示 vs 改提示 | `markdownOnly` / `promptOnly` | 一律在**入库前**跑一遍：`chat.ts` 把正则结果同时写进 `assistantResponse` 和 `parsedContent.regexResult`，而下一轮上下文用的就是 `assistantResponse` | 用正则"把状态栏藏起来"→ 模型自己下一轮也看不见状态栏了 | **P1** |
| 深度范围 | `minDepth` / `maxDepth` | 无 | 想做"只清理最近 N 条"做不到 | P2 |
| 编辑时运行 | `runOnEdit` | 无 | 编辑消息后正则不重跑 | P2 |
| 脚本集导入导出 | 有（含全局/角色/预设三种作用域、批量启停） | 导入有（`.json`）；**导出无** | 换机器搬脚本只能靠全量备份 | P1 |

### 2.5 预设

| 功能 | SillyTavern | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| 提示词排序 | `PromptManager.js` 拖拽排序，顺序即注入顺序 | `lib/core/preset-assembler.ts` 里 **`orderedSystemIdentifiers` / `orderedUserIdentifiers` 两个数组写死**，`prompt.position` 无人读 | 编辑器里无法调整顺序；导入 ST 预设后顺序会被我们的固定表重排 | **P1** |
| 提示词字段 | 内容 / 角色(role) / 名称 / marker / 深度注入 / forbid overrides | 只能改内容（`EditPromptModal`）；`role`、`position`、`marker` 在模型里有、界面上没有 | 想加一条 `assistant` 预填做 few-shot 不行 | P1 |
| 提示词增删 | 可新增任意条目 | 只能增删 `identifier` 在固定表里的条目——`handleDeletePrompt` 靠 `identifier` 做 key，两张表外的 identifier 会被塞进"上一个 section"（assembler 的 `else` 分支） | 自定义条目行为不可预期 | P1 |
| 逐条 token | 有 | 无 | 同上（无 tokenizer） | P1 |
| 预设导入导出 | 有 | 导入有（`.json`）；**导出无** | 同上 | P1 |
| 预设复制/重命名/启用（互斥） | 有 | 有（`CopyPresetModal`、`EditPresetNameModal`、`presetEnabledExclusiveSuccess`） | — | — |
| 采样参数（temp/top_p/penalties/logit bias） | 一整套（`textgen-settings.js`、`logit-bias.js`） | `temperature: 0.7` 写死在 `function/dialogue/chat.ts` | 高级用户没法调 | P2 |

### 2.6 角色卡

| 功能 | SillyTavern | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| 导入格式 | PNG（V2/V3 内嵌 JSON）/ `.json` / `.charx` | **只收 PNG**：`ImportCharacterModal` 过滤 `file.type === "image/png"`、`accept="image/png"`，其余弹"仅支持 PNG" | ST 用户手里的 `.json` 卡、`chara_card_v3` 纯 JSON 进不来 | **P1** |
| 导出卡 | `#export_format_popup`：PNG / JSON（`src/character-card-parser.js` 写 `chara`/`ccv3`） | **UI 上没有任何导出入口**。底层已备好：`writeCharacterToPng()`（写 `chara`+`ccv3`）与 `function/character/export.ts` 的 `buildCharacterCardExport()` / `buildCharacterCardPng()`，**但 `components/` 里零调用** | 自己捏的卡带不走、发不出去——这是"创作型应用"最不该缺的一条；而且现在只差一个弹窗 | **P0** |
| V3 兼容 | `ccv3` + `spec_version` 读 | 读：`readCharacterFromPng` 优先 `ccv3` 再退 `chara` ✔ | 读没问题，写没接口 | — |
| 卡片自带的提示词覆盖字段 | `system_prompt` 覆盖主提示词、`post_history_instructions` 作为"历史后指令" | 两个字段**已落库并暴露**（`lib/core/character.ts`），但装配阶段无人读（`post_history_instructions` 在 `preset-assembler` / `prompt-assembler` / `workflow` 里零命中） | 卡里写了"角色专属指令"，导入后**行为与 ST 不一致且没有任何提示** | P2（先做 §2.3 那条"不静默"的同类处理） |
| 搜索 / 标签 / 排序 / 批量 | `tags.js`（2444 行）：标签、过滤、搜索、批量选择、批量删除 | 无搜索、无标签、无排序、无多选；只有网格/轮播切换 + 置顶/编辑/删除 | 卡一多就没法用 | P2 |
| 每角色多会话列表 | 有 | 无（见 §2.1） | 同 P0 | P0 |
| 内置卡 + 引导 | 无内置 | `lib/builtin-characters.ts` 自动补内置卡 + 4 步引导 | **我们更好** | 保留 |
| 卡片呈现 | 列表行 + 头像 | 4:5 大图网格 + tilt/glare | 好看，但小屏两列时 3 个悬浮按钮挡住封面（§3.6） | P2（打磨） |

### 2.7 设置 / 模型配置

| 功能 | SillyTavern | Softlore 现状 | 差距 | 优先级 |
|---|---|---|---|---|
| 多 API 配置集 | `secrets.js` + connection manager（每厂商一套） | `apiConfigs`（localStorage）+ 二级下拉（配置 → 模型） | **我们的更顺手** | 保留 |
| 就地切模型 | 要开设置面板 / slash command | 消息行的二级下拉直接切 | **我们更好**（可惜只在最后一条消息上） | 保留 + 修 |
| 模型列表拉取 | 有（`/models`） | 有（`fetchAvailableModels`）+ 测试连接 | — | — |
| 主题 | 一套深色 + 用户 CSS | 5 套主题 + 跟随系统 + 语义变量层 + 注释里的对比度标注（`app/globals.css`） | **我们更好**（但旧组件不吃这套，见 §3.1） | 保留 + 收尾 |
| 语言 | i18n 翻译层（en 为主，zh 后加） | zh 优先的 `zh.json`/`en.json` | **我们更贴中文用户** | 保留 |
| 数据备份 | `chat-backups.js`、chat `.jsonl` 导出 | 全量 JSON 导出/导入、**对话导出为 Markdown**、本地/服务器双后端、Google Drive | **我们更强**（Markdown 导出是加分项） | 保留 |
| 设置菜单结构 | 左侧多标签设置面板 | 12 项平铺下拉（§3.5） | 分组混乱 | P2 |
| 采样参数 / 上下文预算 / 请求压缩 | 都有 | 无 | — | P3 |

### 2.8 全局：我们没有、需要判断"值不值"的 ST 功能

| 功能 | ST 实现 | 值不值得补 | 优先级 |
|---|---|---|---|
| 群聊（多角色同场） | `group-chats.js`（2149 行） | **值得**。中文 RP 用户里群聊是刚需之一，而且我们的树模型天然能容纳"不同发言者"，但要做就得先决定"节点归属角色" | P2 |
| 快捷回复（用户自建按钮/宏） | `extensions/quick-reply` + `macros.js` | 值得，但我们的 `<next_prompts>` 已经覆盖了大半动机；先做"收藏一条建议回复"更划算 | P3 |
| 宏 `{{char}}/{{user}}/{{random}}` | `macros.js`（很强） | 部分有（`lib/adapter/tagReplacer.ts` 的 `adaptText`）；ST 的随机/变量宏没有 | P2 |
| TTS / 语音输入 | `extensions/tts` | 不必（属于"配齐式"功能，维护成本高） | P3 |
| Stable Diffusion 文生图 | `extensions/stable-diffusion` | 不必 | P3 |
| 翻译扩展 | `extensions/translate` | 中文用户**用不上**（我们本来就是中文原生） | 不必 |
| 向量记忆 / 摘要记忆 | `extensions/vectors`、`extensions/memory` | 我们有 `MemoryNode` + `compressedContent` 事件链，思路更贴叙事 | 保留自研 |
| logit bias / CFG / 采样预设 | `logit-bias.js`、`cfg-scale.js` | 不必（暴露了也没人调） | P3 |
| 角色卡 tag/过滤/批量 | `tags.js` | 值得（P2） | P2 |
| 世界书激活可视化 | WI 面板 | 值得（我们树都能画，画个命中列表不难） | P2 |

---

## 3. 界面设计问题

写的是"哪里别扭 + 怎么改"。按"改动越小、收益越大"排。

### 3.1（最刺眼）主题系统只覆盖了一半：16 个文件里的旧暗金色板

**现象（可计数，不是感觉）**——主题是 5 套 CSS 变量（`app/globals.css`，语义层 + 兼容层），但下列文件仍在写死颜色：

计数口径：`(Select-String -Path <file> -Pattern '#[0-9a-fA-F]{3,8}\b' -AllMatches).Matches.Count`（**匹配次数**；若不加 `-AllMatches` 得到的是"含色值的行数"，约为下表的一半，复核时别弄错口径）。

| 文件 | 硬编码色值次数 | 典型残留 |
|---|---|---|
| `components/ModelSidebar.tsx` | **198** | `#d1a35c`×38、`#f4e8c1`×38、`#534741`×34、`#292929`×20 |
| `components/CharacterSidebar.tsx` | **92** | `text-[#f4e8c1] bg-[#1c1c1c]`（侧栏菜单图标：奶油字 + 近黑底） |
| `components/WorldBookEntryEditor.tsx` | **85** | `bg-[#1e1c1b]`、`#c0a480`、`#eae6db`、amber 渐变标题 |
| `components/CharacterChatPanel.tsx` | **84** | `bg-[#2a261f] border-[#534741] text-[#d1a35c]`（消息行的 API/模型下拉、底部控制浮层里的模式胶囊） |
| `components/ImportWorldBookModal.tsx` | **70** | 同 `WorldBookEntryEditor` |
| `components/CharacterChatHeader.tsx` | **63** | `#f6daae`/`#daaef6`/`#aef6da` 三色循环、`#1a1816` 系底色 |
| `components/ImportRegexScriptModal.tsx` | **62** | 同上 |
| `components/RegexScriptEntryEditor.tsx` | **51** | 同上 |
| `components/DownloadCharacterModal.tsx` | **66** | 同上（角色卡页的"下载预设角色"，一打开就是黑板） |
| `components/ImportPresetModal.tsx` | **36** | 同上 |
| `components/CopyPresetModal.tsx` | **35** | 同上 |
| `components/CreatePresetModal.tsx` | **32** | 同上 |
| `components/TagColorEditor.tsx` | **24** | 同上（高级设置里的标签配色器） |
| `components/EditPromptModal.tsx` | **13** | 同上（预设里改单条提示词） |
| `components/AdvancedSettingsEditor.tsx` | 5 | 零星残留 |

合计 **16 个文件**还有硬编码颜色：4 个是"一直在眼前"的主界面（侧栏 / 模型面板 / 聊天面板 / 聊天头部），
12 个是"一点就跳脸"的弹窗与子编辑器。

对照组（已经吃主题变量的）：`WorldBookEditor`、`PresetEditor`、`RegexScriptEditor`、`DialogueTreeModal`、`SettingsDropdown`、
`EditCharacterModal`、`ImportCharacterModal` **均为 0**；
`CharacterCardGrid` 只剩 1 处（`glareColor="#ffffff"`，是给 tilt 的 JS 参数、不是 class，可留）。

**哪里别扭**：用户在浅色主题下打开世界书 → 列表是奶白樱粉的 → 点"编辑条目" → **掉进一块 #1e1c1b 的黑板**，
里面是奶油色字和琥珀色描边。这一下来回切换的视觉跳变，比任何留白问题都更像"两个产品缝在一起"。
侧栏菜单同理：浅色侧栏上是一排**近黑方块图标**。

**怎么改（可派工）**

1. 建一个"旧皮清扫"任务，逐文件把硬编码映射到语义变量（一一对应，不做设计决策）：
   - `#2a261f`/`#1e1c1b`/`#252220` → `var(--surface)` / `var(--surface-2)`
   - `#534741`/`#333333` → `var(--border)`；`hover` 用 `var(--border-strong)`/`var(--surface-hover)`
   - `#d1a35c`/`#f4e8c1`/`#e9c08d`/`#c0a480` → `var(--accent-strong)` / `var(--text)` / `var(--text-muted)`
   - `#8a8a8a`/`#a18d6f` → `var(--text-soft)`
   - `amber-500` 系渐变标题 → `var(--grad-accent-text)`
   - `bg-[#1c1c1c]`（侧栏图标底）→ `var(--surface-2)` + `border-[var(--border)]`
2. **验收标准**：上表 16 个文件的 `-AllMatches` 计数全部为 0（`var(--…)` 里的色值本来就不会被这个 pattern 命中）。
3. 顺序建议：`WorldBookEntryEditor` → `RegexScriptEntryEditor` → `Import*Modal`×3 → `CharacterSidebar` → `ModelSidebar` → `CharacterChatPanel` → `CharacterChatHeader`。
   前 5 个是"打开就跳脸"的，后 4 个是"一直在眼前"的。

### 3.2 聊天消息行：操作只挂在最后一条上

**现象**：`shouldShowRegenerateButton()` 一旦 `index !== messages.length - 1` 就返回 false；
于是"API/模型二级下拉 + 重发"这两个唯一的行内控件只在最后一条助手消息上出现。

**哪里别扭**：用户往上翻到第 12 条，想改一个字 / 重写这一段 / 换个模型重来，**没有任何入口**，
只能打开世界树（见 3.3）或者干脆把后面全删了。

**怎么改**
- 每条助手消息悬停时出现一排小按钮：`复制` / `编辑` / `在此分支` / `重发`（只对当前路径最后一条显示）/ `删除此节点及其子节点`。
- 复制走 `navigator.clipboard.writeText(message.content)`，编辑复用世界树已有的编辑接口（但要把 §2.2 那个"编辑必须过 LLM"的问题先修掉）。
- 「在此分支」= 把 `current_nodeId` 设到该节点，并把输入框置为该节点的 `userInput` 让用户改一版——**这是世界树的主要卖点，必须能从聊天里触发**。
- 没有删除确认对话框的删除按钮不要加。

### 3.3 世界树弹层：五个具体的"手滑点"

1. **点正文=编辑**。`DialogueNodeComponent` 的根 `<div onClick={handleNodeClick}>` 直接 `onEditClick`，
   而"展开看回复"是左侧那个 20px 的小圆箭头（`handleToggleExpand` 里 `event.stopPropagation()` 才能挡住编辑）。
   → 改成：点正文=展开/收起（默认行为），编辑收进节点右上角与跳转并列的铅笔按钮；并且编辑弹窗里加"未改动"判定（内容相同直接关闭，不调 LLM）。
2. **没有缩放控件**。文件顶部注释写着 "minimap and zoom controls"，但 `Controls` 没 import 也没渲染。
   → `import { Controls }`，加 `<Controls showInteractive={false} />`；再补一个"聚焦当前节点"按钮（`fitView({nodes:[当前节点]})`）。
3. **节点会无限长**。标题是用户输入全文、`w-72` 固定宽、没有 `line-clamp`。
   → 标题 `line-clamp-2`，并显示字符数；展开区改为两栏（左"我说"/右"它回"）。
4. **跳转按钮太小且无反馈**。14×14 图标 + 只有 `title`；跳完不关弹层、不 toast，只改路径颜色。
   → 图标区扩到 24×24 命中区；跳转成功后 `toast.success("已切到该分支")` 并把节点滚到视口中心；可选"跳转后关闭弹层"开关。
5. **入口位置不对**。对话树只能从左侧角色列表的菜单进（`CharacterSidebar` 的两处 `setShowDialogueTreeModal(true)`），
   而聊天页头部只有世界书/正则/预设三个按钮。
   → 聊天页头部加第四个按钮 `data-tour="tree-button"`「剧情分支」，并把世界树补进 `hooks/useTour.ts` 的角色引导。

### 3.4 视角开关是个三态循环，且控制条文案没走 i18n

**现象**：一个按钮循环 `关 → 小说视角 → 主角视角 → 关`（`perspective.mode === "novel"` 的分支），
标签跟着变（`视角设计`/`小说视角`/`主角视角`）；底部"展开控制/收起控制"是硬编码中文
（`{isControlPanelExpanded ? "收起控制" : "展开控制"}`）。

**哪里别扭**：想从"主角视角"回到"关"，必须先点一次变成"关"以外的第三态——用户不知道自己在循环什么，
而且这个按钮同时承担"显示当前状态"和"切换"两件事。英文界面下这段仍是中文。

**怎么改**
- 视角拆成三段式 segmented control：`关 | 小说 | 主角`（三个独立按钮，当前态高亮），点击即选中。
- "展开控制/收起控制"改成 `t("characterChat.expandControls")` / `t("characterChat.collapseControls")`，补 zh/en。
- 角标数字保留（好设计：收起态也知道开了几个模式），但配色换 `var(--accent)` 系。

### 3.5 SettingsDropdown：12 项平铺 + 两处 `alert()` + 导入后整页 reload

**现象**（`components/SettingsDropdown.tsx`）：主题 → 语言 → 模型设置 → 插件 → 声音 → 重置引导 → 导出数据 → 导出对话(Markdown) →
存储 → 导入数据 → 导出到 Google → 从 Google 导入，一路平铺，只有两条分隔线；
Google 两个流程用 `alert("导入成功！")`/`alert("上传成功")`（硬编码中文，且绕过了应用内的 Toast）；
导入完成后 `window.location.reload()`。

**哪里别扭**："每天点的"（模型/主题/语言）和"一年点一次还要小心"的（导入/导出/云）挤在同一列，
误点"导入数据"会直接开文件选择器，选完立刻整页刷新，没有任何"你要覆盖什么"的说明。

**怎么改**
- 分三组并加小标题：`外观与语言` / `数据（导入·导出·存储·云）` / `高级（插件·引导）`。
- Google 流程改 `showErrorToast` / `showSuccessToast`（`components/Toast`），文案走 i18n。
- 导入改成两步：先解析、弹出摘要（"将导入 12 个角色、34 段对话，覆盖同名项 N 个"）→ 二次确认 → 完成后再 reload（或直接 `router.refresh()`）。

### 3.6 角色卡网格：三个常驻按钮压在封面上

**现象**：`CharacterCardGrid` 右上角 `置顶/编辑/删除` 三按钮**始终可见**（不是 hover 才出），
`actionButtonClass` 是白底圆角 + 描边；卡片是 4:5 大图 + `Tilt` + `glareEnable`；
内容只有名字 + 两行 personality。

**哪里别扭**：三个悬浮胶囊压在角色脸上；小屏两列时这三个按钮占掉封面右上角一大块；
删除按钮和"打开角色"共用同一块区域，靠 `e.stopPropagation()` 兜；卡片不给任何"这个角色我聊过多少/上次什么时候"的信息。

**怎么改**
- 操作按钮改成**悬停/聚焦才出现**（`opacity-0 group-hover:opacity-100 focus-within:opacity-100`），触屏设备在同一位置放一个 `⋯` 菜单（移动端 hover 不存在，必须给替代）。
- 卡片底部加一行元信息：最后对话时间 + 消息数（数据在 `character_dialogues` 里现成）。
- `Tilt` 在小屏（`< sm`）关掉（`tiltEnable={!isMobile}`），省掉 16 张卡同时 tilt 的合成开销。
- 删除按钮挪进 `⋯` 菜单，不要和"点开聊天"抢热区。

### 3.7 世界书列表：一个显示"未计算"的 token 列

**现象**：列表有 `tokenCount` 列，值来自条目的 `tokens` 字段，注释里也写了"历史字段，实际存的是字符数"；
没有 tokenizer，所以绝大多数条目显示 `worldBook.notCalculated`。

**哪里别扭**：一列永远显示"未计算"的信息，比没有这列更让人以为功能坏了。

**怎么改**：先删掉这一列（或换成"字符数"，诚实标注单位 `字`），等 tokenizer 落地再换回来。
`insertion_order` 同理：在 `organizeEntriesByPosition()` 被真正接进装配之前，编辑器里这一栏应标注"当前版本不参与排序"。

### 3.8 移动端

- 世界树是 `w-[90%] h-[80%]` 的居中弹层，里层是 ReactFlow 画布：**画布拖拽与页面滚动抢手势**，
  且 80% 高度下 minimap + 图例面板（top-right 那个三行说明）会盖住节点。
  → 移动端改全屏 sheet（`inset-0`，`rounded-none`），图例收进一个 `?` 抽屉，minimap 默认隐藏。
- `MainLayout` 已经有 `pb-20 md:pb-0` 给底部导航让位 ✔，但聊天页的 composer 是 `sticky bottom-0`，
  建议在 `#sl-composer` 上显式加 `max-md:pb-[env(safe-area-inset-bottom)]` 兜 iOS 安全区。

### 3.9 孤儿文案 = 没做的功能

`app/i18n/locales/zh.json` 里 `sidebar.historyRecords/newStory/storyCollection/characterMarket/creationHistory/confirmDelete/deleteSession/noHistory`
全部存在，但**在 `components/`、`app/` 里零引用**（grep 0 hits）。
这些词指向的正是 §2.1 那一批"多会话/故事集/市场"——文案先写好了，功能没做。
建议：要么在设置里明确"即将上线"占位，要么把这些 key 删掉，别让后来的 agent 以为功能在。

---

## 4. 建议的下一轮改动清单（按性价比排序）

每条都写成可以单独派给一个 agent 的粒度：**目标 / 动哪里 / 验收**。

### 如果这一轮只做五件事（按投入产出）

1. **T1 修叙事开关**——4 个 i18n key + 一行判空，半小时，救回三个已经做坏的功能。
2. **T2 重写改"建兄弟节点"**——把"世界树"从摆设变成日常动作，同时救掉"重写失败丢回复"这条数据损失。
3. **T3 加"新对话"**——一个角色只有一局对话，是这个品类最硬的功能缺口。
4. **T7 正则只转义一次 + 报错不静默**——`\n` 失效属于"功能坏了"，修起来只是删一次调用。
5. **T5 装一个导出卡的弹窗**——底层全齐了，只差一个 Modal；这是"创作型应用"最不该缺的一环。

### T1（P0，最便宜的一刀）修掉"三个叙事开关注入 i18n key" ★★★
- 目标：打开「剧情推进 / 小说视角 / 主角视角 / 场景过渡」时，注入的是真正的中文指令，而不是 `characterChat.storyProgressHint`。
- 根因：`app/character/page.tsx` 的 `handleSubmit()` 里 `t("characterChat.storyProgressHint")` 等 4 个 key 在 `zh.json`/`en.json` 的 `characterChat` 段里**都不存在**，
  而 `getTranslation()`（`app/i18n/index.ts`）缺键时**返回 key 本身**。于是模型收到：
  ```xml
  <response_instructions>回复提示：characterChat.storyProgressHint</response_instructions>
  ```
- 动哪里：`app/i18n/locales/{zh,en}.json` 补 4 个 key（如 `"storyProgressHint": "推进主线：让当前场景发生一件推动剧情的事。"`），
  并在 `handleSubmit` 里加一句 `filter(Boolean)` 兜底（`hints.push(x)` 前判空）。
- 验收：手动构造该消息字符串的单测（`utils/__tests__/` 下已有基线测试目录），断言不含 `characterChat.`；
  UI 上打开三个开关发一条，抓请求体确认 `<response_instructions>` 是自然语言。

### T2（P0）重新生成 = 建兄弟节点，而不是删节点 ★★★
- 目标：点"重写"后旧回复仍在树里，可以来回对照；生成失败不丢任何东西。
- 动哪里：`app/character/page.tsx` `handleRegenerate()`（现在是 `deleteDialogueNode()` 后再 `handleSendMessage()`）。
  改为：新回复以**同 `parentNodeId`** 落成新节点（`addNodeToDialogueTree` 天然支持多子），成功后 `switchBranch` 到新节点；
  旧节点保留。配套在消息行加 `⟨ 2/3 ⟩` 兄弟切换（读 `getChildNodes(dialogueId, parentNodeId)`）。
- 验收：对第 N 条重写 3 次 → 世界树里该父节点下有 4 个子节点；在聊天里能翻回任意一版；
  断网状态下重写一次 → 旧回复仍在、聊天内容不变。

### T3（P0）加"新对话 / 重开这一局"（多会话最小版）★★★
- 目标：一个角色可以有第二段故事，旧的还在。
- 动哪里：`lib/data/roleplay/character-dialogue-operation.ts` 的 `createDialogueTree()` 现在会 `filter(d.character_id !== characterId)` 丢掉旧树；
  改为不清旧、新建 `id = uuidv4()` 的树并让 `getDialogueTreeById` 按 `id` 取（现在它按 `id` 匹配、但 `id` 一直都等于 `characterId`，所以全链路需要一次"当前对话 id"的传递）。
  最小改动版：新建树时给 `id = uuid()` 并在 `character_record` 上存 `current_dialogue_id`，`getCharacterDialogue()` 走这个字段。
- 验收：同一角色建两段对话，两段互不覆盖；侧栏出现"这个角色的对话列表（可改名/删除）"；删除其中一段不影响另一段。

### T4（P0）停止生成 + 真实流式（一个任务、两个阶段）★★
- 目标：点"停止"立刻停，已出来的内容留在气泡里。
- 阶段 A（便宜、先做）：`function/dialogue/chat.ts` 里 `streaming: false` 写死、返回整体 JSON；
  `lib/nodeflow/LLMNode/LLMNodeTools.ts` 用 `openaiLlm.invoke()` 无 signal。
  改为在 `DialogueWorkflowParams` 上传递一个 `AbortSignal`，`ChatOpenAI` 侧 `bind({ signal })`（或直接降级为原生 `fetch` + `stream: true`），
  `handleSendMessage` 用 `AbortController`；`CharacterChatPanel` 在 `isSending` 时把发送按钮换成一个明显的"停止"按钮（≤32px，`var(--danger)` 系）。
- 阶段 B：把 `ChatHtmlBubble` 的"重放动画"换成**真增量 content**（现在 `enableStreaming` 只是对完整文本做分批渲染），
  并在流式期间就展示已生成文本。
- 验收：生成中有一键停止，停后气泡里保留已有的字；首字延迟从"整段完成"降到 ~1s（本地 ollama 或代理可测）；
  切到"关闭流式"时首字延迟不变（即动画开关不再影响等待时间）。

### T5（P0）角色卡导出（PNG / JSON）+ 导入放开 .json ★★★
- 目标：自己捏的卡能带走、能分享；ST 的 `.json` 卡能进。
- 现状：**能力已在，只缺 UI**。`function/character/export.ts` 已经提供
  `buildCharacterCardExport()`（含 `character_book` 与 `regex_scripts`）和 `buildCharacterCardPng()`（内部走 `writeCharacterToPng`，写 `chara` + `ccv3`），
  但 `components/` 里零调用；导入侧 `ImportCharacterModal` 仍只收 PNG。
- 动哪里：
  - 导出：加一个 `ExportCharacterModal`（PNG / JSON 两个格式，参照 ST 的 `#export_format_popup`），
    入口放两处：角色卡网格的 `⋯` 菜单 + `EditCharacterModal` 底部。
  - 导入：`components/ImportCharacterModal` 的 `accept` 与 `file.type === "image/png"` 过滤放开到 `.png/.json/.charx`；
    解析走 `utils/sillytavern/card.ts`（`detectCharacterCardVersion` / `normalizeCharacterCard` / `toStoredCharacterCard`）。
- 验收：导出一张卡 → 拖进 SillyTavern 能识别；从 ST 导出 `.json` 卡 → 拖进我们能建角色；`.charx` 若暂不支持给明确报错而不是"仅支持 PNG"。

### T6（P1）把世界书/正则/预设的导出入口装上 ★★★
- 目标：世界书/正则/预设也能"导出"（ST 格式），导入走统一归一化（`stExtra` 原样保留）。
- 现状：`function/worldbook/export.ts`、`function/regex/export.ts` 已就绪，**UI 零调用**；
  导入侧的 `ImportWorldBookModal` / `ImportRegexScriptModal` 还没走 `normalizeWorldBookJson` / `normalizeRegexScriptJson`。
- 动哪里：给 `WorldBookEditor` / `RegexScriptEditor` 头部各加一个"导出"按钮（直接复用上面两个函数）；
  `PresetEditor` 还需要新写一个 `buildPresetExport`（预设暂时没有 ST 侧的互换函数，`utils/sillytavern/` 里只有卡/世界书/正则三份）；
  两个 Import 弹窗的解析改成先 `normalize*` 再落库。
  注意 `lib/models/regex-script-model.ts` 已把 `placement`（我们的优先级）与 `stPlacement`（ST 的作用阶段）分开，**导出时必须写回 `stPlacement`**，否则 ST 侧会读到错误的 placement。
- 验收：往返测试（导入 ST 文件 → 立刻导出 → 与原文逐键 diff，除 Softlore 不认识的键仍在 `stExtra` 里外应完全一致）。

### T7（P0，功能坏掉）正则双重转义 ★★★
- 目标：`/foo\nbar/g` 能匹配真实换行。
- 根因：`lib/core/regex-processor.ts` 的 `processFullContext()` 对 `/.../flags` 形式**调了两次** `handleEscapeSequences()`（第 70 行整串一次、第 79 行 pattern 分组再一次），
  实测 `/hello\nworld/g` → `hello\\\nworld`（`%TEMP%\regexcheck.mjs` 复现，`re.test("hello\nworld") === false`）。
- 动哪里：只在解析出 pattern 之后转义一次；同时把"非法正则静默转字面量"（三级 catch）改成：跳过该脚本 + 在编辑器列表里把这条标红 + `toast.error("第 N 条正则无效：…")`。
- 验收：`/foo\nbar/g` 命中；一条写坏的正则不再"看起来生效"，而是明确报错；补单测（`utils/__tests__/regex-escape.test.ts`）。

### T8（P1）世界书激活语义对齐（先做"不静默"，再做"全功能"）★★
- 第一步（便宜、立竿见影）：
  - `lib/core/world-book.ts` 把 `entry.selective !== false` 这条"启用"判断换成 `entry.enabled !== false`；
  - 次键：`selective === true && secondary_keys?.length` 时要求"主键命中且次键任一命中"（= ST 的 AND_ANY，先只做这一种）；
  - `use_regex` 生效（`new RegExp(key)` 命中）；
  - `organizeEntriesByPosition()` 接进装配（它写好了没人调，`insertion_order` 才会真的有用）。
- 第二步：概率/sticky/cooldown 这些**读进来但先不实现**的字段，在编辑器里显示为"从 ST 导入，本版本不生效"的灰字，别让用户以为设了有用。
- 验收：造一本含"次键 / 正则键 / selective:false / 已禁用条目"的 ST 书，激活结果与 ST 一致（至少这四项）。

### T9（P1）消息级操作条 + 从聊天进世界树 ★★★
- 目标：聊天里就能复制/编辑/重写/开分支，不用先开画布。
- 动哪里：`components/CharacterChatPanel.tsx` 的助手消息块（现在只有 `shouldShowRegenerateButton` 那一个按钮），
  加 hover 操作条；`CharacterChatHeader` 加第四个按钮「剧情分支」（顺带补进 `hooks/useTour.ts`）。
- 验收：任意一条历史助手消息都能复制/编辑/在该处开分支；头部能一键打开世界树并自动定位到当前节点。

### T10（P1）世界树交互修五处（见 §3.3）★★
- 内容：点正文=展开（不是编辑）、加 `<Controls>` + "聚焦当前节点"、节点标题 `line-clamp-2` + 展开区双栏对照、
  跳转按钮 24px 命中区 + 成功 toast、弹层内可关闭。
- 验收：连续点 10 个节点不会误开编辑弹窗；一屏内能看清"我说/它回"；跳转后 1 秒内有明确反馈。

### T11（P1）节点编辑去掉 LLM 依赖 ★★★
- 目标：改错字不需要联网、不需要额度；失败不丢编辑。
- 根因：`function/dialogue/edit.ts` 先 `dialogue.compressStory()` 生成摘要，失败直接 `throw new Error("Failed to generate summary")`；
  且 `nodeUpdates.parsedContent = { compressedContent: summary }` **整体覆盖**，把 `regexResult` / `nextPrompts` 抹掉。
- 动哪里：先写 `assistantResponse`（本地、立即成功），摘要作为**可选的二次异步任务**（失败就保留旧摘要并提示"摘要未更新"）；
  更新 `parsedContent` 时用展开合并 `{...node.parsedContent, compressedContent: summary}` 而不是替换。
- 验收：断网状态下编辑能保存并立刻在聊天里看到；`nextPrompts` 仍在。

### T12（P1）预设：顺序可调 + 字段补齐 ★★
- 目标：编辑器里拖动就能改注入顺序；能设 `role`；能加自定义条目。
- 动哪里：`lib/core/preset-assembler.ts` 的两个写死数组改成"按 `prompt.position` 排序、缺省回落到内置顺序"；
  `components/EditPromptModal.tsx` 加 `role` / `position` / `name`；`PresetEditor` 加拖拽（`framer-motion` 已在依赖里）。
- 验收：导入一份 ST 预设，顺序与 ST 里看到的一致；新增一条自定义 prompt 后它出现在预期位置。

### T13（P1）token 计数（最小可用版）★★
- 目标：世界书条目、预设提示词、当前上下文都有个"约 N tokens"。
- 动哪里：加一个轻量估算（中文按 ~1.5 字符/token、英文按 ~4 字符/token 的混合估算即可，先不要引 tiktoken 的 3MB wasm）；
  挂到 `WorldBookEditor` 列表列、`PresetEditor` 每行、聊天头部。
- 验收：数字随内容变化；单位与口径写清楚（"估算，非精确"）。

### T14（P2）角色卡搜索/标签/批量 + 卡片元信息 ★
见 §3.6。数据层不用动，纯 UI。

### T15（P2）世界书命中调试面板 ★
在编辑器里加一个"试一段文本"输入框，调 `WorldBookManager.getMatchingEntries()`，
列出命中条目 + 命中键 + 注入位置。**这是把当前"玄学调书"变成可验证的唯一办法**，成本很低（复用现成函数）。

---

## 5. 不要改的东西（我们的特色，列出来并说明为什么保留）

1. **世界树作为一等公民的数据模型**（`DialogueNode.parentNodeId` + `current_nodeId`）
   不要为了"对齐 ST"改成平铺 + `swipes[]`。ST 的 swipe 只能表达"同一条消息的多个候选"，
   跨消息分叉必须另开一份 chat 文件；我们的模型天然支持任意深度的多叉 + 回溯，**这是产品层面的代差**。
   要修的是"入口和手感"（T2/T9/T10），不是模型。
2. **结构化输出 → UI 直接消费**：`<output>` / `<next_prompts>` / `<events>` 三段式（`lib/core/preset-assembler.ts`），
   前端把 `next_prompts` 变成一键芯片。ST 没有这种"模型提议下一步"的闭环（quick-reply 要用户手写按钮）。
   这套格式约定同时撑起了记忆事件链和世界树的信息密度，**是三件事的共同地基**，动它等于推倒重来。
3. **消息行就地切 API/模型**（二级下拉：配置 → 模型）。ST 要开设置面板或打 slash command。
   坏的只是"只有最后一条消息有"（修法见 T9），下拉本身的设计（两级的"返回/选择模型"）值得留。
4. **主题系统**（5 套配色 + 跟随系统 + 语义层/兼容层分离 + `globals.css` 里写明的对比度数字）。
   ST 只有一套深色 + 用户自备 CSS。这套是资产，别为了"统一"退回单主题；要补的是**没吃变量的那几个文件**（§3.1）。
5. **助手消息渲染在 iframe 沙箱里**（`components/ChatHtmlBubble.tsx`，`sandbox="allow-scripts"` 且刻意不加 `allow-same-origin`）。
   ST 在主文档里渲染 markdown + 消毒。我们的方案在"模型能输出 HTML"这个前提下安全性高一档，**别为了省一次 postMessage 就搬回主文档**。
6. **中文优先**：`zh.json` 是主语言、`getTranslation` 缺键返回 key（这个行为本身是对的，便于暴露漏翻）、
   预设装配器里的中文输出格式约束（"输出 N 个字符…使用中文输出"）。ST 的中文是翻译层。
   我们独有的卡片/世界书/正则生态要长在中文语义上。
7. **备份链路**：全量 JSON 导出/导入 + 对话导出为 Markdown（可读）+ 本地/服务器双后端 + Google Drive。
   ST 有 `.jsonl` 与 `chat-backups.js`，但"导出成人能直接读的 Markdown"是很好的取舍，值得留。
8. **刚做完的输入框**（自适应 textarea + 中文输入法 Enter 保护 + 顶部拖拽手柄 + 高度记忆 + 一键回自动）。
   这块比 ST 的 `#send_textarea` 更细（ST 用浏览器右下角原生 resize 把手）。别回退。
9. **内置角色 + 4 步新手引导**（`lib/builtin-characters.ts` + `hooks/useTour.ts` 的 `data-tour` 锚点）。
   ST 没有内置内容与引导。要补的是把世界树加进引导（T9），不是删掉引导。

---

## 附录 A：证据索引

行号是审计时刻快照（并行改动会漂），**以片段为准**。

| 结论 | 位置（片段） |
|---|---|
| 三开关注入 i18n key | `app/character/page.tsx` `handleSubmit()`：`hints.push(t("characterChat.storyProgressHint"))` → 拼进 `<response_instructions>`；`app/i18n/index.ts` `getTranslation()` 缺键 `return key`；`zh.json`/`en.json` 的 `characterChat` 段无 `*Hint` |
| 重生成=删节点 | `app/character/page.tsx` `handleRegenerate()`：`await deleteDialogueNode({ characterId, nodeId })` 后才 `handleSendMessage()` |
| 无停止 | `components/CharacterChatPanel.tsx` 全文无 `abort`；`app/character/page.tsx` `handleSendMessage()` 是单次 `await handleCharacterChatRequest(...)` |
| 无真流式 | `function/dialogue/chat.ts`：`streaming: false` + `return new Response(JSON.stringify({ type: "complete", ... }))`；`components/ChatHtmlBubble.tsx` 的 `enableStreaming` 走 `requestAnimationFrame(processStreamingQueue)` |
| 单角色单会话 | `lib/data/roleplay/character-dialogue-operation.ts` `createDialogueTree()`：`filteredDialogues = dialogues.filter(d => d.character_id !== characterId)`；`clearDialogueHistory()` 全仓库无调用 |
| 消息操作只在最后一条 | `components/CharacterChatPanel.tsx` `shouldShowRegenerateButton()`：`if (index !== messages.length - 1) return false` |
| 世界书二次键/启用/顺序不生效 | `lib/core/world-book.ts` `getMatchingEntries()`：`entry.selective !== false` 与 `keys.some(k => fullText.includes(k))`；`organizeEntriesByPosition()` 无调用方 |
| 世界书标签带空格 | `lib/core/prompt-assembler.ts`：`` `<world information>` `` |
| 正则双重转义 | `lib/core/regex-processor.ts` `processFullContext()` 第 70/79 行两次 `handleEscapeSequences()`；实测见 `%TEMP%\regexcheck.mjs` |
| 正则静默降级 | 同文件 `catch`：`new RegExp(safePattern)` → `new RegExp(literalPattern)` |
| 卡导出缺 UI | 导出能力已在 `function/character/export.ts`（`buildCharacterCardExport`/`buildCharacterCardPng`）与 `utils/character-parser.ts`（`writeCharacterToPng`），但 `components/` 零调用；导入侧 `components/ImportCharacterModal.tsx` `accept="image/png"` + `file.type === "image/png"` |
| ST 互换层仍未接线 | 能力层：`utils/sillytavern/{card,worldbook,regex}.ts` + `function/{character,worldbook,regex}/export.ts`；`components/` 里对这些函数**零引用**（导入侧 Import 弹窗也还没改用 `normalize*`） |
| 预设顺序写死 | `lib/core/preset-assembler.ts` `orderedSystemIdentifiers` / `orderedUserIdentifiers` |
| 节点编辑依赖 LLM | `function/dialogue/edit.ts`：`dialogue.compressStory()` 失败即 throw；`parsedContent: { compressedContent: summary }` 整体覆盖 |
| 世界树点正文=编辑 | `components/DialogueTreeModal.tsx` `DialogueNodeComponent`：`<div onClick={handleNodeClick}>` → `data.onEditClick(id)` |
| 无缩放控件 | 同文件只 import/render `MiniMap`、`Background`，`Controls` 未引入 |
| 树入口在侧栏 | `components/CharacterSidebar.tsx` 两处 `setShowDialogueTreeModal(true)`；`components/CharacterChatHeader.tsx` 只有 `worldbook/regex/preset` 三个 `data-tour` 锚点 |
| 视角三态循环 | `components/CharacterChatPanel.tsx` `activeModes["perspective"]` 的 `novel → protagonist → 关` 分支 |
| 控制条硬编码中文 | 同文件 `{isControlPanelExpanded ? "收起控制" : "展开控制"}` |
| 孤儿 i18n | `zh.json` `sidebar.historyRecords/newStory/storyCollection/characterMarket/...` 在 `components/*.tsx`、`app/**/*.tsx` 零引用 |
| 硬编码色值计数 | 见 §3.1 表格（`Select-String -Pattern '#[0-9a-fA-F]{3,8}'` 逐文件统计） |

## 附录 B：复核命令

```powershell
cd "D:\000_蒲博伟_01_个人文件\GitHub\261130 Narratium.ai\Narratium"

# 1) 旧暗金色板还剩多少（目标：0）
foreach($f in @("components/ModelSidebar.tsx","components/CharacterSidebar.tsx",
  "components/CharacterChatPanel.tsx","components/CharacterChatHeader.tsx",
  "components/WorldBookEntryEditor.tsx","components/RegexScriptEntryEditor.tsx",
  "components/ImportWorldBookModal.tsx","components/ImportRegexScriptModal.tsx",
  "components/ImportPresetModal.tsx")){
  "{0,-45} {1}" -f $f, [int]((Select-String -Path $f -Pattern '#[0-9a-fA-F]{3,8}\b' -AllMatches).Matches.Count) }

# 2) 叙事开关的 key 补齐了没（目标：四个都 True）
$zh = Get-Content app/i18n/locales/zh.json -Raw | ConvertFrom-Json
foreach($k in @("storyProgressHint","novelPerspectiveHint","protagonistPerspectiveHint","sceneTransitionHint")){
  "{0,-30} {1}" -f $k, ($zh.characterChat.PSObject.Properties.Name -contains $k) }

# 3) 停止按钮真的存在了吗（目标：有命中）
Select-String -Path components/CharacterChatPanel.tsx,app/character/page.tsx -Pattern 'AbortController|abort\('

# 4) 卡/世界书/正则导出的 UI 接线了没（目标：components/ 里出现调用）
Select-String -Path components/*.tsx -Pattern 'buildCharacterCardExport|buildCharacterCardPng|buildWorldBookExport|buildRegexScriptExport'

# 5) 导入侧改走统一归一化了没（目标：Import 弹窗里有 normalize*）
Select-String -Path components/*.tsx -Pattern 'normalizeWorldBookJson|normalizeRegexScriptJson|normalizeCharacterCard'
```
