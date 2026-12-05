import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";
import { clearLlmFailure, getLastLlmFailure } from "@/lib/core/llm-failure";
import { ParsedResponse } from "@/lib/models/parsed-response";
import { DialogueWorkflow, DialogueWorkflowParams } from "@/lib/workflow/examples/DialogueWorkflow";
import { getCurrentSystemPresetType } from "@/function/preset/download";

/** 非流式路径用的空回调，存在的唯一意义是让工作流字段校验闭嘴。 */
const NOOP_ON_TOKEN = (_token: string): void => {};

export async function handleCharacterChatRequest(payload: {
  username?: string;
  characterId: string;
  message: string;
  modelName: string;
  baseUrl: string;
  apiKey: string;
  llmType?: string;
  streaming?: boolean;
  /**
   * 流式增量回调。给了它、并且 streaming 为 true，才走真正的 SSE 流；
   * 不给（或 streaming 为 false）就还是原来那条一次性返回的路，行为完全不变。
   */
  onToken?: (token: string) => void;
  /** 用户点「停止」时由 UI 传来的中止信号。 */
  signal?: AbortSignal;
  language?: "zh" | "en";
  number?: number;
  nodeId: string;
  fastModel: boolean;
  /**
   * 新回复挂到哪个节点下面（世界树的真分支功能用）。
   * 不传 = 旧行为：挂到当前 currentNodeId 上。
   */
  parentNodeId?: string;
}): Promise<Response> {
  try {
    const {
      username,
      characterId,
      message,
      modelName,
      baseUrl,
      apiKey,
      llmType = "openai",
      streaming = false,
      onToken,
      signal,
      language = "zh",
      number = 200,
      nodeId,
      fastModel = false,
      parentNodeId,
    } = payload;

    if (!characterId || !message) {
      return new Response(JSON.stringify({ error: "Missing required parameters" }), { status: 400 });
    }

    try {
      const workflow = new DialogueWorkflow();
      // 两个条件缺一不可：开关要开、回调要在。任何一个不满足都退回原来的非流式路径。
      const useStreaming = streaming === true && typeof onToken === "function";
      const workflowParams: DialogueWorkflowParams = {
        characterId,
        userInput: message,
        language,
        username,
        modelName,
        apiKey,
        baseUrl,
        llmType: llmType as "openai" | "ollama",
        temperature: 0.7,
        streaming: useStreaming,
        streamUsage: true, // 确保token usage追踪
        number,
        fastModel,
        systemPresetType: getCurrentSystemPresetType(),
        // 回调函数和 AbortSignal 都是"这次请求现造"的运行时值，靠 NodeContext 的
        // input cache 一路透到 LLMNode，不进任何持久化。
        // 非流式时也得给个空实现，否则 LLMNode 的 resolveInput 会为这两个字段各喷
        // 一条 "required input not found" 的 warn。
        onToken: useStreaming ? onToken : NOOP_ON_TOKEN,
        abortSignal: signal ?? null,
      };
      const workflowResult = await workflow.execute(workflowParams);

      if (!workflowResult || !workflowResult.outputData) {
        {
        // 工作流没给出回复时，把模型层记下的真实原因带出去（402 余额不足、401 Key 无效…）
          const failure = getLastLlmFailure();
          if (failure) throw new Error(failure.message);
          throw new Error("No response returned from workflow");
        }
      }

      const {
        thinkingContent,
        screenContent,
        fullResponse,
        nextPrompts,
        event,
      } = workflowResult.outputData;

      // 被「停止生成」打断：能走到这里说明流式那层已经把已收到的半截内容交出来了，
      // 这份内容要当成这条回复的最终内容落库，并打上「未完成」标记。
      const aborted = signal?.aborted === true;

      if (aborted && !String(fullResponse ?? "").trim()) {
        // 一个字都没收到就被掐断：没有内容可保留，也不该落一条空回复
        return new Response(JSON.stringify({
          type: "aborted",
          success: false,
          aborted: true,
          message: "Generation was stopped before any content arrived",
        }), {
          headers: {
            "Content-Type": "application/json",
          },
        });
      }

      await processPostResponseAsync({
        characterId,
        message,
        thinkingContent,
        fullResponse,
        screenContent,
        event,
        nextPrompts,
        nodeId,
        incomplete: aborted,
        parentNodeId,
      }).catch((e) => console.error("Post-processing error:", e));

      return new Response(JSON.stringify({
        type: "complete",
        success: true,
        aborted,
        incomplete: aborted,
        thinkingContent,
        content: screenContent,
        parsedContent: { nextPrompts },
        isRegexProcessed: true,
      }), {
        headers: {
          "Content-Type": "application/json",
        },
      });

    } catch (error: any) {
      console.error("Processing error:", error);
      // 中止造成的失败不是"请求出错"：单独回一个 aborted 标记，让 UI 安静地收尾
      // （把占位气泡撤掉、状态复位），不要去弹"检查网络或 API"。
      if (signal?.aborted === true) {
        return new Response(JSON.stringify({
          type: "aborted",
          success: false,
          aborted: true,
          message: "Generation was stopped before any content arrived",
        }), {
          headers: {
            "Content-Type": "application/json",
          },
        });
      }
      return new Response(JSON.stringify({
        type: "error",
        message: error.message || "Unknown error",
        success: false,
      }), { 
        status: 500,
        headers: {
          "Content-Type": "application/json",
        },
      });
    }

  } catch (error: any) {
    console.error("Fatal error:", error);
    return new Response(JSON.stringify({ error: `Failed to process request: ${error.message}`, success: false }), { 
      status: 500,
      headers: {
        "Content-Type": "application/json",
      },
    });
  }
}

async function processPostResponseAsync({
  characterId,
  message,
  thinkingContent,
  fullResponse,
  screenContent,
  event,
  nextPrompts,
  nodeId,
  incomplete = false,
  parentNodeId,
}: {
  characterId: string;
  message: string;
  thinkingContent: string;
  fullResponse: string;
  screenContent: string;
  event: string;
  nextPrompts: string[];
  nodeId: string;
  /** 被「停止生成」打断的回复：内容保留，但标记为不完整。 */
  incomplete?: boolean;
  /** 指定父节点（世界树真分支）；不传就用对话树当前的 currentNodeId。 */
  parentNodeId?: string;
}) {
  try {
    const parsed: ParsedResponse = {
      regexResult: screenContent,
      nextPrompts,
      ...(incomplete ? { incomplete: true } : {}),
    };
    const dialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
    const resolvedParentNodeId =
      parentNodeId || (dialogueTree ? dialogueTree.current_nodeId : "root");
    await LocalCharacterDialogueOperations.addNodeToDialogueTree(
      characterId,
      resolvedParentNodeId,
      message,
      screenContent,
      fullResponse,
      thinkingContent,
      parsed,
      nodeId,
    );

    if (event) {
      const updatedDialogueTree = await LocalCharacterDialogueOperations.getDialogueTreeById(characterId);
      if (updatedDialogueTree) {
        await LocalCharacterDialogueOperations.updateNodeInDialogueTree(
          characterId,
          nodeId,
          {
            parsedContent: {
              ...parsed,
              compressedContent: event,
            },
          },
        );
      }
    }
  } catch (e) {
    console.error("Error in processPostResponseAsync:", e);
  }
}
