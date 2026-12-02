import { ParsedResponse } from "@/lib/models/parsed-response";
import type { WorldBookSessionState } from "@/lib/core/world-book";

export class DialogueNode {
  nodeId: string;
  parentNodeId: string;
  userInput: string;
  assistantResponse: string;
  fullResponse: string;
  thinkingContent?: string;
  parsedContent?: ParsedResponse;
  constructor(
    nodeId: string,
    parentNodeId: string,
    userInput: string,
    assistantResponse: string,
    fullResponse: string,
    thinkingContent?: string,
    parsedContent?: ParsedResponse,
  ) {
    this.nodeId = nodeId;
    this.parentNodeId = parentNodeId;
    this.userInput = userInput;
    this.assistantResponse = assistantResponse;
    this.fullResponse = fullResponse;
    this.thinkingContent = thinkingContent;
    this.parsedContent = parsedContent;
  }
}

export class DialogueTree {
  id: string;
  character_id: string;
  current_nodeId: string;
  
  nodes: DialogueNode[];

  /**
   * 会话级的世界书定时效果状态（sticky / cooldown）。
   *
   * 放在对话树上而不是 localStorage 全局：它是**这段对话**的状态，换角色、换存档
   * 都该各算各的。装配器只读它、算完再写回 —— 同样的历史 + 同样的状态一定得到
   * 同样的 prompt（没有一个藏在别处的可变计数器）。
   *
   * 老存档没有这个字段，按空状态处理，不需要迁移。
   */
  timedWorldInfo?: WorldBookSessionState;

  constructor(
    id: string,
    character_id: string,
    nodes: DialogueNode[] = [],
    current_nodeId: string = "root",
    timedWorldInfo?: WorldBookSessionState,
  ) {
    this.id = id;
    this.character_id = character_id;
    this.nodes = nodes;
    this.current_nodeId = current_nodeId;
    if (timedWorldInfo) this.timedWorldInfo = timedWorldInfo;
  }
}
