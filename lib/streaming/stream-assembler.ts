/**
 * 流式增量聚合（纯逻辑，不碰网络 / React / localStorage）。
 *
 * 真正容易出错的地方不是"怎么发流式请求"，而是这些边角：
 *   - 首块往往只有 role 没有 content，`content` 是空串或 `undefined`；
 *   - `content` 可能是字符串，也可能是多模态的 part 数组；
 *   - 用户在第 N 块之后点了停止：前面 N 块必须原样留下，不能丢；
 *   - 流式不可用时要能降级回非流式，而且"降级"这件事要能被上层看见。
 *
 * 所以把聚合状态机抽成纯函数放在这里：Node 里直接跑测试，不需要浏览器和真模型。
 */

/** 一个增量块。字段都可缺——首块、末块、usage-only 块都可能没有正文。 */
export interface StreamDelta {
  content?: string;
  thinking?: string;
}

/** 任意时刻的可见状态快照（不改动内部状态）。 */
export interface StreamSnapshot {
  /** 已收到的正文（中途停止时就是不完整的） */
  content: string;
  /** 已收到的思考内容 */
  thinking: string;
  /** 真正贡献过内容的块数（空块不计） */
  chunkCount: number;
  /** 是否被中止过 */
  aborted: boolean;
}

/** 收尾时的结论。 */
export interface StreamResult extends StreamSnapshot {
  /**
   * 这条回复是否「未完成」：被中止、并且确实已经收到了内容。
   * 一个字符都没收到就中止，那是"没有回复"而不是"半截回复"，这里给 false。
   */
  incomplete: boolean;
  /** 是否发生过降级（流式失败 → 上层改走非流式） */
  degraded: boolean;
}

export interface StreamAssembler {
  /** 压入一个增量块，返回本次新增的正文（可能是空串）。 */
  push(delta: StreamDelta | string | null | undefined): string;
  /** 标记被中止。已聚合的内容不会因此清空。 */
  abort(): void;
  /** 标记发生降级。同样不影响已聚合的内容。 */
  degrade(): void;
  snapshot(): StreamSnapshot;
  finalize(): StreamResult;
}

/**
 * 把 LangChain 的 message chunk `content` 归一化成文本。
 *
 * `BaseMessageChunk.content` 在 JS 版里是 `string | (MessageContentComplex)[]`，
 * 多模态时是 part 数组；这里只取 text 部分，其余（图片等）忽略——聊天气泡
 * 本来就只渲染文本。
 */
export function deltaToText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    let text = "";
    for (const part of content) {
      if (typeof part === "string") {
        text += part;
      } else if (part && typeof part === "object" && (part as any).type === "text") {
        const value = (part as any).text;
        if (typeof value === "string") {
          text += value;
        }
      }
    }
    return text;
  }
  return "";
}

export function createStreamAssembler(
  initial?: Partial<Pick<StreamSnapshot, "content" | "thinking">>,
): StreamAssembler {
  let content = initial?.content ?? "";
  let thinking = initial?.thinking ?? "";
  let chunkCount = 0;
  let aborted = false;
  let degraded = false;

  const snapshot = (): StreamSnapshot => ({ content, thinking, chunkCount, aborted });

  return {
    push(delta) {
      if (delta === null || delta === undefined) {
        return "";
      }
      const incoming: StreamDelta =
        typeof delta === "string" ? { content: delta } : delta;

      const contentPart = deltaToText(incoming.content);
      const thinkingPart = deltaToText(incoming.thinking);

      if (contentPart === "" && thinkingPart === "") {
        return "";
      }

      content += contentPart;
      thinking += thinkingPart;
      chunkCount += 1;
      return contentPart;
    },
    abort() {
      aborted = true;
    },
    degrade() {
      degraded = true;
    },
    snapshot,
    finalize() {
      return {
        ...snapshot(),
        incomplete: aborted && content.length > 0,
        degraded,
      };
    },
  };
}

/**
 * 一次性把一串增量聚合成结果——测试和"事后重放"用这个就行。
 *
 * @param chunks 增量块（字符串或 `StreamDelta`）
 * @param options aborted=中途被中止；degraded=中途降级过
 */
export function assembleStreamChunks(
  chunks: Iterable<StreamDelta | string | null | undefined>,
  options: { aborted?: boolean; degraded?: boolean } = {},
): StreamResult {
  const assembler = createStreamAssembler();
  for (const chunk of chunks) {
    assembler.push(chunk);
  }
  if (options.aborted) {
    assembler.abort();
  }
  if (options.degraded) {
    assembler.degrade();
  }
  return assembler.finalize();
}

/**
 * 流式预览被最终结果替换时的取数规则。
 *
 * 三种情况：
 *   1. 拿到完整结果 → 用结果（流式预览可能只到一半，也可能降级后被完整内容顶替）；
 *   2. 中止且有预览 → 用预览（半截内容要落库，不能丢）；
 *   3. 中止且没有预览 → 空串（上层据此把占位气泡撤掉）。
 */
export function resolveFinalContent(params: {
  resultContent?: string | null;
  previewContent?: string | null;
  aborted?: boolean;
}): string {
  const result = params.resultContent ?? "";
  const preview = params.previewContent ?? "";
  if (result.trim() !== "") {
    return result;
  }
  if (params.aborted && preview.trim() !== "") {
    return preview;
  }
  return "";
}
