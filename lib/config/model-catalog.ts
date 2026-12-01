/**
 * 内置模型清单。
 *
 * 为什么需要它：浏览器的「获取模型列表」按钮要请求各家的 `/models` 接口，
 * 而不少服务商（尤其 OpenCode Go）**不给 CORS 头**，按钮必然失败，界面上就是"没有模型列表"。
 * 所以这里内置一份已知模型，作为**输入联想**（datalist）：
 * 不联网、不受 CORS 影响，用户点一下就能填上正确的模型 id。
 *
 * 清单来源：2026-12-01 实地拉取 `https://opencode.ai/zen/go/v1/models`（35 个）；
 * 其余为各厂商公开的常用模型 id。**这只是建议值**，用户仍可手填任意 id。
 */

export interface CatalogModel {
  id: string;
  label: string;
}

export interface ProviderCatalog {
  /** 稳定标识，仅内部用 */
  key: string;
  /** 展示名 */
  label: string;
  /** 该服务商的 base URL，一键填入用 */
  baseUrl: string;
  /** 判断当前填的地址属于哪个服务商 */
  match: (baseUrl: string) => boolean;
  models: CatalogModel[];
  /** 是否需要服务端代理才能用（浏览器直连会被 CORS/UA 限制挡住） */
  requiresProxy?: boolean;
}

const opencodeModels: CatalogModel[] = [
  ["deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
  ["deepseek-v4-pro", "DeepSeek V4 Pro"],
  ["glm-5.3", "GLM-5.3"],
  ["glm-5.3-flash", "GLM-5.3 Flash"],
  ["grok-4.7", "Grok 4.7"],
  ["gpt-6-luna", "GPT-6 Luna"],
  ["gpt-5.6-luna", "GPT-5.6 Luna"],
  ["gpt-6-luna-decision", "GPT-6 Luna Decision"],
  ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ["gemini-4-argon", "Gemini 4 Argon"],
  ["gemini-decision-1", "Gemini Decision 1"],
  ["kimi-k3", "Kimi K3"],
  ["kimi-k3.1-pro", "Kimi K3.1 Pro"],
  ["minimax-m3", "MiniMax M3"],
  ["minimax-m3.1-flash", "MiniMax M3.1 Flash"],
  ["qwen4-max", "Qwen4 Max"],
  ["qwen3.8-max", "Qwen3.8 Max"],
  ["qwen3.8-flash", "Qwen3.8 Flash"],
  ["qwen3.7-plus", "Qwen3.7 Plus"],
  ["mimo-v2.6-pro", "MiMo-V2.6 Pro"],
  ["mimo-v2.6-flash", "MiMo-V2.6 Flash"],
  ["step-5", "Step 5"],
  ["longcat-2.5", "LongCat-2.5"],
  ["hy4", "Hy4"],
  ["hy4-flash", "Hy4 Flash"],
  ["hy4-preview", "Hy4 preview"],
  ["hy3", "Hy3"],
  ["muse-spark-1.3-contributor", "Muse Spark 1.3"],
  ["muse-spark-1.2-contributor", "Muse Spark 1.2"],
  ["beam-free", "Beam Free"],
  ["jev-1.14", "Jev 1.14"],
  ["iceman-contributor-free", "Iceman Contributor"],
].map(([id, label]) => ({ id, label }));

export const MODEL_CATALOG: ProviderCatalog[] = [
  {
    key: "opencode-go",
    label: "OpenCode Go",
    baseUrl: "https://opencode.ai/zen/go/v1",
    match: (url) => (url || "").toLowerCase().includes("opencode.ai"),
    models: opencodeModels,
    // 浏览器直连不可用：它要求自定义 User-Agent 且没有 CORS
    requiresProxy: true,
  },
  {
    key: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    match: (url) => (url || "").toLowerCase().includes("deepseek"),
    models: [
      { id: "deepseek-chat", label: "DeepSeek Chat" },
      { id: "deepseek-reasoner", label: "DeepSeek Reasoner" },
    ],
  },
  {
    key: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    match: (url) => (url || "").toLowerCase().includes("api.openai.com"),
    models: [
      { id: "gpt-4o", label: "GPT-4o" },
      { id: "gpt-4o-mini", label: "GPT-4o mini" },
      { id: "gpt-4.1", label: "GPT-4.1" },
    ],
  },
  {
    key: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    match: (url) => (url || "").toLowerCase().includes("siliconflow"),
    models: [
      { id: "deepseek-ai/DeepSeek-V3", label: "DeepSeek V3" },
      { id: "Qwen/Qwen2.5-72B-Instruct", label: "Qwen2.5 72B" },
      { id: "Qwen/Qwen3-32B", label: "Qwen3 32B" },
    ],
  },
];

/** 根据用户填的 base URL 找对应的清单；找不到就返回所有模型（去重）。 */
export function catalogFor(baseUrl: string | undefined): CatalogModel[] {
  const matched = MODEL_CATALOG.find((provider) => provider.match(baseUrl || ""));
  if (matched) return matched.models;
  const seen = new Set<string>();
  const all: CatalogModel[] = [];
  for (const provider of MODEL_CATALOG) {
    for (const model of provider.models) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      all.push(model);
    }
  }
  return all;
}

/** 该地址是否属于"浏览器直连不了、必须走代理"的服务商。 */
export function providerRequiresProxy(baseUrl: string | undefined): boolean {
  const matched = MODEL_CATALOG.find((provider) => provider.match(baseUrl || ""));
  return Boolean(matched?.requiresProxy);
}

/** 一键填入用的服务商列表（OpenCode Go 排第一，因为它是产品推荐）。 */
export const PROVIDER_PRESETS = MODEL_CATALOG.map(({ key, label, baseUrl, requiresProxy }) => ({
  key,
  label,
  baseUrl,
  requiresProxy: Boolean(requiresProxy),
  defaultModel: MODEL_CATALOG.find((p) => p.key === key)?.models[0]?.id ?? "",
}));
