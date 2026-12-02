import { WorldBookEntry } from "@/lib/models/world-book-model";
import {
  ST_WI_POSITION,
  WorldBookManager,
  WorldBookMatchOptions,
  WorldBookSessionClock,
  WorldBookSessionState,
  advanceTimedEffectState,
  createEmptySessionState,
} from "@/lib/core/world-book";
import { DialogueMessage } from "@/lib/models/character-dialogue-model";
import { DIALOGUE_ASSISTANT_LABEL, DIALOGUE_USER_LABEL } from "@/lib/core/character-history";
import { adaptText } from "@/lib/adapter/tagReplacer";

export interface PromptAssemblerOptions {
  language: "zh" | "en";
  contextWindow?: number;
}

/** `assemblePrompt` 的产物。`session` 是要落回会话的定时效果状态（sticky/cooldown）。 */
export interface PromptAssemblyResult {
  systemMessage: string;
  userMessage: string;
  /**
   * 本轮结束后的会话定时效果状态。
   *
   * 由调用方负责落盘（`WorldBookNodeTools` 写回对话树）——装配器本身是纯函数，
   * 只读入参、只输出结果，不碰任何全局状态。
   */
  session: WorldBookSessionState;
}

/**
 * 世界书条目的落点 —— 与 SillyTavern 的 `world_info_position` 一一对应。
 *
 * ST 的位置取值（world-info.js:855）和我们 `PresetAssembler` 拼出来的骨架是两套东西，
 * 这里做的是"翻译"，不是重新发明：
 *
 * | ST position | ST 语义            | 落到 Softlore 的哪里                    |
 * |-------------|--------------------|-----------------------------------------|
 * | 0 before    | 角色定义之前       | `{{worldInfoBefore}}`（system 侧）       |
 * | 1 after     | 角色定义之后       | `{{worldInfoAfter}}`（system 侧）        |
 * | 2 ANTop     | 作者注释之前       | `<chatHistory>` 之前                     |
 * | 3 ANBottom  | 作者注释之后       | `</chatHistory>` 之后                    |
 * | 4 atDepth   | 按聊天深度插入     | `<chatHistory>` 内部，第 depth 条消息处  |
 * | 5 EMTop     | 示例对话之前       | `<dialogueExamples>` 开头                |
 * | 6 EMBottom  | 示例对话之后       | `</dialogueExamples>` 结尾               |
 * | 7 outlet    | 命名出口           | `{{userInput}}` 之前（本版没有 outlet 机制）|
 *
 * 一处诚实的偏差，别在别处假装它不存在：
 * Softlore 没有独立的"作者注释"段落，所以 2/3 的锚点取"聊天历史"前后 ——
 * 在 ST 里作者注释默认就是贴在聊天历史附近注入的。
 *
 * ### `position = 4` 的 depth 换算
 *
 * 到装配器手里时 `{{chatHistory}}` 已经被 `ContextNode` 渲染成整块文本了
 * （工作流顺序：preset → context → worldBook），所以"倒数第 N 条消息"只能
 * 靠**把渲染结果按消息行切开**拿到。切分口径就是 `DialogueStory` 自己打的两个
 * 标签（`User: ` / `Character: `），标签从 `character-history` 引，不在这里复制。
 *
 * 插入位置按 ST 的 `populationInjectionPrompts`（openai.js:865-870）反推：
 * `injectIdx = depth`，而它遍历的数组是**倒序**的，所以落到正序里就是
 * `位置 = 消息总数 - depth`。于是：
 * - `depth = 0` → 最后一条消息**之后**（紧跟聊天历史）；
 * - `depth = N` → 第 N 条消息（从末尾数）**之前**，即它后面还隔着 N 条消息；
 * - `depth >= 消息总数` → 落到最老的一条之前（ST 的 `splice` 越界也是这个效果）。
 */
export class PromptAssembler {
  private language: "zh" | "en";
  private contextWindow: number;

  constructor(options: PromptAssemblerOptions) {
    this.language = options.language || "zh";
    this.contextWindow = options.contextWindow || 5;
  }

  assemblePrompt(
    worldBook: WorldBookEntry[] | Record<string, WorldBookEntry> | undefined,
    baseSystemMessage: string,
    userMessage: string,
    chatHistory: DialogueMessage[],
    currentUserInput: string,
    username?: string,
    charName?: string,
    matchOptions: WorldBookMatchOptions = {},
  ): PromptAssemblyResult {

    let finalSystemMessage = baseSystemMessage;
    let finalUserMessage = userMessage;
    let session = matchOptions.session?.state ?? createEmptySessionState();

    if (finalUserMessage.includes("{{userInput}}")) {
      finalUserMessage = finalUserMessage.replace("{{userInput}}", currentUserInput);
    }

    const hasSystemMarkers = finalSystemMessage.includes("{{worldInfoBefore}}") || finalSystemMessage.includes("{{worldInfoAfter}}");

    const stripSystemMarkers = () => {
      if (!hasSystemMarkers) return;
      finalSystemMessage = finalSystemMessage
        .replace("{{worldInfoBefore}}", "")
        .replace("{{worldInfoAfter}}", "");
    };

    if (!worldBook || (Array.isArray(worldBook) ? worldBook.length === 0 : Object.keys(worldBook).length === 0)) {
      stripSystemMarkers();
      return { systemMessage: finalSystemMessage, userMessage: finalUserMessage, session };
    }

    // 定时效果（delay/sticky/cooldown）的坐标系是"已经发生的消息条数"：
    // 当前这条待发的用户输入不算，所以要在 push 之前取长度。
    const sessionClock: WorldBookSessionClock = matchOptions.session ?? {
      messageCount: this.countSessionMessages(chatHistory),
      state: session,
    };

    const contextWithCurrentMessage = [...chatHistory];
    if (currentUserInput) {
      contextWithCurrentMessage.push({
        role: "user",
        content: currentUserInput,
        id: chatHistory.length,
      });
    }

    const matchingEntries = WorldBookManager.getMatchingEntries(
      worldBook,
      currentUserInput,
      contextWithCurrentMessage,
      { contextWindow: this.contextWindow, ...matchOptions, session: sessionClock },
    );

    // 激活结果并回会话状态 —— 只在"这一轮真的发生过激活"时才开窗
    session = advanceTimedEffectState(session, matchingEntries, sessionClock.messageCount);

    if (matchingEntries.length === 0) {
      stripSystemMarkers();
      return { systemMessage: finalSystemMessage, userMessage: finalUserMessage, session };
    }

    const groups = WorldBookManager.organizeEntriesByPosition(matchingEntries);

    // ---- system 侧：0 / 1 两个独占槽位
    if (hasSystemMarkers) {
      finalSystemMessage = finalSystemMessage
        .replace("{{worldInfoBefore}}", this.formatWorldBookEntries(groups[ST_WI_POSITION.before], username, charName))
        .replace("{{worldInfoAfter}}", this.formatWorldBookEntries(groups[ST_WI_POSITION.after], username, charName));
    }

    // ---- user 侧：其余位置全是"在某个锚点前后插入"
    const authorNoteTop = this.formatWorldBookEntries(groups[ST_WI_POSITION.ANTop], username, charName);
    const authorNoteBottom = this.formatWorldBookEntries(groups[ST_WI_POSITION.ANBottom], username, charName);
    const examplesTop = this.formatWorldBookEntries(groups[ST_WI_POSITION.EMTop], username, charName);
    const examplesBottom = this.formatWorldBookEntries(groups[ST_WI_POSITION.EMBottom], username, charName);
    const nearInput = this.formatWorldBookEntries(groups[ST_WI_POSITION.outlet], username, charName);

    finalUserMessage = PromptAssembler._insertBeforeTag(finalUserMessage, "chatHistory", authorNoteTop);
    finalUserMessage = PromptAssembler._insertAfterTag(finalUserMessage, "chatHistory", authorNoteBottom);
    finalUserMessage = PromptAssembler._insertAfterOpenTag(finalUserMessage, "dialogueExamples", examplesTop);
    finalUserMessage = PromptAssembler._insertBeforeCloseTag(finalUserMessage, "dialogueExamples", examplesBottom);

    // ---- position 4：真的按 depth 插进聊天历史里
    const depthInsertion = this._insertAtDepth(
      finalUserMessage,
      groups[ST_WI_POSITION.atDepth],
      username,
      charName,
    );
    finalUserMessage = depthInsertion.userMessage;

    // 聊天历史里一条消息都没有（首轮 / ContextNode 还没跑）时 depth 无处可落，
    // 退回"紧贴用户输入"：ST 在 chat 里注入时那一条本来就紧挨着新消息。
    if (depthInsertion.leftover) {
      finalUserMessage = PromptAssembler._insertBeforeTag(finalUserMessage, "userInput", depthInsertion.leftover);
    }

    // 7 与"锚点缺失"的兜底共用同一个落点：用户输入之前
    finalUserMessage = PromptAssembler._insertBeforeTag(finalUserMessage, "userInput", nearInput);
    finalUserMessage = PromptAssembler._appendLeftovers(finalUserMessage, [
      { content: authorNoteTop, anchor: "chatHistory" },
      { content: authorNoteBottom, anchor: "chatHistory" },
      { content: examplesTop, anchor: "dialogueExamples" },
      { content: examplesBottom, anchor: "dialogueExamples" },
      { content: depthInsertion.leftover, anchor: "userInput" },
      { content: nearInput, anchor: "userInput" },
    ]);

    return { systemMessage: finalSystemMessage, userMessage: finalUserMessage, session };
  }

  /** 已经发生的消息条数（空内容不算 —— 空回复等于没发生过）。 */
  private countSessionMessages(chatHistory: DialogueMessage[]): number {
    return chatHistory.filter(message => (message.content ?? "").trim() !== "").length;
  }

  /**
   * 按 `depth` 把条目插进 `<chatHistory>` 里。
   *
   * 返回 `leftover`：聊天历史里一条消息都没切出来时（首轮、或 `{{chatHistory}}`
   * 还是没被替换的裸占位符），这些内容交给调用方兜底，绝不静默丢。
   */
  private _insertAtDepth(
    message: string,
    entries: WorldBookEntry[],
    username?: string,
    charName?: string,
  ): { userMessage: string; leftover: string } {
    if (entries.length === 0) return { userMessage: message, leftover: "" };

    const buckets = WorldBookManager.groupAtDepthEntriesByDepth(entries);

    const openTag = "<chatHistory>";
    const closeTag = "</chatHistory>";
    const open = message.indexOf(openTag);
    const close = open === -1 ? -1 : message.indexOf(closeTag, open + openTag.length);
    if (open === -1 || close === -1) {
      return {
        userMessage: message,
        leftover: buckets
          .map(bucket => this.formatWorldBookEntries(bucket.entries, username, charName))
          .filter(Boolean)
          .join("\n\n"),
      };
    }

    const inner = message.slice(open + openTag.length, close);
    const { preamble, slots } = PromptAssembler._splitChatHistorySlots(inner);

    // 一条消息都切不出来 → 没法谈"倒数第 N 条"，交给兜底
    if (slots.length === 0) {
      return {
        userMessage: message,
        leftover: buckets
          .map(bucket => this.formatWorldBookEntries(bucket.entries, username, charName))
          .filter(Boolean)
          .join("\n\n"),
      };
    }

    // 每条消息之前要放的东西：insertBefore[i] 落在 slots[i] 前面，insertBefore[slots.length] 落在最后
    const insertBefore: string[][] = Array.from({ length: slots.length + 1 }, () => []);
    for (const bucket of buckets) {
      const content = this.formatWorldBookEntries(bucket.entries, username, charName);
      if (!content) continue;
      const index = Math.min(slots.length, Math.max(0, slots.length - bucket.depth));
      insertBefore[index].push(content);
    }

    // 拼回去：消息之间保持原来的单个换行，插入块前后各留一个空行，
    // 这样除了"多出来那几块"，渲染好的历史一个字都没动。
    let body = "";
    const append = (text: string, separator: string) => {
      body = body === "" ? text : `${body}${separator}${text}`;
    };
    if (preamble !== "") append(preamble, "\n\n");
    for (let i = 0; i < slots.length; i++) {
      if (insertBefore[i].length > 0) append(insertBefore[i].join("\n\n"), "\n\n");
      append(slots[i], "\n");
    }
    if (insertBefore[slots.length].length > 0) append(insertBefore[slots.length].join("\n\n"), "\n\n");

    const rebuilt = `${openTag}\n${body}\n${closeTag}`;
    return {
      userMessage: `${message.slice(0, open)}${rebuilt}${message.slice(close + closeTag.length)}`,
      leftover: "",
    };
  }

  /**
   * 把渲染好的聊天历史按"一条消息"切开。
   *
   * 只认行首的 `User: ` / `Character: ` —— 这是 `DialogueStory.getStory` 唯一的
   * 输出格式。两处细节：
   *
   * 1. `formatChatHistory` 会给每段加中文前缀（`最近故事：`、`历史信息：`、`开场白：`），
   *    于是每段**第一条**消息会变成 `最近故事：User: …`。这种"以冒号结尾的前缀 +
   *    消息标签"也能切开：前缀跟着那条消息走（拼回去时原样贴回前面），不单独成段。
   * 2. 消息体内部的换行（角色回复是多行 XML）跟着上一条走，不会被拆开。
   *
   * 已知边界：如果角色回复正文里**有一行以 `User: ` 开头**，它会被当成一条新消息。
   * 纯文本切分做不到区分，`depth` 在这种文本上会偏一点 —— 如实记在这里，
   * 别假装它不会发生。
   */
  private static _splitChatHistorySlots(content: string): { preamble: string; slots: string[] } {
    const labels = [DIALOGUE_USER_LABEL, DIALOGUE_ASSISTANT_LABEL];
    const lines = content.split("\n");
    const preambleLines: string[] = [];
    const slots: string[] = [];
    /** 紧挨着下一条消息的前缀（`最近故事：`），拼回那条消息头上。 */
    let pendingPrefix = "";

    for (const line of lines) {
      const startsAtZero = labels.find(label => line.trimStart().startsWith(`${label}: `));
      if (startsAtZero) {
        slots.push(pendingPrefix + line);
        pendingPrefix = "";
        continue;
      }

      // `最近故事：User: …` 这种"前缀 + 标签"：前缀贴到下一条消息前面
      const prefixed = line.match(/^([\s\S]*?[：:])\s*((?:User|Character): )/);
      const prefixedLabel = prefixed && labels.some(label => prefixed[2] === `${label}: `);
      if (prefixed && prefixedLabel) {
        pendingPrefix += prefixed[1];
        slots.push(pendingPrefix + line.slice(prefixed[1].length).trimStart());
        pendingPrefix = "";
        continue;
      }

      if (slots.length === 0) {
        if (line.trim() === "" && pendingPrefix === "") {
          preambleLines.push(line);
        } else if (pendingPrefix !== "") {
          // 前缀后面接的不是消息（极少见）→ 当前缀是普通正文
          preambleLines.push(pendingPrefix + line);
          pendingPrefix = "";
        } else {
          preambleLines.push(line);
        }
      } else {
        slots[slots.length - 1] = `${slots[slots.length - 1]}\n${line}`;
      }
    }

    // 去掉首尾因为拼接而多出来的空行
    while (slots.length > 0 && slots[slots.length - 1].trim() === "") slots.pop();
    while (slots.length > 0 && slots[0].trim() === "") slots.shift();
    while (preambleLines.length > 0 && preambleLines[preambleLines.length - 1].trim() === "") preambleLines.pop();

    return {
      preamble: [...preambleLines].join("\n").trim(),
      slots: slots.map(slot => slot.trimEnd()),
    };
  }

  /** 在 `<tag>` 之前插入（锚点不存在就原样返回，交给 `_appendLeftovers` 兜底）。 */
  private static _insertBeforeTag(message: string, tag: string, content: string): string {
    if (!content) return message;
    const anchor = `<${tag}>`;
    const index = message.indexOf(anchor);
    if (index === -1) return message;
    return `${message.slice(0, index)}${content}\n\n${message.slice(index)}`;
  }

  /** 在 `</tag>` 之后插入。 */
  private static _insertAfterTag(message: string, tag: string, content: string): string {
    if (!content) return message;
    const anchor = `</${tag}>`;
    const index = message.indexOf(anchor);
    if (index === -1) return message;
    const end = index + anchor.length;
    return `${message.slice(0, end)}\n\n${content}${message.slice(end)}`;
  }

  /** 在 `<tag>` 之后、段落内容之前插入。 */
  private static _insertAfterOpenTag(message: string, tag: string, content: string): string {
    if (!content) return message;
    const anchor = `<${tag}>`;
    const index = message.indexOf(anchor);
    if (index === -1) return message;
    const end = index + anchor.length;
    return `${message.slice(0, end)}\n\n${content}${message.slice(end)}`;
  }

  /** 在 `</tag>` 之前、段落内容之后插入。 */
  private static _insertBeforeCloseTag(message: string, tag: string, content: string): string {
    if (!content) return message;
    const anchor = `</${tag}>`;
    const index = message.indexOf(anchor);
    if (index === -1) return message;
    return `${message.slice(0, index)}${content}\n\n${message.slice(index)}`;
  }

  /**
   * 锚点整段都不存在时（用户把 preset 的某个 section 删了），
   * 把内容挂到消息末尾 —— 宁可位置不准，也不能把命中的世界书悄悄吞掉。
   */
  private static _appendLeftovers(
    message: string,
    buckets: { content: string; anchor: string }[],
  ): string {
    const leftovers = buckets
      .filter(item => item.content && !message.includes(item.content))
      .map(item => item.content);
    if (leftovers.length === 0) return message;
    return `${message}\n\n${leftovers.join("\n\n")}`;
  }

  private formatWorldBookEntries(
    entries: WorldBookEntry[],
    username?: string,
    charName?: string,
  ): string {
    if (entries.length === 0) return "";

    return entries.map(entry => {
      const tagName = entry.comment || "worldbook_entry";
      let content = entry.content || "";
      content = adaptText(content, this.language, username, charName);

      return `
      <world information>
      <tag>
      ${tagName}
      </tag>
      <content>
      ${content}
      </content>
      </world information>`;
    }).join("\n\n");
  }
}
