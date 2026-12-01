/**
 * 默认服务商配置。
 *
 * 为什么默认指向 OpenCode Go：它是 OpenCode 团队的**订阅制网关**，提供
 * OpenAI 兼容的 `/chat/completions`，用户只要订阅一次、拿一个 API Key，
 * 就能在本应用里直接用上团队调好的模型，不必自己去找中转。
 *
 * 端点（多个独立实现确认过）：
 *   https://opencode.ai/zen/go/v1
 *
 * 注意：它只是**默认值**，不是绑定。用户在设置里改成自己的中转/Ollama 都行，
 * 代码里不要假设这个地址永远可用。
 */

/** OpenCode Go 网关（OpenAI 兼容）。 */
export const OPENCODE_GO_BASE_URL = "https://opencode.ai/zen/go/v1";

/** Ollama 本地服务的默认地址。 */
export const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434";

/** 当用户没有填任何地址时，OpenAI 兼容渠道使用这个。 */
export const DEFAULT_OPENAI_BASE_URL = OPENCODE_GO_BASE_URL;

/** 给 UI 用的默认值，按渠道区分。 */
export function defaultBaseUrlFor(type: "openai" | "ollama"): string {
  return type === "ollama" ? DEFAULT_OLLAMA_BASE_URL : DEFAULT_OPENAI_BASE_URL;
}
