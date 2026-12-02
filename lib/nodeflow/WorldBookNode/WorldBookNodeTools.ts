import { NodeTool } from "@/lib/nodeflow/NodeTool";
import { Character } from "@/lib/core/character";
import { PromptAssembler } from "@/lib/core/prompt-assembler";
import { DialogueMessage } from "@/lib/models/character-dialogue-model";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import { getCooldownTurns, getDelayTurns, getStickyTurns } from "@/lib/core/world-book";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";

export class WorldBookNodeTools extends NodeTool {
  protected static readonly toolType: string = "worldBook";
  protected static readonly version: string = "1.1.0";

  static getToolType(): string {
    return this.toolType;
  }

  static async executeMethod(methodName: string, ...params: any[]): Promise<any> {
    const method = (this as any)[methodName];
    
    if (typeof method !== "function") {
      console.error(`Method lookup failed: ${methodName} not found in WorldBookNodeTools`);
      console.log("Available methods:", Object.getOwnPropertyNames(this).filter(name => 
        typeof (this as any)[name] === "function" && !name.startsWith("_"),
      ));
      throw new Error(`Method ${methodName} not found in ${this.getToolType()}Tool`);
    }

    try {
      this.logExecution(methodName, params);
      return await (method as Function).apply(this, params);
    } catch (error) {
      this.handleError(error as Error, methodName);
    }
  }

  static async assemblePromptWithWorldBook(
    characterId: string,
    baseSystemMessage: string,
    userMessage: string,
    currentUserInput: string,
    language: "zh" | "en" = "zh",
    contextWindow: number = 5,
    username?: string,
    charName?: string,
  ): Promise<{ systemMessage: string; userMessage: string }> {
    try {
      const characterRecord = await LocalCharacterRecordOperations.getCharacterById(characterId);
      const character = new Character(characterRecord);

      const dialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);

      // 整段历史（不在这里切窗口）：装配器自己按 contextWindow 决定扫描文本，
      // 而 delay / sticky / cooldown 的坐标系是"已经发生了多少条消息"，
      // 提前切掉就没法算了。
      const chatHistory = dialogueTree ? await this.getChatHistory(characterId) : [];

      const promptAssembler = new PromptAssembler({
        language,
        contextWindow,
      });

      const entries: WorldBookEntry[] = Array.isArray(character.worldBook)
        ? character.worldBook
        : Object.values(character.worldBook ?? {});

      // 没配定时效果就不传会话状态：这一轮的行为、以及"每轮往对话树写一次"的开销
      // 都和上一版完全一致。delay 只需要消息条数（不存状态），sticky/cooldown 才需要写回。
      const usesClock = entries.some(entry =>
        getStickyTurns(entry) > 0 || getCooldownTurns(entry) > 0 || getDelayTurns(entry) > 0,
      );
      const usesPersistentState = entries.some(entry =>
        getStickyTurns(entry) > 0 || getCooldownTurns(entry) > 0,
      );

      const result = promptAssembler.assemblePrompt(
        character.worldBook,
        baseSystemMessage,
        userMessage,
        chatHistory,
        currentUserInput,
        username,
        charName,
        usesClock
          ? {
            // 会话级定时效果：状态从对话树读，算完写回去
            session: {
              messageCount: chatHistory.filter(message => (message.content ?? "").trim() !== "").length,
              state: dialogueTree?.timedWorldInfo ?? { sticky: {}, cooldown: {} },
            },
          }
          : {},
      );

      // sticky / cooldown 的窗口往里挂一步。写失败不影响这一轮生成 —— 下一次扫描
      // 会从旧状态重新开始，最坏情况是"少粘一轮"，不是"把 prompt 弄坏"。
      if (usesPersistentState && dialogueTree) {
        await LocalCharacterDialogueOperations.setTimedWorldInfo(characterId, result.session);
      }

      return { systemMessage: result.systemMessage, userMessage: result.userMessage };
    } catch (error) {
      this.handleError(error as Error, "assemblePromptWithWorldBook");
    }
  }

  static async getChatHistory(characterId: string): Promise<DialogueMessage[]> {
    try {
      const dialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
      if (!dialogueTree) {
        return [];
      }

      const nodePath = dialogueTree.current_nodeId !== "root"
        ? await LocalCharacterDialogueOperations.getDialoguePathToNode(characterId, dialogueTree.current_nodeId)
        : [];
      
      const messages: DialogueMessage[] = [];
      let messageId = 0;
      
      for (const node of nodePath) {
        if (node.parentNodeId === "root" && node.assistantResponse) {
          continue;
        }
        
        if (node.userInput) {
          messages.push({
            role: "user",
            content: node.userInput,
            id: messageId++,
          });
        }
        
        if (node.assistantResponse) {
          messages.push({
            role: "assistant", 
            content: node.assistantResponse,
            id: messageId++,
          });
        }
      }

      return messages;
    } catch (error) {
      this.handleError(error as Error, "getChatHistory");
      return [];
    }
  }
} 
