import { NodeTool } from "@/lib/nodeflow/NodeTool";
import { recordLlmFailure } from "@/lib/core/llm-failure";
import { ChatOpenAI } from "@langchain/openai";
import { ChatOllama } from "@langchain/ollama";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { RunnablePassthrough } from "@langchain/core/runnables";
import { createStreamAssembler, deltaToText } from "@/lib/streaming/stream-assembler";

// 为window对象添加lastTokenUsage属性的类型声明
declare global {
  interface Window {
    lastTokenUsage?: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    };
  }
}

export interface LLMConfig {
  modelName: string;
  apiKey: string;
  baseUrl?: string;
  llmType: "openai" | "ollama";
  temperature?: number;
  maxTokens?:number;
  maxRetries?: number,
  timeout?: number,
  topP?: number,
  frequencyPenalty?: number,
  presencePenalty?: number,
  topK?: number,
  repeatPenalty?: number,
  streaming?: boolean;
  streamUsage?: boolean;
  language?: "zh" | "en";
  /**
   * 流式增量的回调。给了它并且 `streaming === true`，才走真正的 SSE 流；
   * 两个条件缺一个都退回原来的一次性 invoke，行为与改动前一致。
   */
  onToken?: (token: string) => void;
  /** 用户点「停止」时给过来的信号，透传到底层 fetch，真的把请求掐掉。 */
  abortSignal?: AbortSignal | null;
}
export class LLMNodeTools extends NodeTool {
  protected static readonly toolType: string = "llm";
  protected static readonly version: string = "1.0.0";

  static getToolType(): string {
    return this.toolType;
  }

  static async executeMethod(methodName: string, ...params: any[]): Promise<any> {
    const method = (this as any)[methodName];
    
    if (typeof method !== "function") {
      console.error(`Method lookup failed: ${methodName} not found in LLMNodeTools`);
      console.log("Available methods:", Object.getOwnPropertyNames(this).filter(name => 
        typeof (this as any)[name] === "function" && !name.startsWith("_"),
      ));
      throw new Error(`Method ${methodName} not found in ${this.getToolType()}Tool`);
    }

    try {
      this.logExecution(methodName, params);
      return await (method as Function).apply(this, params);
    } catch (error) {
      console.error(`Method execution failed: ${methodName}`, error);
      throw error;
    }
  }

  static async invokeLLM(
    systemMessage: string,
    userMessage: string,
    config: LLMConfig,
  ): Promise<string> {
    try {
      console.log("invokeLLM");

      // 真流式分支：只有「显式要求流式」且「上层给了 onToken」才走。
      // 走不通（模型不支持 SSE、代理把流缓冲成一次性返回等）就原样落到下面的一次性 invoke，
      // 也就是说：开关关着时，这里一行都不会多执行。
      const wantsStream = config.streaming === true && typeof config.onToken === "function";
      let effectiveConfig = config;
      if (wantsStream) {
        const streamed = await this.streamLLM(systemMessage, userMessage, config);
        if (streamed !== null) {
          return streamed;
        }
        // 降级：真的换成非流式客户端，而不是拿一个 streaming:true 的实例去 invoke
        effectiveConfig = { ...config, streaming: false, onToken: undefined };
      }

      // 为了获取真实的token usage，我们需要直接调用LLM而不是使用chain
      if (config.llmType === "openai") {
        const openaiLlm = this.createLLM(effectiveConfig) as ChatOpenAI;
        
        // 直接调用LLM获取完整的AIMessage响应
        // （把 signal 一起传下去：即使没开流式，「停止」也要能真的掐断请求）
        const aiMessage = await openaiLlm.invoke(
          [
            { role: "system", content: systemMessage },
            { role: "user", content: userMessage },
          ],
          effectiveConfig.abortSignal ? { signal: effectiveConfig.abortSignal } : undefined,
        );
        
        // 提取token usage信息
        let tokenUsage = null;
        if (aiMessage.usage_metadata) {
          tokenUsage = {
            prompt_tokens: aiMessage.usage_metadata.input_tokens,
            completion_tokens: aiMessage.usage_metadata.output_tokens,
            total_tokens: aiMessage.usage_metadata.total_tokens,
          };
        } else if (aiMessage.response_metadata?.tokenUsage) {
          // 兼容旧版本格式
          tokenUsage = aiMessage.response_metadata.tokenUsage;
        } else if (aiMessage.response_metadata?.usage) {
          // 兼容另一种格式
          tokenUsage = aiMessage.response_metadata.usage;
        }
        
        // 如果没有从响应中获取到token usage，尝试从流式响应中获取
        if (!tokenUsage && config.streaming && config.streamUsage) {
          console.log("📊 Token usage not found in response, this may be due to streaming mode");
        }
        
        // 将token usage信息存储到全局变量供插件使用
        if (tokenUsage) {
          if (typeof window !== "undefined") {
            window.lastTokenUsage = tokenUsage;
            console.log("📊 Token usage stored for plugins:", tokenUsage);
            
            // 触发自定义事件通知插件
            const event = new CustomEvent("llm-token-usage", {
              detail: { tokenUsage },
            });
            window.dispatchEvent(event);
          }
        }
        
        return aiMessage.content as string;
      } else {
        // 对于其他LLM类型，使用原来的chain方式
        const llm = this.createLLM(effectiveConfig);
        const dialogueChain = this.createDialogueChain(llm);
        const response = await dialogueChain.invoke(
          {
            system_message: systemMessage,
            user_message: userMessage,
          },
          effectiveConfig.abortSignal ? { signal: effectiveConfig.abortSignal } : undefined,
        );
        
        if (!response || typeof response !== "string") {
          throw new Error("Invalid response from LLM");
        }

        return response;
      }
    } catch (error) {
      recordLlmFailure(error);
      this.handleError(error as Error, "invokeLLM");
    }
  }

  /**
   * 真正的流式调用：边收边把增量丢给 onToken。
   *
   * 返回值语义：
   *   - 字符串：流式成功了。**被中止时也返回字符串**（已收到的半截内容），
   *     这样工作流还能照常往下走（正则/插件/落库），用户拿到的就是那半截；
   *   - null  ：流式这条路走不通，调用方应当降级为一次性 invoke。
   */
  private static async streamLLM(
    systemMessage: string,
    userMessage: string,
    config: LLMConfig,
  ): Promise<string | null> {
    const onToken = config.onToken;
    if (typeof onToken !== "function") {
      return null;
    }

    const assembler = createStreamAssembler();
    const signal = config.abortSignal || undefined;
    let lastUsage: any = null;

    try {
      const llm = this.createLLM(config) as ChatOpenAI | ChatOllama;
      const stream = await (llm as any).stream(
        [
          { role: "system", content: systemMessage },
          { role: "user", content: userMessage },
        ],
        signal ? { signal } : undefined,
      );

      for await (const chunk of stream) {
        // usage 一般只在最后一个块上（streamUsage 打开时）
        if ((chunk as any)?.usage_metadata) {
          lastUsage = (chunk as any).usage_metadata;
        }
        const delta = deltaToText((chunk as any)?.content);
        if (!delta) {
          continue;
        }
        assembler.push({ content: delta });
        onToken(delta);
      }

      if (lastUsage) {
        this.publishTokenUsage({
          prompt_tokens: lastUsage.input_tokens,
          completion_tokens: lastUsage.output_tokens,
          total_tokens: lastUsage.total_tokens,
        });
      }

      const result = assembler.finalize();
      if (result.content.length === 0) {
        // 一个字符都没有：当成"这条链路不支持流式"，交给调用方降级
        console.warn("[streaming] 流式返回了 0 个字符，降级为非流式");
        return null;
      }
      return result.content;
    } catch (error) {
      if (isAbortError(error, signal)) {
        assembler.abort();
        const partial = assembler.finalize();
        console.warn(
          `[streaming] 已停止生成；保留已收到的 ${partial.content.length} 个字符作为本条回复的内容`,
        );
        return partial.content;
      }
      // 模型不支持 SSE / 代理把流缓冲掉 / 中间断开：降级，别让整个请求失败
      console.warn("[streaming] 流式请求失败，本次自动降级为非流式：", error);
      return null;
    }
  }

  private static publishTokenUsage(tokenUsage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  }): void {
    if (typeof window === "undefined") {
      return;
    }
    window.lastTokenUsage = tokenUsage;
    console.log("📊 Token usage stored for plugins:", tokenUsage);
    window.dispatchEvent(new CustomEvent("llm-token-usage", { detail: { tokenUsage } }));
  }

  private static createLLM(config: LLMConfig): ChatOpenAI | ChatOllama {
    const safeModel = config.modelName?.trim() || "";
    const defaultSettings = {
      temperature: 0.7,
      maxTokens: undefined,
      // Was 1000000000 (~11.6 days) and never passed to the client, so a
      // hung upstream left the UI stuck in "sending" forever.
      timeout: 120000,
      maxRetries: 0,
      topP: 0.7,
      frequencyPenalty: 0,
      presencePenalty: 0,
      topK: 40,
      repeatPenalty: 1.1,
      streaming: false,
      streamUsage: true, // 默认启用token usage追踪
    };

    if (config.llmType === "openai") {
      return new ChatOpenAI({
        modelName: safeModel,
        openAIApiKey: config.apiKey,
        configuration: {
          baseURL: config.baseUrl?.trim() || undefined,
        },
        temperature: config.temperature ?? defaultSettings.temperature,
        maxTokens: config.maxTokens ?? defaultSettings.maxTokens,
        timeout: config.timeout ?? defaultSettings.timeout,
        maxRetries: config.maxRetries ?? defaultSettings.maxRetries,
        topP: config.topP ?? defaultSettings.topP,
        frequencyPenalty: config.frequencyPenalty ?? defaultSettings.frequencyPenalty,
        presencePenalty: config.presencePenalty ?? defaultSettings.presencePenalty,
        streaming: config.streaming ?? defaultSettings.streaming,
        streamUsage: config.streamUsage ?? defaultSettings.streamUsage,
      });
    } else if (config.llmType === "ollama") {
      return new ChatOllama({
        model: safeModel,
        baseUrl: config.baseUrl?.trim() || "http://localhost:11434",
        temperature: config.temperature ?? defaultSettings.temperature,
        topK: config.topK ?? defaultSettings.topK,
        topP: config.topP ?? defaultSettings.topP,
        frequencyPenalty: config.frequencyPenalty ?? defaultSettings.frequencyPenalty,
        presencePenalty: config.presencePenalty ?? defaultSettings.presencePenalty,
        repeatPenalty: config.repeatPenalty ?? defaultSettings.repeatPenalty,
        streaming: config.streaming ?? defaultSettings.streaming,
      });
    } else {
      throw new Error(`Unsupported LLM type: ${config.llmType}`);
    }
  }

  private static createDialogueChain(llm: ChatOpenAI | ChatOllama): any {
    const dialoguePrompt = ChatPromptTemplate.fromMessages([
      ["system", "{system_message}"],
      ["human", "{user_message}"],
    ]);

    return RunnablePassthrough.assign({
      system_message: (input: any) => input.system_message,
      user_message: (input: any) => input.user_message,
    })
      .pipe(dialoguePrompt)
      .pipe(llm)
      .pipe(new StringOutputParser());
  }
}

/**
 * 判断一个错误是不是「用户点了停止」造成的。
 *
 * OpenAI SDK 中途取消抛的是 `APIUserAbortError`（name 不是 `AbortError`，message 是
 * "Request was aborted."），不同版本还可能是 `AI_APICallError` 带 `ABORT_ERR`。
 * 所以这里三条都看，最后再兜一下 signal 本身的状态——中止期间出的任何错误都按中止处理，
 * 至少能把已经收到的内容留住。
 */
export function isAbortError(error: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) {
    return true;
  }
  const name = (error as any)?.name;
  const code = (error as any)?.code;
  const message = String((error as any)?.message ?? "");
  return (
    name === "AbortError" ||
    name === "APIUserAbortError" ||
    code === "ABORT_ERR" ||
    /\baborted\b/i.test(message)
  );
}

