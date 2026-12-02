import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";
import { CharacterDialogue } from "@/lib/core/character-dialogue";
import { parseEvent } from "@/utils/response-parser";
import { DialogueNode, DialogueTree } from "@/lib/models/node-model";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { Character } from "@/lib/core/character";

interface EditDialogueNodeRequest {
  characterId: string;
  nodeId: string;
  assistantResponse: string;
  model_name: string;
  api_key: string;
  base_url: string;
  llm_type: string;
  language: string;
}

export interface EditDialogueNodeResult {
  success: true;
  dialogue: DialogueTree;
  /** 这次生成的新摘要；null = 没生成（内容未改动，或摘要任务失败） */
  summary: string | null;
  /** 摘要真的写进节点了吗 —— 界面据此决定要不要提示「摘要未更新」 */
  summaryUpdated: boolean;
  /** 正文与原来一字不差，什么都没写、也没碰模型 */
  unchanged: boolean;
}

/**
 * 摘要生成：**可选的后台整理，失败不算编辑失败**。
 *
 * 改一个错字为什么要联网、要额度、要模型不抽风？这里把它降级成一次可有可无的
 * 二次任务：拿不到新摘要就保留旧摘要（世界树里显示的摘要是旧的那条，但正文是新的），
 * 并且把「没更新」如实告诉调用方。
 */
async function summarizeNode(
  input: EditDialogueNodeRequest,
  node: DialogueNode,
): Promise<string | null> {
  // 没填模型名就等于「没有可以用来摘要的模型」，直接跳过。
  // 否则 ChatOpenAI 会拿空 baseURL 去撞默认的 api.openai.com，白等一轮。
  if (!input.model_name.trim()) {
    return null;
  }

  try {
    const characterRecord = await LocalCharacterRecordOperations.getCharacterById(
      input.characterId,
    );
    if (!characterRecord) {
      console.warn(`No character record for ${input.characterId}; keeping the old summary.`);
      return null;
    }

    const dialogue = new CharacterDialogue(new Character(characterRecord));
    await dialogue.initialize({
      modelName: input.model_name,
      apiKey: input.api_key,
      baseUrl: input.base_url,
      llmType: input.llm_type as "openai" | "ollama",
      language: input.language as "zh" | "en",
    });

    const compressed = await dialogue.compressStory(
      node.userInput || "",
      input.assistantResponse,
    );
    const summary = parseEvent(compressed).trim();
    return summary.length > 0 ? summary : null;
  } catch (error) {
    // 断网、额度用完、模型返回垃圾…… 都只是「摘要没更新」，正文早就存好了。
    console.warn("生成摘要失败，保留旧摘要（正文已保存）：", error);
    return null;
  }
}

/**
 * 编辑世界树里某个节点的助手回复。
 *
 * 顺序是这条函数的核心，别调换：
 *   1. 正文先落库（纯本地写，立即成功、立即在聊天里可见）；
 *   2. 摘要再单独去要（可失败）；
 *   3. 写摘要时 `parsedContent` 用**展开合并**，不要把同级的 regexResult / nextPrompts 抹掉。
 *
 * 之前是反过来的：先要摘要，失败就 `throw new Error("Failed to generate summary")`，
 * 等于「没网就不能改错字」；而且 `parsedContent` 是整体覆盖，一次编辑会把上一次生成
 * 留下的正则结果和建议输入一起清空。
 */
export async function editDialaogueNodeContent(
  input: EditDialogueNodeRequest,
): Promise<EditDialogueNodeResult> {
  const { characterId, nodeId, assistantResponse } = input;

  try {
    const dialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
    if (!dialogueTree) {
      throw new Error("Dialogue tree not found");
    }

    const node = dialogueTree.nodes.find((n) => n.nodeId === nodeId);
    if (!node) {
      throw new Error("Node not found");
    }

    // 正文一字未改：什么都不写，更不调模型（编辑弹窗里也会先拦一道）
    if (node.assistantResponse === assistantResponse) {
      return {
        success: true,
        dialogue: dialogueTree,
        summary: null,
        summaryUpdated: false,
        unchanged: true,
      };
    }

    // 第一步：正文。纯本地写，失败才是真失败。
    const afterReplyWrite = await LocalCharacterDialogueOperations.updateNodeInDialogueTree(
      dialogueTree.id,
      nodeId,
      { assistantResponse },
    );
    if (!afterReplyWrite) {
      throw new Error("Failed to update node content");
    }

    // 第二步：摘要。成功才写第二次，失败就保持旧摘要。
    const summary = await summarizeNode(input, node);
    if (!summary) {
      return {
        success: true,
        dialogue: afterReplyWrite,
        summary: null,
        summaryUpdated: false,
        unchanged: false,
      };
    }

    const latestNode = afterReplyWrite.nodes.find((n) => n.nodeId === nodeId);
    const afterSummaryWrite = await LocalCharacterDialogueOperations.updateNodeInDialogueTree(
      dialogueTree.id,
      nodeId,
      {
        // 展开合并，不是替换：regexResult / nextPrompts / incomplete 都是上一次生成的
        // 产物，编辑正文只该换 compressedContent 这一项。
        parsedContent: { ...latestNode?.parsedContent, compressedContent: summary },
      },
    );

    return {
      success: true,
      dialogue: afterSummaryWrite ?? afterReplyWrite,
      summary,
      summaryUpdated: Boolean(afterSummaryWrite),
      unchanged: false,
    };
  } catch (error) {
    console.error("Edit dialogue node content error:", error);
    // 原来这里无差别包成 "Edit dialogue node content failed"，把真正的原因
    // （找不到节点 / 找不到对话树）吞掉了，排查时全靠猜。
    throw error instanceof Error ? error : new Error("Edit dialogue node content failed");
  }
}
