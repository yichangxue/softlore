import { WorldBookEntry } from "@/lib/models/world-book-model";
import {
  ST_WI_POSITION,
  WorldBookManager,
  WorldBookMatchOptions,
} from "@/lib/core/world-book";
import { DialogueMessage } from "@/lib/models/character-dialogue-model";
import { adaptText } from "@/lib/adapter/tagReplacer";

export interface PromptAssemblerOptions {
  language: "zh" | "en";
  contextWindow?: number;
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
 * | 4 atDepth   | 按聊天深度插入     | `{{userInput}}` 之前（见下方说明）        |
 * | 5 EMTop     | 示例对话之前       | `<dialogueExamples>` 开头                |
 * | 6 EMBottom  | 示例对话之后       | `</dialogueExamples>` 结尾               |
 * | 7 outlet    | 命名出口           | 与 4 同落点（本版没有 outlet 机制）       |
 *
 * 两处诚实的偏差，别在别处假装它们不存在：
 * 1. Softlore 没有独立的"作者注释"段落，所以 2/3 的锚点取"聊天历史"前后 ——
 *    在 ST 里作者注释默认就是贴在聊天历史附近注入的。
 * 2. `position === 4` 时 `depth` **没有**被换算成"倒数第 N 条消息"，条目统一落在
 *    用户输入之前。真正的按深度切分需要 `ContextNode` 把 `{{chatHistory}}` 换成
 *    可切分的数据结构，属于下一轮的事（编辑器里会明说 `depth` 不参与匹配）。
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
  ): { systemMessage: string; userMessage: string } {

    let finalSystemMessage = baseSystemMessage;
    let finalUserMessage = userMessage;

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
      return { systemMessage: finalSystemMessage, userMessage: finalUserMessage };
    }

    const adjustedChatHistory = this.adjustChatHistoryByTurns(chatHistory);
    const contextWithCurrentMessage = [...adjustedChatHistory];

    if (currentUserInput) {
      contextWithCurrentMessage.push({
        role: "user",
        content: currentUserInput,
        id: adjustedChatHistory.length,
      });
    }

    const matchingEntries = WorldBookManager.getMatchingEntries(
      worldBook,
      currentUserInput,
      contextWithCurrentMessage,
      { contextWindow: this.contextWindow, ...matchOptions },
    );

    if (matchingEntries.length === 0) {
      stripSystemMarkers();
      return { systemMessage: finalSystemMessage, userMessage: finalUserMessage };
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
    const nearInput = [
      this.formatWorldBookEntries(groups[ST_WI_POSITION.atDepth], username, charName),
      this.formatWorldBookEntries(groups[ST_WI_POSITION.outlet], username, charName),
    ].filter(Boolean).join("\n\n");

    finalUserMessage = PromptAssembler._insertBeforeTag(finalUserMessage, "chatHistory", authorNoteTop);
    finalUserMessage = PromptAssembler._insertAfterTag(finalUserMessage, "chatHistory", authorNoteBottom);
    finalUserMessage = PromptAssembler._insertAfterOpenTag(finalUserMessage, "dialogueExamples", examplesTop);
    finalUserMessage = PromptAssembler._insertBeforeCloseTag(finalUserMessage, "dialogueExamples", examplesBottom);

    // 4/7 与"锚点缺失"的兜底共用同一个落点：用户输入之前
    finalUserMessage = PromptAssembler._insertBeforeTag(finalUserMessage, "userInput", nearInput);
    finalUserMessage = PromptAssembler._appendLeftovers(finalUserMessage, [
      { content: authorNoteTop, anchor: "chatHistory" },
      { content: authorNoteBottom, anchor: "chatHistory" },
      { content: examplesTop, anchor: "dialogueExamples" },
      { content: examplesBottom, anchor: "dialogueExamples" },
      { content: nearInput, anchor: "userInput" },
    ]);

    return { systemMessage: finalSystemMessage, userMessage: finalUserMessage };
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

  private adjustChatHistoryByTurns(chatHistory: DialogueMessage[]): DialogueMessage[] {
    if (chatHistory.length === 0) {
      return [];
    }

    const adjustedHistory: DialogueMessage[] = [];
    const conversationTurns: { user: DialogueMessage, assistant?: DialogueMessage }[] = [];

    let currentTurn: { user?: DialogueMessage, assistant?: DialogueMessage } = {};

    for (const message of chatHistory) {
      if (message.role === "user") {
        if (currentTurn.user) {
          conversationTurns.push(currentTurn as { user: DialogueMessage, assistant?: DialogueMessage });
          currentTurn = { user: message };
        } else {
          currentTurn.user = message;
        }
      } else if (message.role === "assistant") {
        if (currentTurn.user) {
          currentTurn.assistant = message;
          conversationTurns.push(currentTurn as { user: DialogueMessage, assistant?: DialogueMessage });
          currentTurn = {};
        }
      }
    }

    if (currentTurn.user) {
      conversationTurns.push(currentTurn as { user: DialogueMessage, assistant?: DialogueMessage });
    }

    const recentTurns = conversationTurns.slice(-this.contextWindow);

    for (const turn of recentTurns) {
      adjustedHistory.push(turn.user);
      if (turn.assistant) {
        adjustedHistory.push(turn.assistant);
      }
    }

    return adjustedHistory;
  }
}
