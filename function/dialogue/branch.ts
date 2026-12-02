/**
 * 「剧情分支（世界树）」的分支语义。
 *
 * 数据层本来就是一棵真树：每个 `DialogueNode` 有 `parentNodeId`，树上有 `current_nodeId`
 * （注意磁盘上的字段名就是 `current_nodeId`，不是 `current_node_id`，写错等于写丢）。
 * 这里只做两件不用改数据模型就能做到的事：
 *
 *  1. 从一条路径 + 全量节点算出每条消息「属于哪个兄弟组、第几版」，
 *     界面上的 `‹ 2/3 ›` 直接用这个结果；
 *  2. 重新生成时不删旧节点：算出「新回复该挂在谁的下面」，于是新旧回复自动成为兄弟。
 *
 * 关键取舍：节点是「一轮对话」（userInput + assistantResponse 同体），所以兄弟节点的语义是
 * **同一条用户消息的不同回复**。重新生成会再写一份 userInput —— 这是有意的：只有这样才能
 * 让新回复和旧回复挂在同一个 parent 下，而不必改数据模型。
 */

import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";
import { DialogueNode } from "@/lib/models/node-model";
import { ParsedResponse } from "@/lib/models/parsed-response";

/** 一个节点在兄弟组里的位置：第 index 个（0 起）、共 total 个、兄弟的 nodeId 列表 */
export interface BranchInfo {
  index: number;
  total: number;
  siblings: string[];
}

/** 聊天列表里的一条消息（role=user 时 id 与它所在节点的 nodeId 相同） */
export interface DialogueMessage {
  id: string;
  role: "user" | "assistant";
  thinkingContent?: string;
  content: string;
  parsedContent?: ParsedResponse | null;
  /** 只有当这个节点的兄弟数 > 1 时才带，界面据此决定要不要显示切换控件 */
  branch?: BranchInfo;
}

/**
 * 给全量节点建「nodeId → 兄弟组信息」的索引。
 *
 * 根占位节点（nodeId === "root"）不是任何人的兄弟，跳过它；
 * 其余节点按插入顺序分组，顺序天然就是分支产生的先后。
 */
export function buildBranchMap(nodes: DialogueNode[]): Map<string, BranchInfo> {
  const groups = new Map<string, string[]>();

  for (const node of nodes) {
    if (node.nodeId === "root") continue;
    const siblings = groups.get(node.parentNodeId);
    if (siblings) {
      if (!siblings.includes(node.nodeId)) siblings.push(node.nodeId);
    } else {
      groups.set(node.parentNodeId, [node.nodeId]);
    }
  }

  const branchMap = new Map<string, BranchInfo>();
  groups.forEach((siblings) => {
    if (siblings.length < 2) return;
    siblings.forEach((nodeId, index) => {
      branchMap.set(nodeId, { index, total: siblings.length, siblings: [...siblings] });
    });
  });
  return branchMap;
}

/**
 * 把「当前路径上的节点」渲染成聊天消息。
 *
 * 所有读取对话的路径（初次加载 / 切换分支 / 切换兄弟 / 删除）都走这里，
 * 免得四处各写一份 map 而漏掉兄弟信息。
 */
export function buildDialogueMessages(
  path: DialogueNode[],
  allNodes: DialogueNode[],
): DialogueMessage[] {
  const branchMap = buildBranchMap(allNodes);
  const messages: DialogueMessage[] = [];

  for (const node of path) {
    if (node.userInput) {
      messages.push({
        id: node.nodeId,
        role: "user",
        thinkingContent: node.thinkingContent || "",
        content: node.userInput,
        parsedContent: null,
      });
    }

    if (node.assistantResponse) {
      messages.push({
        id: node.nodeId,
        role: "assistant",
        thinkingContent: node.thinkingContent || "",
        // 与旧行为保持一致：有正则处理后文本就显示它，否则回落到原文
        content: node.parsedContent?.regexResult || node.assistantResponse,
        parsedContent: node.parsedContent ?? null,
        branch: branchMap.get(node.nodeId),
      });
    }
  }

  return messages;
}

/** 重新生成的计划：在删任何东西之前先算清楚新回复该挂在哪 */
export interface RegeneratePlan {
  nodeId: string;
  /** 新回复的 parent —— 与被重新生成的节点相同，于是两者成为兄弟 */
  parentNodeId: string;
  /** 重发的用户输入（节点自带，不需要在消息列表里回溯） */
  userInput: string;
  /** 该 parent 下现在有几个孩子（≥1 说明这次生成会造出第 2、3… 版） */
  siblingCount: number;
}

/**
 * 计算一次「重新生成」。
 *
 * 注意这里**没有任何写操作**：旧节点在所有时刻都还在，这就是世界树能长出第二支的原因。
 * 调用方拿到计划后自己把对话树的当前节点（`current_nodeId`）移到 parentNodeId（或直接把它作为
 * `parentNodeId` 传给聊天接口），新回复就会和旧回复成为兄弟。
 */
export async function planRegenerate({
  characterId,
  nodeId,
}: {
  characterId: string;
  nodeId: string;
}): Promise<RegeneratePlan | null> {
  const dialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
  if (!dialogueTree) return null;

  const node = dialogueTree.nodes.find((item) => item.nodeId === nodeId);
  if (!node || node.nodeId === "root") return null;
  if (!(node.userInput || "").trim()) return null;

  const siblings = dialogueTree.nodes.filter(
    (item) => item.parentNodeId === node.parentNodeId && item.nodeId !== "root",
  );

  return {
    nodeId: node.nodeId,
    parentNodeId: node.parentNodeId,
    userInput: node.userInput,
    siblingCount: siblings.length,
  };
}
