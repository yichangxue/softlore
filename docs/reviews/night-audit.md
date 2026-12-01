# Softlore 夜间只读审查

- 审查对象：`Narratium/`（HEAD `3117811`，本轮只读，未修改任何源文件）
- 审查人：review（子 agent），2026-12-02
- 方法：逐文件通读关键路径（不是只看 diff），对纯逻辑用 `node` 脚本实测（脚本放在仓库外 `C:\Users\Public\dsh-night-audit\verify.mjs`）；未运行 `pnpm build` / `pnpm test` / 写任何仓库内文件，唯一落盘产物是本报告。
- 明确不做的事：不评判命名/格式/注释风格（除非它直接导致 bug）；不评价 Electron 打包链路本身。
- **关于行号的注意**：审查期间 `components/CharacterChatPanel.tsx`(+40 行)、`app/character/page.tsx`(+35 行)、
  `components/SettingsDropdown.tsx`、`app/i18n/locales/{zh,en}.json` 被别的 agent 并行修改过
  （`git status` 可复现）。报告里的行号是**定稿时的快照**（写完后我又对着当前文件逐一核过一遍），
  引用的代码片段在当前文件里逐字存在、可直接搜索定位；若后续还有改动，以代码片段为准。
  其余被引用的文件（`lib/`、`server/`、`ChatHtmlBubble.tsx`、`migrate.ts` 等）未被动过。

严重度标尺：
- **P0 会毁数据 / 会丢用户东西**，必须马上改
- **P1 安全洞 或 功能明确坏掉**
- **P2 能触发但影响有限，或特定条件下才炸**
- **P3 体验/噪音，改起来很便宜**
- 「风险」= 当前代码没有确定错，但缺少防线，条件一变就成 bug
- 「风格」= 不影响行为的可读性/一致性问题

---

## 0. 一句话结论

数据层的抽象本身是干净的（整集合读写、双后端语义一致、迁移只复制不删除），
**真正危险的地方都不在抽象层，而在它周围的三个"没有确认/没有校验"的入口**：
「上传到服务器」「导入数据」和「用户消息用 innerHTML 渲染」。
另外代理端点把 `Authorization` 同时当作会话凭据和上游凭据，会话令牌会顺着这条路
被转发给第三方。

---

## 1. 真 bug（按严重程度排序）

### P0-1 上传到服务器 = 整体覆盖服务器端集合，而确认框只承诺"只复制"

- 位置：`lib/storage/migrate.ts:44-52`、`components/StorageSettingsModal.tsx:123-146`、
  `app/i18n/locales/zh.json:1022`、`app/i18n/locales/en.json:1018`
- 机制：`copyStorage()` 对每个集合调用 `target.writeCollection(name, rows)`。而
  `writeCollection` 的语义被显式定义为「这是该集合的完整状态」（`lib/storage/types.ts:40-41`），
  实现就是 `put(rows, "data")` / 整文件覆盖。所以"上传"不是合并，是**用本机的集合替换服务器上的集合**。
- 触发条件（很日常）：用户先在电脑 A 连上服务器、上传过一次；后来在电脑 B（本地只有几个角色）
  登录同一账号，点「上传到服务器」——服务器上 A 的全部角色与对话被 B 的少量数据替换。
  确认文案是「把这台浏览器里的全部角色与对话复制到服务器？只复制，不删除本地数据。」
  —— 它只承诺了"不删本地"，**完全没说服务器侧会被覆盖**。
- 反向同理：`migrateConfirmDownload` 写「本地已有的同名数据会被覆盖」，但实际行为是
  **整个集合被替换**，不是按 id 合并。凡本地有、服务器没有的角色/对话，会一起没。
- 建议（最小改动，先救数据）：
  1. 立刻改文案，把"整体替换"写进确认框（zh/en 各一句）；
  2. 上传前自动把服务器侧现有集合再导出成一个文件（`exportAllData()` 走同一个 adapter 即可），
     用户至少能回退；
  3. 正解是让迁移按 id 合并：
     ```ts
     // lib/storage/migrate.ts
     const rows = await source.readCollection<unknown>(name);
     const existing = await target.readCollection<Record<string, unknown>>(name);
     const byId = new Map<string, unknown>();
     for (const row of existing) byId.set(String((row as any)?.id), row);
     for (const row of rows) byId.set(String((row as any)?.id), row);  // 源优先
     if (byId.size > 0) await target.writeCollection(name, [...byId.values()]);
     ```
     （`character_dialogues` 的主键是 `d.id`，`characters_record` 是 `record.id`，都有 `id` 字段，够用。）
- 附带：`copyStorage` 的 `if (rows.length > 0)` 让空集合跳过写入。这是"意外保护"，
  但它让结果变成"部分集合合并、部分集合替换"的不一致行为；`lib/storage/__tests__/migrate.test.ts:58-66`
  只测了"空集合不覆盖"，从没测过"两边都有数据时的覆盖"，所以这个行为一直没人发现。

### P0-2 用户消息用 `dangerouslySetInnerHTML` 渲染在**父页面**，内容可由模型或备份文件控制

- 位置：`components/CharacterChatPanel.tsx:724-736`
  ```tsx
  <p className={`${serifFontClass}`}
     dangerouslySetInnerHTML={{
       __html: (message.content.match(/<input_message>([\s\S]*?)<\/input_message>/)?.[1] || "")
         .replace(/^[\s\n\r]*((<[^>]+>\s*)*)?(玩家输入指令|Player Input)[:：]\s*/i, ""),
     }} />
  ```
  这个 `__html` 里是**用户消息原文，未做任何转义**，而且它渲染在应用主文档里，
  不是在沙箱 iframe 里。也就是说，一条含 `<img onerror>` 的用户消息可以直接读到
  `localStorage` 里的 `openaiApiKey`、`serverToken`、`apiConfigs`，并改写 IndexedDB。

  对比一下：assistant 正文走 `ChatHtmlBubble` 的 iframe（`sandbox="allow-scripts"`，
  无 `allow-same-origin`），隔离是正确的；唯独用户消息这条绕过了全部隔离。
  另外全仓库**没有任何 CSP**（`next.config.ts` / `app/layout.tsx` / `vercel.json` 里
  grep `Content-Security-Policy` 零命中），所以也没有第二道防线拦下内联 `onerror`。

- 两条可落地的注入路径：
  1. **模型输出 → 建议输入 → 用户点一下 → 落盘 → 执行。**
     `nextPrompts` 是从模型输出里直接切出来的行，没有转义也没有长度上限
     （`lib/nodeflow/RegexNode/RegexNode.ts:55-63`）；它进
     `setSuggestedInputs` →「建议回复」chip（`app/character/page.tsx:576`）→
     `handleSuggestedInput()` 把原文塞进输入框（`page.tsx:744-746`）→ 用户回车发送 →
     `handleSendMessage` 存进 `node.userInput`（包装逻辑在 `page.tsx:711-726`）→
     回到上面的 `dangerouslySetInnerHTML` 执行。这个应用导入角色卡/世界书/prompt 注入是常态，
     "模型往建议回复里塞一段隐藏 HTML"完全在威胁模型内。
  2. **导入备份 JSON。** `importAllData()` 对 `character_dialogues` 的每行完全不做结构校验
     （`lib/data/local-storage.ts:89-96`），直接把 `rows` 原样写进库；一份群里流传的
     "别人的备份"里 `nodes[].userInput` 放 payload，导入 → 打开对应角色 → 执行。
- 建议：
  - 把这段改成纯文本渲染（`<p>{text}</p>`），`<input_message>` 的提取逻辑保留即可；
  - 如果确实需要在用户消息里支持格式，就复用 `ChatHtmlBubble`（进沙箱 iframe），不要在主文档里 innerHTML；
  - 顺手给 `nextPrompts` 加上长度上限 + 去掉 `<`/`>`（`RegexNode.ts:57-62`）；
  - 给 `importAllData` 加最小 schema 校验（见 P2-1）。

### P0-3 全量备份不含预设；导入非原子、无确认、出错还静默

- 位置：
  - `lib/data/local-storage.ts:54-63`（`BACKUP_COLLECTIONS` **漏了 `preset_data`**）
  - `lib/data/local-storage.ts:89-105`（`importAllData`：逐集合 `writeCollection` 直接覆盖）
  - `components/SettingsDropdown.tsx:80-97`（导入入口）
  - `function/data/export-import.ts:23-32`（把所有异常压成 `new Error("Import failed")`）
- 问题一（丢数据）：`exportAllData()` 与 `importAllData()` 都只按 `BACKUP_COLLECTIONS` 跑，
  里面没有 `preset_data`，而 `preset_data` 正是用户自写/改过的预设（`lib/data/roleplay/preset-operation.ts`）。
  所以"全量备份 → 换设备恢复"之后，**用户改过的预设全部消失**（内置预设还能从仓库重新导入，
  本地改的部分回不来了），且没有任何提示。预设也没有独立的导出入口
  —— `function/preset/download.ts` 只有内置预设的查询函数，不落盘。
  更别扭的是：服务器迁移（`lib/storage/types.ts:19-27` 的 `COLLECTIONS`）**是包含**
  `preset_data` 的，只有 JSON 全量备份漏了它 —— 两套"备份"覆盖的集合不一样，很容易让人误判。
- 问题二（半新半旧）：`importAllData` 没有事务、没有先备份、没有 schema 校验。
  它在第 2 个集合抛错时，第 1 个集合**已经被覆盖**了。典型坏输入：
  - `{"character_images":[{"data":"非base64"}]}` → 没有 `key` → `putBlob(undefined, …)` → DataError，
    排在它前面的集合已经写完；
  - 任何 `rows` 不是数组的集合会被静默跳过 → 结果是"新数据 + 旧数据"混杂态。
- 问题三（完全静默）：`handleImportData` 的 `try/catch` 只包住了 `input.click()` 之前那几行，
  `input.onchange` 里的 `await importDataFromFile(file)` 抛错会成为**未处理的 Promise rejection**：
  `alert(t("common.importFailed"))` 永远不会执行，`window.location.reload()` 也不会执行。
  用户看到的是"点了导入，什么都没发生"。
- 建议：
  ```ts
  // components/SettingsDropdown.tsx
  input.onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!window.confirm(t("common.importConfirm"))) return;     // 1. 先确认
    try {
      await importDataFromFile(file);                            // 2.
      window.location.reload();
    } catch (error) {
      alert(`${t("common.importFailed")}\n${error instanceof Error ? error.message : error}`);
    }
  };
  ```
  并让 `importAllData` 先把现有数据导出成一份内存快照，失败时回滚；
  `BACKUP_COLLECTIONS` 补上 `preset_data`（导出与导入两侧都补，否则新旧备份不兼容）。

### P1-1 乐观插入的用户消息在失败后不回滚（现在它只是一个"界面上的幽灵"）

- 位置：`app/character/page.tsx:519-525`（先把用户消息塞进 state，id 是
  `new Date().toISOString() + "-user"`，**不是**库里的节点 id）、
  `app/character/page.tsx:559-562`（`!response.ok` → 只 toast + return）、
  `app/character/page.tsx:583`（catch 里同样只 toast）
- 真实后果（第一个）：
  断网 / 上游 429 / 500 时，用户消息已经显示在界面上，但**从未写进库**。输入框已经被清空
  （`page.tsx:728`），用户重试只能重新打字；而界面里那条消息在刷新后会凭空消失 ——
  这是最容易被投诉成"丢数据"的体验。若用户继续发下一条，界面列表与库里的历史开始分叉
  （界面多一条用户消息，但那轮的 assistant 回复的 `parentNodeId` 指向的是上一条真实节点）。
- 建议：失败时把那条消息标成"发送失败 / 点击重试"（可点击重发），或者直接回滚；
  并在失败时把输入内容放回输入框，别让用户白打一遍。
- 次要（**纠正一下我第一次的判断**：这不是当前会坏的功能）：乐观 id 与落盘节点 id 不一致，
  重新加载后 user/assistant 会共用同一个真实 `nodeId`（`function/dialogue/info.ts:24-33`）。
  我原本以为"切分支会失败"，核对后确认 UI 的「跳转到此消息」按钮只出现在 **assistant**
  消息上（`CharacterChatPanel.tsx:1112-1116`），而 assistant 的 id 就是真实 `nodeId`，
  所以今天不会在这里炸。但这是个埋着的错位：任何后续想按 id 操作"最后一条用户消息"的功能
  （重发、编辑、引用）都会静默找不到节点。建议顺手让 `handleCharacterChatRequest`
  把 `nodeId` 回传、成功时替换掉乐观 id（它本来就已经把 `nodeId` 传下去了，见 `chat.ts:17`）。

### P1-2 对话树不存在时 `addNodeToDialogueTree` 直接抛异常，模型回复静默丢失

- 位置：`lib/data/roleplay/character-dialogue-operation.ts:60-84`
  ```ts
  const index = dialogues.findIndex((d: any) => d.id === dialogueId);
  ...
  if (!dialogues[index].nodes) { ... }        // index === -1 → TypeError
  ```
  调用方 `function/dialogue/chat.ts:136-147` 处的 `processPostResponseAsync` 整个包在
  `try/catch` 里，而且调用处还 `.catch((e) => console.error(...))`（`chat.ts:71-72`），
  所以：**异常被吞掉，接口照样返回 `success: true`，界面照样显示回复，库里什么都没有。**
- 触发条件：
  - 打开两个 tab 聊同一个角色，其中一个把对话树删了/清空了；
  - 用户从「本地」切到「服务器」后端但没迁移（`getStorage()` 换了 adapter，库里没有这棵树）；
  - 备份导入后 dialogue 行的 `id` 与 `character_id` 不一致（历史数据）。
- 建议：`addNodeToDialogueTree` 在 `index === -1` 时**自己建树**（`createDialogueTree` 已在同类里）
  或抛一个明确的错误；`processPostResponseAsync` 的错误必须让上层知道，
  至少 `chat.ts` 的返回体要带 `storagePersisted: false`，前端提示"这条回复没存下来"。

### P1-3 代理把 `Authorization` 原样转发给上游，而它同时又能当会话令牌用 → 会话令牌外泄

- 位置：`server/proxy.mjs:68-78`
  ```js
  const authorization = request.headers.authorization;
  if (authorization) headers.Authorization = authorization;   // 无条件透传
  ```
  `server/index.mjs:149-165`
  ```js
  const username = authenticateFrom(request, "x-softlore-session") || authenticate(request);
  ```
  设计意图（`proxy.mjs:16-20`、`CHANGELOG.md:131`）是"会话令牌走专用头，把 Authorization 留给上游 key"。
  但 `authenticate(request)` 这个兜底让 `Authorization: Bearer <会话令牌>` **也能通过认证**，
  然后同一个字符串被原样转发到 `https://opencode.ai/...`。任何用通用 OpenAI 客户端
  （只认 `Authorization`）填这个代理地址的人，都会把自己的 Softlore 会话令牌交给上游第三方。
  会话有效期 30 天（`server/auth.mjs:14`），配合 `store.sessions.json` 的哈希存储也拦不住这次泄漏。
- 顺手确认是对的：前端确实只用专用头（`lib/config/llm-endpoint.ts:52-55`、
  `components/ModelSidebar.tsx:496-497`），所以删掉 `|| authenticate(request)` 不会破坏现有功能。
- 建议：
  ```js
  // server/index.mjs:152 —— 只认专用头
  const username = authenticateFrom(request, "x-softlore-session");
  ```
  并在 `proxy.mjs` 里拒绝把看起来像会话令牌的 Authorization 转发出去（它本来就只该转发上游 key）。

### P1-4 代理的 `sessionIdFor()` 少 4 位 hex，和它自己的注释、桌面端实现都不一致

- 位置：`server/proxy.mjs:34-43`（注释写 `ses_<12位hex><14位字母数字>`）
  实际：`h.toString(16).padStart(8, "0")` 只有 **8 位** hex，最后 `.slice(0, 4+12+14)` 想截 30 位，
  但字符串只有 26 位，等于没截。
- 实测（`node` 直接 import 仓库里的 `server/proxy.mjs`，未改文件）：
  ```
  sessionIdFor("alice") -> "ses_05899680c29mdGxvcmU6YW"  (总长 26)
  hexRun = 11（8 位真 hex + salt 开头 3 位恰好也是 hex 字符）
  matches /^ses_[0-9a-f]{12}[A-Za-z0-9]{14}$/ → false
  ```
- 参照实现是对的：`desktop/lib/web-request.js:30-41` 用 `crypto.randomBytes(6).toString("hex")`
  → 12 位 hex + 14 位 alnum = 30 位，与注释一致。
- 为什么可能是真炸点：注释说这个头是上游用来做路由/缓存亲和的，格式要求是它定的。
  如果上游严格校验长度 → `/chat/completions` 直接 400 `MissingSessionID`。
  `CHANGELOG.md:132` 记录 `/api/proxy/models` 能返回 35 个模型，但 `/models` 大概率不看这个头，
  所以"GET 通"不能证明"POST 也通"。**这一条我没法验证上游（需要真 key + 真请求），标注为待验证。**
- 建议：`h.toString(16).padStart(12, "0")`，并把两个实现抽成同一份常量/函数；
  最好在 `healthz` 里打一条自检（长度/正则）。

### P1-5 登录成功不清失败计数（`recordLoginSuccess` 从未被调用）；反向代理后所有用户共用一个 IP

- 位置：`server/rate-limit.mjs:62-65`（定义了，全仓库零调用点 —— 已 grep 确认）；
  `server/index.mjs:196-216`（login 只 `recordLoginFailure`）；
  `server/index.mjs:131`（`request.socket.remoteAddress`，不读 `X-Forwarded-For`）
- 后果：`docker-compose.yml` 里 server 是独立容器，前面通常还有一层 nginx/Caddy；
  这时所有请求的 `remoteAddress` 都是 127.0.0.1，限流退化成"全站共享 10 次失败"。
  任何一个脚本失败 10 次，**包括主人在内的所有人都登不进去**，持续 5 分钟；再打就再锁。
  而 `recordLoginSuccess` 不生效，成功登录也没法把计数清零，锁会一直拖到窗口自然过期。
- 建议：登录成功处调用 `limiter.recordLoginSuccess(clientIp)`；IP 取值加一个
  `TRUST_PROXY=1` 开关，开启时用 `x-forwarded-for` 第一段。

### P2-1 `importAllData` 不做任何结构校验（与 P0-2/P0-3 是同一处，单列因为修复独立）

- 位置：`lib/data/local-storage.ts:89-105`
- 具体缺口：`Array.isArray(data[collection])` 是唯一校验。所以
  `[null]`、`[{}]`、`{"data":{"id":1}}` 都能写进库。写进去之后，`new Character(record)`
  （`lib/core/character.ts`）、`character.data.name`（`app/character/page.tsx:356`）会在
  **整个角色列表/聊天页**上炸，而且用户已经没法通过界面回退（备份文件本身是坏的）。
  另外 `item.key` 未校验（见 P0-3 问题二）。
- 建议：写库前按集合做一次浅校验（`characters_record` 必须有 `id` + `data`；
  `character_dialogues` 必须有 `id` + `nodes` 数组；blob 必须有 string `key` + `data`），
  不合格就整体拒绝并报"这份备份文件不认识"，**不要部分导入**。

### P2-2 空消息会渲染成 `No response received. Please check your network connection or API configuration.`

- 位置：`components/ChatHtmlBubble.tsx:548-550`（初始化 `showLoader = isLoading || html.trim()===""`）、
  `634-640`（非空才在 250ms 后关掉）、`1054-1062`（`showLoader` 时返回这句死文案）
- 触发：assistant 消息 `content` 为空字符串时。可达路径：
  `handleSendMessage` 里 `content: result.content || ""`（`app/character/page.tsx:571`）——
  上游返回 `success: true` 但 content 为空时，界面上就出现一条**看起来像网络故障的报错**；
  另外任何空的历史节点也会长这样。
- 顺带：这句是硬编码英文，没走 `t()`（`isLoading`/空态本应是 loading 骨架）。
- 建议：`showLoader` 时按 `isLoading` 分流 —— `isLoading` 显示骨架/打字动画，
  `!isLoading && html.trim()===""` 显示 `t("characterChat.emptyResponse")`。

### P2-3 `ChatHtmlBubble` 在条件 return 之前只跑了部分 hook —— 条件变化时 React 会抛错

- 位置：`components/ChatHtmlBubble.tsx:646-667`：`if (isFullDoc) return (<iframe …/>)`
  而这个 return **之后**还有四个 hook：`useEffect` ×4（`943`、`1012`、`1025`、`1042`）。
  同一个组件实例只要 `isCompleteHtmlDocument(rawHtml)` 的值翻转一次，
  hook 数量就变（12 → 8），React 会抛
  `Rendered fewer/more hooks than during the previous render`，整棵聊天面板崩掉。
- 触发：需要"同一个 `message.id` 的内容被原地改写成/改出完整 HTML 文档"。
  当前流式是假流式（见风险 R3），一次成型，所以平时不会撞上；但
  `fetchLatestDialogue()` 会用新内容、同样的 id 重建整个 `messages`（`app/character/page.tsx:280-314`），
  一旦某个节点内容被编辑成以 `<!doctype html>` 开头（或反过来去掉 `</html>`），
  下一次刷新就崩。属于"埋着的定时炸弹"，不是每天会踩的坑。
- 建议：把 `isFullDoc` 分支挪到所有 hook 之后（用两个子组件拆开最省事）：
  `return isFullDoc ? <FullDocFrame …/> : <BubbleFrame …/>`，两个子组件各自持自己的 hook。
- 备注：`eslint-plugin-react-hooks` 装在 `package.json` 的 devDependencies 里，但
  `eslint.config.mjs` 里既没有 import 也没有注册它（只有 `@typescript-eslint` 和 `@next/eslint-plugin-next`），
  所以 `react-hooks/rules-of-hooks` 这条规则**实际没跑**，`pnpm lint` 抓不到这个。
  顺手把它接进 flat config 是性价比很高的一步（会连带发现别的 hooks 问题）。

### P2-4 iframe 上报的高度不校验：一句 `postMessage` 就能把聊天页撑爆

- 位置：`components/ChatHtmlBubble.tsx:950-960`
  ```ts
  if (e.source === frameRef.current?.contentWindow && … e.data.__chatBubbleHeight) {
    frameRef.current!.style.height = `${e.data.__chatBubbleHeight + 30}px`;
  ```
  `e.source` 的检查是对的，但高度值本身没有任何范围/类型约束。iframe 里跑的是
  **模型/角色卡提供的 HTML**（`allow-scripts` 保留），一行
  `parent.postMessage({__chatBubbleHeight: 100000}, "*")` 就能让气泡变成 10 万像素高，
  输入框被顶到屏幕外，页面基本不能用了；传个字符串则得到 `NaNpx`。
- 建议：`const h = Number(e.data.__chatBubbleHeight); if (!Number.isFinite(h)) return; … Math.min(Math.max(h,40), 20000)`。

### P2-5 `llmSettings` 分支只读不解析，会把温度参数强制拉回 0.9

- 位置：`lib/core/character-dialogue.ts:90-109`
  ```ts
  const savedSettings = localStorage.getItem("llmSettings");
  if (savedSettings) { llmSettings = { temperature: 0.9, … }; }   // 没用 savedSettings 的值
  ```
  读了 key 却从没 `JSON.parse`，而且整仓库**没有任何地方写这个 key**（已 grep 确认），
  所以现在它是个死分支：一旦将来有人开始写它，用户设置的温度/惩罚系数不但不生效，
  还会把调用方传进来的 `options.temperature` 覆盖成 0.9。
- 建议：要么删掉这段，要么老老实实 `llmSettings = { ...llmSettings, ...JSON.parse(savedSettings) }`。

### P2-6 `getStorage()` 的缓存不随 `saveServerConfig()` 失效 → 换账号后仍用旧令牌写旧账号

- 位置：`lib/storage/index.ts:17,25-29,31-47`；`lib/storage/server-adapter.ts:25-29`（`saveServerConfig` 只写 localStorage）
- 触发：当前已在 `server` 模式下（`cached` 是带着旧 token 的 `ServerStorageAdapter`），
  用户在存储设置里直接输入另一个账号并点「登录」（`StorageSettingsModal.tsx:84-97`，
  中间没有 logout）。`localStorage` 里的 token 换成新的，但 `cached` 还是旧的
  → 界面显示"已连接 B"，读写其实还在 A 的账号里。
- 建议：`saveServerConfig()` / `clearServerConfig()` 里调 `setStorageMode(getStorageMode())` 来清缓存，
  或者干脆把 `cached` 的键设成 `baseUrl+token`。

### P2-7 超过体积上限的 PUT 会先把 socket destroy 掉，前端把它报成"连不上服务器"

- 位置：`server/index.mjs:73-91`（超限 → `reject` + `request.destroy()`）、
  `lib/storage/server-adapter.ts:72-74`（`fetch` 抛错一律映射成「连不上服务器：<baseUrl>」）
- 触发：`MAX_JSON_BYTES = 32 MB`（`index.mjs:39`）。导入一份大备份到服务器、或某个角色的
  对话树特别大时，请求被中途掐断，浏览器报 `net::ERR_CONNECTION_RESET`，
  用户看到的是"连不上服务器 http://…"，方向完全错了（服务器活着、只是拒收）。
- 建议：超限时不要 destroy，正常读完剩余数据后回 413 + 中文原因；
  或者前端在 PUT 前先算 `JSON.stringify(rows).length` 并给出明确提示。

### P2-8 删除角色不清理图片 blob / 世界书 / 记忆

- 位置：`lib/data/roleplay/character-record-operation.ts:60-75`
  （删了 `characters_record` 行和 `character_dialogues` 树，**`character_images` 里的 `<id>.png` 留着**）
- 后果：不是数据丢失，是反向的：用户以为删干净了，头像和记忆仍在库里，
  导出备份时还会带上。隐私 + 存储膨胀。
- 建议：`deleteCharacter` 里一并 `deleteBlob(record.imagePath)`，并调用
  `WorldBookOperations` / `MemoryOperations` 的按角色清理。

### P3-1 blob key `"."` 能通过白名单

- 位置：`server/store.mjs:129-137`；实测：
  ```
  sanitizeBlobKey(".")   -> ACCEPT "."
  sanitizeBlobKey("..")  -> REJECT
  sanitizeBlobKey("a..b")-> REJECT
  ```
- 后果：`path.join(blobDir, ".")` = blobDir 本身 → `readFileSync(目录)` → `EISDIR` → 500。
  只能自己打自己（`/api/blobs/.` 需要先登录），影响有限。
- 建议：加一条 `key === "." || key === ".."` 的拒绝；顺手把 `.` 开头的也挡掉（`listBlobs` 还依赖 `readdir`，不冲突）。

### P3-2 用户名 `".."` 合法（实测）

- 位置：`server/auth.mjs:40-42`：`/^[A-Za-z0-9_.-]{2,32}$/`，实测 `isValidUsername("..") === true`。
- 后果：**不是**路径穿越（目录名是 `u-..`，`u-` 前缀挡住了），但会造出一个名字叫 `u-..` 的用户目录，
  在 `ls`/备份脚本/运维眼里很容易看错；注册一个叫 `..` 的账号也没人想要。
- 建议：拒绝纯点号/纯横线的用户名（`/^[A-Za-z0-9_][A-Za-z0-9_.-]{1,31}$/`，且不能是 `.`/`..`）。

### P3-3 错误信息不可行动：把对象塞进模板串

- 位置：`app/character/page.tsx:292`、`348`、`459`
  ```ts
  throw new Error(`Failed to load dialogue: ${response}`);   // → "…: [object Object]"
  ```
  这三个 catch 会把这个字符串一路显示到聊天页的错误屏（`page.tsx:665-681`）。
- 建议：`${JSON.stringify(response)}` 或 `${response?.message ?? "unknown"}`。

### P3-4 `enableStreaming` 打开时，iframe 里会有两个东西同时写 `#content-wrapper`

- 位置：`components/ChatHtmlBubble.tsx:670-705`（假流式脚本每秒往 `wrap.innerHTML` 塞切片）
  vs `1025-1039`（React effect 每次 `processedHtml` 变就 `doc.body.innerHTML = ""` 再重建 div）
- 后果：effect 一跑，流式脚本手里那个 `content-wrapper` 就成了**脱离文档的节点**，
  后续切片全写进空气；极端情况下表现为"开了流式反而空白/闪烁"。
- 建议：二选一。既然真正的流式（token 级）在 LLM 层没开（见风险 R3），
  这个前端假动画性价比很低，建议删掉。

### P3-5 `messages.map` 用 index 当 key

- 位置：`components/CharacterChatPanel.tsx:718`（`messages.map`）、`722` 与 `740`（两处 `key={index}`）
- 后果：切换分支/重新生成后列表整体替换，`ThinkBubble` 的展开状态会串到别的消息上
  （`ChatHtmlBubble` 内部有 `key={message.id}`，所以正文不受影响）。
- 建议：`key={message.id}`。

---

## 2. 风险（当前不算错，但没有防线）

- **R1 整集合 read-modify-write 没有并发控制（这一条是全局性的，值得单列）**
  所有 operation 都是「读整个数组 → 改 → 写回」（`lib/storage/types.ts:8-16` 明确如此设计），
  `writeCollection` 没有 `If-Match`/版本号。本地场景：两个标签页同时聊同一个角色，
  后写的那个把先写的消息整条覆盖掉。服务器场景更现实：**手机和电脑同时登录一个账号**，
  几乎同时各发一条，必丢一条。数据是"用户的聊天记录"，丢一条就是丢。
  改法（不用重构接口）：给 `collections` 加一个 `version` 字段，`PUT` 带 `If-Match`，
  冲突时返回 409 让前端重读；或者在 server 端对同一 (user, collection) 做写入串行化 + 读-改-写整体在锁内完成。

- **R2 `LocalStorageAdapter` 每次操作都 `openDB()` 且从不 `close()`**
  （`lib/storage/local-adapter.ts:84,101,113,130,143,155,176`）
  每次读写都新建一个连接，靠 GC 回收。日常规模看不出来，但一旦将来 bump `DB_VERSION`
  （现在 10），旧连接会让 `onupgradeneeded` 卡在 `blocked`，表现为"应用启动后数据全空"。
  建议：模块级 cache 一个 `Promise<IDBDatabase>`，并在 `onversionchange` 里 `close()`。

- **R3 "流式"是假的，开关名不副实**
  `lib/core/character-dialogue.ts:131` `streaming: false` 是**硬编码**；
  `setupLLM` 里解构出来的 `streaming` 参数（第 63 行）根本没用上；
  `function/dialogue/chat.ts:51` 传的 `streaming: false` 也被忽略。
  UI 上的"流式输出"开关（`CharacterChatPanel.tsx:985-1039`）只驱动
  `ChatHtmlBubble` 里的前端逐字动画。所以"流式中断留下半截消息"这个担心**不存在**
  （因为它压根不是流），但用户以为自己在用流式，实际是一次性等完整响应。
  顺带：`chat.ts:52` 又写了 `streamUsage: true` 配 `streaming: false`，语义很可疑。

- **R4 `runTransaction()` 是死代码，且实现是坏的**
  `lib/storage/local-adapter.ts:51-73`：`handlers.onSuccess` 收下来只为了 `void` 掉，
  结果永远是 `undefined`；`onError` 从未被挂。现在没人调用（已确认），
  但它躺在适配器里，下一个想"写两条记录"的人看见它就会用，然后拿到永远 resolve 成 undefined 的 Promise。
  建议直接删除，或按注释所说补成"等 tx.oncomplete、收集 request 结果"的真实实现。

- **R5 `NEXT_PUBLIC_*` 把 API key 打进静态包**
  `.env.example:4`、`components/ModelSidebar.tsx:75`、`lib/core/config-manager.ts:130-132`：
  `NEXT_PUBLIC_API_KEY` / `TAVILY` / `JINA` / `FAL` 都属于 build-time 注入，
  部署后任何访客都能从 JS 里读出来。`.env.example` 的注释（"You can set them in Vercel"）
  容易让新手把自己的真 key 填进去。建议在注释里明确写"这些会公开，只填可公开的 key"。

- **R6 `/healthz` 泄漏内部信息**
  `server/index.mjs:139-142` 返回 `dataDir` 和 `proxyUpstream`（完整上游地址）。
  未认证可读。建议去掉 `dataDir`。

- **R7 代理无凭据地反射 Origin**
  `server/proxy.mjs:109-113` 把 `request.headers.origin` 原样回写（不加
  `Allow-Credentials`）。因为代理用 header 认证而不是 cookie，所以这本身不构成 CSRF/cookie 盗用；
  但配合 P1-3 的令牌泄漏，任意站点都能读走代理响应。建议收紧成
  `ALLOWED_ORIGINS` 里的值，不匹配就不发 CORS 头。

- **R8 `ChatHtmlBubble` 的单元测试测的不是组件**
  `components/__tests__/ChatHtmlBubble.test.ts:3-9` 把引号处理逻辑**复制**了一份
  （而且复制的是旧版：`<span class="dialogue">`，组件里早就改成 `<talk>` 了），
  然后断言这段复制品。XSS 面最大的那个组件实际零覆盖。

- **R9 `sessions.json` 只增不减**
  `server/store.mjs:86-99`：`findSession` 发现过期只返回 null，不删。
  自用规模无感，但文件会无限增长，而且 `saveSession` 每次 login 都重写整个文件。

- **R10 `needsProxy()` 没有调用点**
  `lib/config/llm-endpoint.ts:60-63`：定义了"UI 里判断要不要提示"，但 UI 里没用。
  用户填 opencode.ai 地址又不勾代理时，报错来自上游的 CORS/403，指不到正确方向。

- **R11 三处版本号目前一致（好消息，留个看门狗建议）**
  `package.json:3` = `lib/version.ts:11` = `android/app/build.gradle:17` 都是 `0.6.0`，
  `versionCode 6`（`build.gradle:16`）。但 `versionCode` 没有任何测试守护，
  `lib/__tests__/version.test.ts` 只比 `package.json` 和 `lib/version.ts`。
  建议补一条"`versionCode` == 主版本*10000+次版本*100+补丁"的断言，或者至少在 `docs/RELEASING.md` 里写成一步。
  另外 `desktop/package.json` 的版本被 `desktop/lib/web-request.js:23` 拿去做 UA
  （现在是 `0.6.0`，第四处、同样没进测试比对）。建议把"版本号要在哪几处出现"写成清单，
  或者干脆让 android/desktop 的版本在发版脚本里从 `package.json` 生成。

---

## 3. 风格建议（不影响行为，顺手改）

- `lib/storage/local-adapter.ts:66-71`：`const originalOnSuccess = handlers.onSuccess; void originalOnSuccess;`
  是纯噪音，跟着 R4 一起删。
- `lib/core/character-dialogue.ts:66` `safeModel` 只做了一次 `trim`，后面每个分支都再判一次空；
  不如在入口统一成 `throw new Error("未选择模型")`，比把空字符串发给上游、拿一个
  `404 model not found` 更好读。
- `app/character/page.tsx:204-205`、`309-310` 是空的 `else {}` 分支，删掉。
- `app/character/page.tsx:187-203`、`253-270`：`setTimeout(…, 100)` 里再 `setState`，
  只是为了让"先删后加"的顺序好看一点；用 `await` + 单个 `setMessages` 更稳（也顺手符合 P1-1）。
- `components/ChatHtmlBubble.tsx:9-79` 的 `VirtualRenderQueue` 是**模块级单例**（`globalRenderQueue`），
  所有消息气泡共享一个队列；某个气泡卸载时 `renderQueueRef.current.clear()`（第 1050 行）
  会把别的气泡排队的任务一起清掉。要么改成 per-instance，要么别 clear。
- `ChatHtmlBubble.tsx:81-117` 的 `convertMarkdown` 会把纯文本里的引号包成 `<talk>`，
  但**不转义** `<`/`>`，所以 `a < b` 这种输入在 iframe 里的表现依赖浏览器容错。
  在沙箱里不构成安全问题，但会偶发渲染错乱。
- `server/index.mjs:105-121`：`authenticateFrom` 和 `authenticate` 两份几乎一样的正则，
  合成一个 `bearerToken(request, headerName)` 更好维护（也顺手修 P1-3）。

---

## 4. 我实测了什么

脚本：`C:\Users\Public\dsh-night-audit\verify.mjs`（**仓库之外**、也不在 `%TEMP%` 下，
但同样没有写仓库内任何文件、没有生成临时数据目录；只 `import` 仓库里的 `server/*.mjs`
纯函数，不构造 `FileStore`）。

| 结论 | 实测方式 | 结果 |
|---|---|---|
| `isValidUsername("..") === true` | 直接调用 `server/auth.mjs` | ✅ 确认（P3-2） |
| `isValidUsername("a") === false`（最短 2 位） | 同上 | ✅ |
| `sessionIdFor()` 只有 8 位 hex / 总长 26 / 不匹配注释格式 | 直接调用 `server/proxy.mjs` | ✅ 三个用户名都复现（P1-4） |
| `sanitizeBlobKey(".")` 放行、`".."`/`"a..b"`/`"a/b"` 拒绝 | 直接调用 `server/store.mjs` 的静态方法 | ✅（P3-1） |
| 代理默认上游是 `https://opencode.ai/zen/go/v1` | 调用 `upstreamBase()` | ✅ |
| `recordLoginSuccess` 没有调用点 | `Select-String -Path server/*.mjs` | ✅ 只匹配到定义（P1-5） |
| 版本号三处一致（`0.6.0`/`0.6.0`/`0.6.0`） | 读三个文件 | ✅ |
| 仓库里没有 `localStorage.clear()`（历史上那个 bug 确实修了） | 全仓 grep | ✅ 只剩 `scripts/verify-offline.mjs`（Playwright 脚本，不在应用运行时路径上） |
| `ChatHtmlBubble` 的 hook 数量会随 `isFullDoc` 变化 | 静态分析（`943/1012/1025/1042` 都在 `646-667` 的 return 之后） | 未运行 React 验证 |

**没能实测的**（原因写在括号里）：`sessionIdFor` 的格式上游是否真的校验（需要真 key + 真请求）；
`ChatHtmlBubble` 的 hook 崩溃（需要浏览器里把消息编辑成 HTML 文档，本轮只读且不能改数据）；
XSS 链路的端到端执行（同上，需要真实导入一份恶意 JSON 才能确定，本轮只做到"代码路径可达"）。

---

## 5. 最该先修的 3 件事

1. **P0-1 上传覆盖**：先改确认文案 + 上传前自动备份服务器侧数据，再做按 id 合并。
   这是唯一一条"正常操作就能把用户几周聊天记录一次性清掉"的问题。
2. **P0-2 用户消息 innerHTML**：改成纯文本渲染（一行改动），同时给 `nextPrompts` 去尖括号。
   `localStorage` 里躺着 API key 和服务器令牌，这个洞的收益对攻击者最高。
3. **P0-3 备份不含预设 + 导入非原子**：`BACKUP_COLLECTIONS` 补 `preset_data`，
   导入前加确认、加 try/catch、失败回滚。这条同时是"用户自己想救数据时唯一的手段"，
   手段本身不可靠，前面两条的损失就没法挽回。

> 如果你的排期只够一条：修 P0-1 的文案 + 备份（半天），
> 因为它是唯一一条**用户完全不知情**的数据丢失路径。

---

## 6. 我没覆盖到的区域（如实说）

- **插件系统**（`lib/plugins/*`，约 40 KB）：只扫了 `plugin-registry.ts` 里的
  `removeStorage`（`localStorage.removeItem("plugin_"+key)`，看起来安全），
  没有审插件加载/执行权限模型。插件如果能拿 DOM，那 P0-2 的威胁模型要重估。
- **`lib/data/roleplay/memory-operation.ts` + `lib/core/memory-manager.ts`**（RAG 记忆，32 KB）：
  完全没看。它的写入量比对话还大（每条消息都可能写记忆），是 R1 并发丢数据的高发区。
- **`lib/data/agent/agent-conversation-operations.ts`**（19 KB）：没看。
- **`lib/workflow/` + `lib/nodeflow/` 的执行引擎**：只看了 `RegexNode`（因为它是 nextPrompts 的源头）
  和 `WorkflowEngine` 的入口签名，节点失败/重试/回滚语义没审。
- **`components/DialogueTreeModal.tsx`（66 KB）、`PresetEditor.tsx`（57 KB）、
  `WorldBookEditor.tsx`、`ModelSidebar.tsx`（85 KB）**：只 grep 了危险模式
  （`innerHTML`/`localStorage`/`fetch`），没逐行读。`ModelSidebar` 里 `fetchAvailableModels`
  直接对着 `config.baseUrl` 发请求（`CharacterChatPanel.tsx:471`），
  跨域/代理场景下错误提示质量没验证。
- **`app/character-cards/page.tsx`**（角色卡导入导出的主界面）：没读。
  因此"导入角色卡"这条链路的 XSS/拦截我没能给出结论，只确认了
  `function/character/import.ts` 不导入对话。
- **PWA / Service Worker**（`public/sw.js`、`pwa-dist/`）：没看缓存策略，
  "旧版本 JS 被 SW 缓存住导致读到旧 schema"这类风险没排查。
- **`scripts/` 下的验证脚本**（`verify-backup.mjs`、`verify-offline.mjs`）：
  它们会 `indexedDB.deleteDatabase("CharacterAppDB")` / `localStorage.clear()` —— 只在脚本里，
  但说明"备份/导入"这条链路有过自动化验证，我没跑（会写仓库外的浏览器缓存）。
- **桌面端**：只核对了 `desktop/lib/web-request.js` 的 UA/session id 与服务器代理的换算逻辑
  （发现 P1-4 的不一致），Electron 主进程（`main.js`、`app-protocol.js`）没读。
- **A11y / i18n 完整性**：没系统检查。只注意到 P2-2 的硬编码英文，
  以及 `zh.json`/`en.json` 里 `storage.*` 的文案与实现不一致（P0-1）。
- `pnpm build` / `pnpm test` / `tsc --noEmit` 全部**没跑**（按约束，避免占用 `out/` 与写入
  `tsconfig.tsbuildinfo`）。所以类型错误、lint 错误、测试红线上面的结论**没有覆盖**。
