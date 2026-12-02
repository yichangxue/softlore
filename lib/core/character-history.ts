import { DialogueMessage } from "@/lib/models/character-dialogue-model";

/**
 * 聊天历史里"一条消息"的行首标签。
 *
 * 导出是为了让装配器能反过来把渲染好的历史**按消息切开** —— 世界书的
 * `position = atDepth` 要插在"倒数第 N 条消息"的位置，而 `{{chatHistory}}`
 * 到装配器手里时已经是 `DialogueStory` 拼好的整块文本了（ContextNode 先跑）。
 * 标签只此一份，改这里两边一起变。
 */
export const DIALOGUE_USER_LABEL = "User";
export const DIALOGUE_ASSISTANT_LABEL = "Character";

export class DialogueStory {
  language: string;
  userInput: string[];
  responses: string[];

  constructor(language: string, userInput: string[] | null = null, responses: string[] | null = null) {
    this.language = language;
    this.userInput = userInput || [];
    this.responses = responses || [];
  }

  getStory(startIndex: number | null = null, endIndex: number | null = null): string {
    if (startIndex === null) startIndex = 0;
    if (endIndex === null) endIndex = this.responses.length;
  
    let result = "";
    const userLabel = DIALOGUE_USER_LABEL;
    const assistantLabel = DIALOGUE_ASSISTANT_LABEL;
  
    for (let i = startIndex; i < endIndex; i++) {
      const userInput = this.userInput[i];
      const response = this.responses[i];
  
      if (userInput) result += `${userLabel}: ${userInput}\n`;
      if (response) result += `${assistantLabel}: ${response}\n`;
    }
  
    return result.trim();
  }  
}

export class CharacterHistory {
  language: string;
  systemMessage: string;
  memLen: number;
  recentDialogue: DialogueStory;
  historyDialogue: DialogueStory;

  constructor(language: string, systemMessage: string = "", memLen: number = 10) {
    this.language = language;
    this.systemMessage = systemMessage;
    this.memLen = memLen;
    this.recentDialogue = new DialogueStory(language);
    this.historyDialogue = new DialogueStory(language);
  }

  getRecentHistory(): string {
    return this.recentDialogue.getStory(this.recentDialogue.userInput.length - this.memLen, this.recentDialogue.responses.length);
  }

  getCompressedHistory(): string {
    return this.historyDialogue.getStory(0, this.historyDialogue.responses.length - this.memLen);
  }

  getSystemMessage(): string {
    return this.systemMessage;
  }

  getMessages(): DialogueMessage[] {
    const messages: DialogueMessage[] = [];
    
    const length = Math.min(this.recentDialogue.userInput.length, this.recentDialogue.responses.length);
    for (let i = 0; i < length; i++) {
      if (this.recentDialogue.userInput[i]) {
        messages.push({
          role: "user",
          content: this.recentDialogue.userInput[i],
          id: i * 2,
        });
      }

      if (this.recentDialogue.responses[i]) {
        messages.push({
          role: "assistant",
          content: this.recentDialogue.responses[i],
          id: i * 2 + 1,
        });
      }
    }
    
    if (this.recentDialogue.userInput.length > this.recentDialogue.responses.length) {
      const lastUserIndex = this.recentDialogue.userInput.length - 1;
      messages.push({
        role: "user",
        content: this.recentDialogue.userInput[lastUserIndex],
        id: messages.length,
      });
    }
    
    return messages;
  }
}
