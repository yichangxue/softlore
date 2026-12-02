/**
 * 「重开这一局」：清掉当前对话树，保留角色本身与它绑定的世界书/正则/预设。
 *
 * 这个功能的风险全在「点错一下就没了」，所以流程被拆成两步，调用方（页面）必须按顺序走：
 *
 *   1. `buildDialogueBackup()` —— 把**当前**对话树渲染成 Markdown，交给调用方下载；
 *   2. `restartDialogueSession()` —— 才真正丢弃旧树、建一棵新的。
 *
 * 两个函数分开而不是合成一个，是为了让「先备份、备份成功才清空」这条顺序在代码里看得见，
 * 也让单测能在不碰 DOM/下载的前提下验证两半各自的行为。
 *
 * 注意数据模型的限制：一个角色只有**一棵**对话树（树 id 就是 characterId，
 * `createDialogueTree()` 按 character_id 整体替换）。所以重开就是换树，
 * 旧树只存在于刚下载的那份 Markdown 里 —— 这也是安全网必须存在的原因。
 */

import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import {
  renderCharacterMarkdown,
  type ExportableCharacter,
  type ExportableNode,
} from "@/lib/data/dialogue-markdown";
import { getDisplayUsername } from "@/utils/username-helper";

export interface DialogueBackup {
  filename: string;
  blob: Blob;
  /** 旧树里真正有内容的节点数（不含根占位） */
  nodeCount: number;
}

function stamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** 角色名里不能出现在文件名中的字符换成下划线 */
function safeName(name: string): string {
  return (name || "character").replace(/[\\/:*?"<>|]/g, "_").trim() || "character";
}

/**
 * 把当前对话树导成 Markdown（不落盘、不下载，只返回 payload）。
 * 没有对话树时返回 null —— 调用方据此决定要不要提示「本来就没有可备份的内容」。
 */
export async function buildDialogueBackup(characterId: string): Promise<DialogueBackup | null> {
  const dialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
  if (!dialogueTree) return null;

  const record = await LocalCharacterRecordOperations.getCharacterById(characterId);
  // 卡有两种历史形状：`record.data.data.*`（v2/v3 卡）与 `record.data.*`（早期扁平卡）
  const card = (record?.data?.data ?? record?.data ?? {}) as unknown as Record<string, unknown>;

  const character: ExportableCharacter = {
    name: String(card.name ?? "未命名角色"),
    description: card.description as string | undefined,
    personality: card.personality as string | undefined,
    scenario: card.scenario as string | undefined,
    tags: Array.isArray(card.tags) ? (card.tags as string[]) : undefined,
  };

  const nodes: ExportableNode[] = dialogueTree.nodes
    .filter((node) => node.nodeId !== "root")
    .map((node) => ({
      nodeId: node.nodeId,
      parentNodeId: node.parentNodeId,
      userInput: node.userInput,
      assistantResponse: node.assistantResponse,
      thinkingContent: node.thinkingContent,
    }));

  const markdown = renderCharacterMarkdown(
    character,
    { currentNodeId: dialogueTree.current_nodeId, nodes },
    {
      userName: getDisplayUsername() || undefined,
      exportedAt: new Date(),
      source: "重开这一局之前的自动备份",
    },
  );

  const now = new Date();
  return {
    filename: `${safeName(character.name)}-dialogues-${stamp(now)}.md`,
    blob: new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    nodeCount: nodes.filter(
      (node) => (node.userInput || "").trim() || (node.assistantResponse || "").trim(),
    ).length,
  };
}

/**
 * 清空对话树并重新开始：旧树整体丢弃，新树回到「只有一个根占位」的初始状态。
 *
 * 只动 `character_dialogues` —— 角色记录、世界书、正则、预设、记忆都在别的集合里，一律不碰。
 */
export async function restartDialogueSession(characterId: string): Promise<{ clearedNodeCount: number }> {
  const before = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
  const clearedNodeCount = before
    ? before.nodes.filter((node) => node.nodeId !== "root").length
    : 0;

  await LocalCharacterDialogueOperations.createDialogueTree(characterId);

  return { clearedNodeCount };
}
