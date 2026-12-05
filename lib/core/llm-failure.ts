/**
 * 最近一次 LLM 调用失败的原始信息。
 *
 * 为什么需要它：模型请求失败时，错误会在 nodeflow 里被包装、重抛、再包装，
 * 最后拿到手的只剩"没有响应"这种没法行动的话。用户看到"API 错误"却不知道是
 * 余额不足、Key 无效还是模型名写错——硅基流动那次就是这样，接口明确回了
 * `402 insufficient balance`，界面只有一句泛泛的失败。
 *
 * 这里只记"最近一次"：单次请求的临时诊断信息，不需要历史，更不该落盘。
 */

export interface LlmFailure {
  /** 归一化后的短消息，例如 `[402] Sorry, your account balance is insufficient` */
  message: string;
  /** HTTP 状态码（拿得到才填） */
  status?: number;
  /** 供应商返回的正文（截断） */
  detail?: string;
  at: number;
}

let lastFailure: LlmFailure | null = null;

/** 把 SDK 抛出来的各种错误形状归一成一句话。 */
export function normalizeLlmError(error: unknown): LlmFailure {
  const raw = error instanceof Error ? error.message : String(error ?? "未知错误");
  const statusMatch = raw.match(/\b(\d{3})\b/);
  const status = statusMatch ? Number(statusMatch[1]) : undefined;

  // SDK 常见形态：`402 status code (no body)` / `Error: 401 Unauthorized`
  const cleaned = raw
    .replace(/^Error:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);

  return {
    message: status ? `[${status}] ${cleaned}` : cleaned,
    status,
    detail: cleaned,
    at: Date.now(),
  };
}

export function recordLlmFailure(error: unknown): LlmFailure {
  const failure = normalizeLlmError(error);
  lastFailure = failure;
  return failure;
}

/** 取一次（取完不清空：同一次请求里可能被多处读取）。 */
export function getLastLlmFailure(maxAgeMs = 120_000): LlmFailure | null {
  if (!lastFailure) return null;
  if (Date.now() - lastFailure.at > maxAgeMs) return null;
  return lastFailure;
}

export function clearLlmFailure(): void {
  lastFailure = null;
}
