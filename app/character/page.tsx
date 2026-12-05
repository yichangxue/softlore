/**
 * Character Page Component
 *
 * This is the main character interaction page that provides:
 * - Real-time chat interface with character
 * - World book editing capabilities
 * - Regex script management
 * - Preset management
 * - Message history and regeneration
 * - Branch switching in conversations
 * - User tour functionality
 *
 * The page handles all character interactions and provides a rich
 * set of features for managing character dialogues and settings.
 *
 * Dependencies:
 * - CharacterSidebar: For character navigation
 * - CharacterChatPanel: For chat interface
 * - WorldBookEditor: For world book management
 * - RegexScriptEditor: For regex script editing
 * - PresetEditor: For preset management
 * - UserTour: For user onboarding
 */

"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useSearchParams, useParams } from "next/navigation";
import { useLanguage } from "@/app/i18n";
import CharacterSidebar from "@/components/CharacterSidebar";
import { v4 as uuidv4 } from "uuid";
import { initCharacterDialogue } from "@/function/dialogue/init";
import { getCharacterDialogue } from "@/function/dialogue/info";
import { handleCharacterChatRequest } from "@/function/dialogue/chat";
import { switchDialogueBranch } from "@/function/dialogue/truncate";
import { planRegenerate } from "@/function/dialogue/branch";
import { editDialaogueNodeContent } from "@/function/dialogue/edit";
import { buildDialogueBackup, restartDialogueSession } from "@/function/dialogue/restart";
import { downloadFile } from "@/function/data/export-import";
import CharacterChatPanel from "@/components/CharacterChatPanel";
import WorldBookEditor from "@/components/WorldBookEditor";
import RegexScriptEditor from "@/components/RegexScriptEditor";
import PresetEditor from "@/components/PresetEditor";
import CharacterChatHeader from "@/components/CharacterChatHeader";
import DialogueTreeModal from "@/components/DialogueTreeModal";
import UserTour from "@/components/UserTour";
import { useTour } from "@/hooks/useTour";
import { Toast } from "@/components/Toast";
import LoginModal from "@/components/LoginModal";
import { useAuth } from "@/hooks/useAuth";
import { getDisplayUsername } from "@/utils/username-helper";
import { resolveFinalContent } from "@/lib/streaming/stream-assembler";

/** 真流式开关（默认关闭）：模型设置面板里那个开关写的就是这个键。 */
const STREAMING_STORAGE_KEY = "softlore_streaming";
/**
 * 流式增量刷进 React 的最小间隔。
 * 每来一个 token 就 setState，会把 markdown 转换 + iframe srcDoc 更新打到每秒几十次，
 * 60ms 大约是 16fps，肉眼已经连续，又不至于卡住主线程。
 */
const STREAM_FLUSH_INTERVAL_MS = 60;

/**
 * Interface definitions for the component's data structures
 */
interface Character {
  id: string;
  name: string;
  personality?: string;
  avatar_path?: string;
}

interface Message {
  id: string;
  role: string;
  thinkingContent?: string;
  content: string;
  /** 被「停止生成」打断的半截回复（会持久化在 parsedContent.incomplete 里） */
  incomplete?: boolean;
  /** 这条回复是边走边渲染出来的，别再拿"打字动画"重放一遍 */
  liveStreamed?: boolean;
  /**
   * 这条回复在同一 parent 下的兄弟组里排第几（只有兄弟数 > 1 时才带）。
   * 界面据此显示 `‹ 2/3 ›`；切换只移动对话树的当前节点，不重新生成。
   */
  branch?: {
    index: number;
    total: number;
    siblings: string[];
  };
}

/**
 * 把「正在生成的助手消息」写进列表：还没有就插一条，有了就原地改。
 *
 * 流式期间每 60ms 调一次，必须是 upsert 而不是追加——否则每条增量都会变成一个气泡。
 */
function upsertAssistantMessage(
  prev: Message[],
  nodeId: string,
  content: string,
  extra?: { thinkingContent?: string; incomplete?: boolean; liveStreamed?: boolean },
): Message[] {
  const index = prev.findIndex((msg) => msg.id === nodeId);
  if (index === -1) {
    return [
      ...prev,
      {
        id: nodeId,
        role: "assistant",
        thinkingContent: extra?.thinkingContent ?? "",
        content,
        incomplete: extra?.incomplete,
        liveStreamed: extra?.liveStreamed,
      },
    ];
  }
  const next = prev.slice();
  next[index] = {
    ...next[index],
    content,
    thinkingContent: extra?.thinkingContent ?? next[index].thinkingContent,
    incomplete: extra?.incomplete ?? next[index].incomplete,
    liveStreamed: extra?.liveStreamed ?? next[index].liveStreamed,
  };
  return next;
}

/**
 * Main character interaction page component
 *
 * Manages all character interactions and provides a comprehensive interface for:
 * - Chat functionality with message history
 * - World book editing
 * - Regex script management
 * - Preset configuration
 * - Message regeneration and branch switching
 * - User tour and onboarding
 *
 * @returns {JSX.Element} The complete character interaction interface
 */
export default function CharacterPage() {
  const searchParams = useSearchParams();
  const characterId = searchParams.get("id");
  const { t, fontClass, serifFontClass } = useLanguage();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const {
    isTourVisible,
    currentTourSteps,
    startCharacterTour,
    completeTour,
    skipTour,
  } = useTour();

  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isInitializing, setIsInitializing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  /** 「重开这一局」确认弹窗 */
  const [isRestartModalOpen, setIsRestartModalOpen] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  /**
   * 页头的「剧情分支」按钮打开的弹层。
   *
   * 世界树原来只挂在 CharacterSidebar 里（入口在左侧角色列表的菜单），聊到一半想回去
   * 看上一版得先离开聊天页。这个状态只负责「从这个页面打开它」，数据仍由弹层自己取。
   */
  const [showTreeModal, setShowTreeModal] = useState(false);
  const [error, setError] = useState("");
  const [userInput, setUserInput] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [suggestedInputs, setSuggestedInputs] = useState<string[]>([]);
  const initializationRef = useRef(false);
  /** 本次生成的 AbortController；点「停止」时就是靠它把请求掐掉的 */
  const abortRef = useRef<AbortController | null>(null);
  const [activeView, setActiveView] = useState<
    "chat" | "worldbook" | "regex" | "preset"
  >("chat");
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [activeModes, setActiveModes] = useState<Record<string, any>>({
    "story-progress": false,
    perspective: {
      active: false,
      mode: "novel",
    },
    "scene-setting": false,
  });

  // Add loading phase tracking for better user feedback
  const [loadingPhase, setLoadingPhase] = useState<string>("");

  // Add error toast state
  const [errorToast, setErrorToast] = useState({
    isVisible: false,
    message: "",
  });
  const [isMobile, setIsMobile] = useState(false);

  /**
   * 把模型请求的失败翻译成"知道下一步做什么"的话。
   *
   * 之前这里只说"请求失败/检查网络"，用户看到的永远是"API 错误"：
   * 硅基流动那次接口明确回了 402 insufficient balance，界面却一个字没提。
   * 现在按状态码给中文解释，并保留原始信息供排查。
   */
  const humanizeApiMessage = useCallback((raw: string): string => {
    const zh = (localStorage.getItem("language") || "zh") !== "en";
    const text = (raw || "").replace(/\s+/g, " ").trim();
    if (!text) return t("characterChat.checkNetworkOrAPI");

    const status = Number((text.match(/\b(4\d{2}|5\d{2})\b/) || [])[1] || 0);
    const hint = (() => {
      if (status === 402 || /insufficient|balance|余额/i.test(text)) {
        return zh ? "账户余额不足，先去供应商后台充值" : "Account balance is insufficient; top up first";
      }
      if (status === 401 || status === 403 || /api.?key|unauthorized|forbidden|invalid.*key/i.test(text)) {
        return zh ? "API Key 无效、过期，或没有这个模型的权限" : "API key invalid, expired, or not allowed for this model";
      }
      if (status === 404 || /model.*not.*(found|exist)|no such model/i.test(text)) {
        return zh ? "模型名不存在，请用「获取模型列表」重新选一个" : "Model not found; pick one from the model list";
      }
      if (status === 429 || /rate.?limit|too many requests/i.test(text)) {
        return zh ? "被限流了，稍等一会儿再试" : "Rate limited; retry shortly";
      }
      if (status === 400 || /bad request|invalid|unsupported/i.test(text)) {
        return zh ? "请求参数被供应商拒绝（可能是该模型不支持这些参数）" : "Request rejected by the provider";
      }
      if (/cors|failed to fetch|networkerror|network error/i.test(text)) {
        return zh
          ? "浏览器连不上这个 API 地址（网络或跨域），可试试勾选「通过自建服务器转发」"
          : "Could not reach the API from the browser (network or CORS)";
      }
      if (status >= 500) {
        return zh ? "供应商服务端出错，稍后重试" : "Provider server error; retry later";
      }
      return "";
    })();

    if (!hint) return text;
    return `${hint}（原始信息：${text.slice(0, 140)}）`;
  }, [t]);

  /** 从一次失败的 Response 里把正文提炼出来，再翻译。 */
  const describeRequestFailure = useCallback(
    async (response: Response): Promise<string> => {
      let detail = "";
      try {
        const text = await response.clone().text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
            const candidate = parsed.error ?? parsed.message;
            detail = typeof candidate === "string" ? candidate : candidate ? JSON.stringify(candidate) : text;
          } catch {
            detail = text;
          }
        }
      } catch {
        // 读不出正文就只按状态码说话
      }
      if (detail) return humanizeApiMessage(detail);
      return `${t("characterChat.checkNetworkOrAPI")}（HTTP ${response.status}）`;
    },
    [humanizeApiMessage, t],
  );

  const showErrorToast = useCallback((message: string) => {
    setErrorToast({
      isVisible: true,
      message,
    });
  }, []);

  const [successToast, setSuccessToast] = useState({
    isVisible: false,
    message: "",
  });

  const hideErrorToast = useCallback(() => {
    setErrorToast({
      isVisible: false,
      message: "",
    });
  }, []);

  // Mobile detection
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  const switchToView = (
    targetView: "chat" | "worldbook" | "regex" | "preset",
  ) => {
    setActiveView(targetView);
  };

  const toggleView = () => {
    setActiveView((prev) => (prev === "chat" ? "worldbook" : "chat"));
  };

  const toggleRegexEditor = () => {
    setActiveView((prev) => (prev === "regex" ? "chat" : "regex"));
  };

  /**
   * 保存一条助手消息的正文（消息级操作条 → 编辑）。
   *
   * 与世界树里那个节点编辑器走的是同一条数据路径（function/dialogue/edit）：
   * 正文先本地落库，摘要是一次可选的二次任务。所以这里不因为摘要失败就报错，
   * 只把 summaryUpdated 交给界面去提示。
   */
  const handleEditMessageNode = async (nodeId: string, content: string) => {
    if (!characterId) return { ok: false, summaryUpdated: false };

    try {
      const llmType = localStorage.getItem("llmType") || "openai";
      const modelName =
        localStorage.getItem(llmType === "openai" ? "openaiModel" : "ollamaModel") || "";
      const baseUrl =
        localStorage.getItem(llmType === "openai" ? "openaiBaseUrl" : "ollamaBaseUrl") || "";
      const apiKey = llmType === "openai" ? localStorage.getItem("openaiApiKey") || "" : "";
      const language = localStorage.getItem("language") || "zh";

      const result = await editDialaogueNodeContent({
        characterId,
        nodeId,
        assistantResponse: content,
        model_name: modelName,
        api_key: apiKey,
        base_url: baseUrl,
        llm_type: llmType,
        language,
      });

      // 当前路径上的一条消息被改了：重载消息列表，正文立刻可见
      await fetchLatestDialogue();
      return { ok: true, summaryUpdated: result.summaryUpdated };
    } catch (error) {
      console.error("Error editing message node:", error);
      return { ok: false, summaryUpdated: false };
    }
  };

  /**
   * 「在此开分支」：把对话树的当前节点挪到这条回复的父节点，并把它当时的用户输入
   * 回填到输入框。用户改一版再发送 → 新回复与旧回复成为兄弟，旧内容一个字都不动。
   *
   * 复用重新生成那套计划（planRegenerate 只读，不写任何东西），只是不自动生成。
   */
  const handleBranchHere = async (nodeId: string) => {
    if (!characterId || isSending) return;

    try {
      const plan = await planRegenerate({ characterId, nodeId });
      if (!plan) {
        showErrorToast(t("characterChat.branchHereFailed"));
        return;
      }

      const switched = await switchDialogueBranch({
        characterId,
        nodeId: plan.parentNodeId,
      });
      if (switched.success && switched.dialogue) {
        applyDialogue(switched.dialogue);
      }

      setUserInput(plan.userInput);
      setSuccessToast({ isVisible: true, message: t("characterChat.branchFromHereHint") });
    } catch (error) {
      console.error("Error branching from message:", error);
      showErrorToast(t("characterChat.branchHereFailed"));
    }
  };

  const truncateMessagesAfter = async (nodeId: string) => {
    if (!characterId) return;

    try {
      const messageIndex = messages.findIndex((msg) => msg.id == nodeId);
      if (messageIndex === -1) {
        console.warn(`Dialogue branch not found: ${nodeId}`);
        return;
      }

      const response = await switchDialogueBranch({
        characterId,
        nodeId,
      });

      if (!response.success) {
        console.error("Failed to truncate messages", response);
        return;
      }

      const dialogue = response.dialogue;

      if (dialogue) {
        setTimeout(() => {
          const formattedMessages = dialogue.messages.map((msg: any) => ({
            id: msg.id,
            role: msg.role == "system" ? "assistant" : msg.role,
            thinkingContent: msg.thinkingContent ?? "",
            content: msg.content,
            // 被「停止」打断的半截回复：刷新页面后角标还在
            incomplete: msg.parsedContent?.incomplete === true,
          }));

          setMessages(formattedMessages);

          const lastMessage = dialogue.messages[dialogue.messages.length - 1];
          if (lastMessage && lastMessage.parsedContent?.nextPrompts) {
            setSuggestedInputs(lastMessage.parsedContent.nextPrompts);
          } else {
            setSuggestedInputs([]);
          }
        }, 100);
      } else {
      }
    } catch (error) {
      console.error("Error truncating messages:", error);
    }
  };

  /**
   * 把后台返回的对话铺到消息列表上。
   *
   * 「切换分支 / 切换兄弟 / 重新生成」之后都要走同一段映射，别各写一份：
   * 之前 delete.ts、truncate.ts、info.ts 各自拼消息，兄弟版本信息就在其中两条路上丢了。
   */
  const applyDialogue = (dialogue: { messages: any[] }) => {
    const formattedMessages = dialogue.messages.map((msg: any) => ({
      id: msg.id,
      role: msg.role == "system" ? "assistant" : msg.role,
      thinkingContent: msg.thinkingContent ?? "",
      content: msg.content,
      // 被「停止」打断的半截回复：刷新页面后角标还在
      incomplete: msg.parsedContent?.incomplete === true,
      // 兄弟版本信息（第几版/共几版）；没有兄弟时是 undefined
      branch: msg.branch,
    }));

    setMessages(formattedMessages);

    const lastMessage = dialogue.messages[dialogue.messages.length - 1];
    setSuggestedInputs(lastMessage?.parsedContent?.nextPrompts ?? []);
  };

  /**
   * 重新生成 = 在同一个 parent 下**新增**一个兄弟节点，旧回复不删。
   *
   * 老流程是「删掉这条 → 重发」，所以世界树永远长不出第二支。现在：
   *   1. `planRegenerate` 只读地算出「新回复该挂到哪个 parent」；
   *   2. 把当前指针挪到那个 parent 并重载消息 —— 旧回复还在树里，只是暂时不在当前分支上，
   *      这样界面上不会出现「旧回复 + 新回复」并列的假象；
   *   3. 让 handleSendMessage 带着 parentNodeId 再生成一次（新回复因此成为兄弟）；
   *   4. 重读一次对话，把「2/2」这样的版本角标拿到界面上。
   */
  const handleRegenerate = async (nodeId: string) => {
    if (!characterId || isSending) return;

    try {
      const plan = await planRegenerate({ characterId, nodeId });
      if (!plan) {
        console.warn(`Nothing to regenerate for node: ${nodeId}`);
        return;
      }

      const switched = await switchDialogueBranch({
        characterId,
        nodeId: plan.parentNodeId,
      });
      if (switched.success && switched.dialogue) {
        applyDialogue(switched.dialogue);
      }

      await handleSendMessage(plan.userInput, { parentNodeId: plan.parentNodeId });
      await fetchLatestDialogue();
    } catch (error) {
      console.error("Error regenerating message:", error);
      showErrorToast(t("characterChat.requestFailed"));
    }
  };

  /**
   * 切换兄弟分支：只移动对话树的当前节点，然后按现有加载路径重载消息。
   *
   * 绝不重新请求模型 —— 点两下「下一版」就烧两次 token，那是 bug 不是功能。
   */
  const switchSiblingBranch = async (nodeId: string) => {
    if (!characterId || isSending) return;

    try {
      const response = await switchDialogueBranch({ characterId, nodeId });
      if (!response.success || !response.dialogue) {
        console.error("Failed to switch sibling branch", response);
        return;
      }
      applyDialogue(response.dialogue);
    } catch (error) {
      console.error("Error switching sibling branch:", error);
    }
  };

  /**
   * 「重开这一局」：先把旧对话导出成 Markdown 下载，再清空对话树重新开始。
   *
   * 顺序不能反 —— 导出失败就中止，宁可不重开，也不能让旧对话无声消失。
   * 角色记录、世界书、正则、预设、记忆都在别的集合里，这里一行都不碰。
   */
  const handleRestartSession = async () => {
    if (!characterId || isRestarting) return;

    setIsRestarting(true);
    try {
      let backup: Awaited<ReturnType<typeof buildDialogueBackup>> = null;
      try {
        backup = await buildDialogueBackup(characterId);
      } catch (error) {
        console.error("导出旧对话失败，已取消重开：", error);
        showErrorToast(t("characterChat.restartSessionExportFailed"));
        return;
      }

      // 安全网：先落一份文件到用户机器上，再动数据
      if (backup) {
        downloadFile(backup.blob, backup.filename);
      }

      await restartDialogueSession(characterId);
      setMessages([]);
      setSuggestedInputs([]);
      setIsRestartModalOpen(false);

      // 重新开一局：把角色的开场白重新写回树里（纯本地渲染，不调模型）
      initializationRef.current = false;
      try {
        await initializeNewDialogue(characterId);
      } catch (error) {
        console.error("重开后重建开场白失败：", error);
      }

      setSuccessToast({ isVisible: true, message: t("characterChat.restartSessionDone") });
    } catch (error) {
      console.error("Error restarting session:", error);
      showErrorToast(t("characterChat.restartSessionFailed"));
    } finally {
      setIsRestarting(false);
    }
  };

  const fetchLatestDialogue = async () => {
    if (!characterId) return;

    try {
      const username = getDisplayUsername() || undefined;
      const currentLanguage = localStorage.getItem("language") as "en" | "zh";
      const response = await getCharacterDialogue(
        characterId,
        currentLanguage,
        username,
      );
      if (!response.success) {
        throw new Error(`Failed to load dialogue: ${response}`);
      }

      const dialogue = response.dialogue;

      if (dialogue && dialogue.messages) {
        const formattedMessages = dialogue.messages.map((msg: any) => ({
          id: msg.id,
          role: msg.role,
          thinkingContent: msg.thinkingContent ?? "",
          content: msg.content,
          incomplete: msg.parsedContent?.incomplete === true,
          branch: msg.branch,
        }));
        setMessages(formattedMessages);
        // 空列表（比如刚重开、还没写回开场白）时不该去读最后一条
        const lastMessage = dialogue.messages[dialogue.messages.length - 1];
        setSuggestedInputs(lastMessage?.parsedContent?.nextPrompts ?? []);
      } else {
      }
    } catch (err) {
      console.error("Error refreshing dialogue:", err);
    }
  };

  useEffect(() => {
    const loadCharacterAndDialogue = async () => {
      if (!characterId) {
        setError("Character ID is missing from URL");
        setIsLoading(false);
        return;
      }

      // Start loading immediately when characterId changes
      setIsLoading(true);
      setIsInitializing(false);
      setError("");
      setLoadingPhase(t("characterChat.loading"));

      // Reset initialization ref for new character
      initializationRef.current = false;

      // Add minimum loading time to ensure user sees the loading animation
      const startTime = Date.now();
      const minLoadingTime = 500; // 500ms minimum loading time

      try {
        const username = getDisplayUsername() || undefined;
        const currentLanguage = localStorage.getItem("language") as "en" | "zh";

        setLoadingPhase(t("characterChat.loading"));
        const response = await getCharacterDialogue(
          characterId,
          currentLanguage,
          username,
        );
        if (!response.success) {
          throw new Error(`Failed to load character: ${response}`);
        }

        const dialogue = response.dialogue;
        const character = response.character;

        const characterInfo = {
          id: character.id,
          name: character.data.name,
          personality: character.data.personality,
          avatar_path: character.imagePath,
        };

        // Set character data but keep loading if we need to initialize dialogue
        setCharacter(characterInfo);

        if (dialogue && dialogue.messages) {
          setLoadingPhase(t("characterChat.loadingDialogue"));
          const formattedMessages = dialogue.messages.map((msg: any) => ({
            id: msg.id,
            role: msg.role,
            thinkingContent: msg.thinkingContent ?? "",
            content: msg.content,
            // 被「停止」打断的半截回复：刷新页面后角标还在
            incomplete: msg.parsedContent?.incomplete === true,
            branch: msg.branch,
          }));
          setMessages(formattedMessages);
          // 空列表去读最后一条会 TypeError（重开之后树里可能还没有任何节点）
          const lastMessage = dialogue.messages[dialogue.messages.length - 1];
          setSuggestedInputs(lastMessage?.parsedContent?.nextPrompts ?? []);

          // Ensure minimum loading time has passed
          const elapsedTime = Date.now() - startTime;
          const remainingTime = Math.max(0, minLoadingTime - elapsedTime);

          if (remainingTime > 0) {
            await new Promise((resolve) => setTimeout(resolve, remainingTime));
          }

          // All data loaded successfully
          setIsLoading(false);
        } else if (!initializationRef.current) {
          // Need to initialize new dialogue - keep loading state
          setLoadingPhase(t("characterChat.initializing"));
          setIsInitializing(true);
          initializationRef.current = true;
          await initializeNewDialogue(characterId);

          // Initialization complete
          setIsInitializing(false);
          setIsLoading(false);
        } else {
          // Fallback case
          setIsLoading(false);
        }
      } catch (err) {
        console.error("Error loading character or dialogue:", err);
        const errorMessage =
          typeof err === "object" && err !== null && "message" in err
            ? (err as Error).message
            : "Failed to load character";

        // 检查是否是角色不存在的错误
        if (
          errorMessage.includes("Character not found") ||
          errorMessage.includes("Character record is required")
        ) {
          setError("角色不存在或已被删除");
          // 延迟重定向到角色卡片页面
          setTimeout(() => {
            window.location.href = "/character-cards";
          }, 2000);
        } else {
          setError(errorMessage);
        }

        setIsLoading(false);
        setIsInitializing(false);
      }
    };

    loadCharacterAndDialogue();
  }, [characterId, t]);

  const initializeNewDialogue = async (charId: string) => {
    try {
      setLoadingPhase(t("characterChat.extractingTemplate"));
      const username = getDisplayUsername();
      const language = localStorage.getItem("language") || "zh";
      const llmType = localStorage.getItem("llmType") || "openai";
      const modelName =
        localStorage.getItem(
          llmType === "openai" ? "openaiModel" : "ollamaModel",
        ) || "";
      const baseUrl =
        localStorage.getItem(
          llmType === "openai" ? "openaiBaseUrl" : "ollamaBaseUrl",
        ) || "";
      const apiKey =
        llmType === "openai" ? localStorage.getItem("openaiApiKey") || "" : "";

      const initData = await initCharacterDialogue({
        username,
        characterId: charId,
        modelName,
        baseUrl,
        apiKey,
        llmType: llmType as "openai" | "ollama",
        language: language as "zh" | "en",
      });

      if (!initData.success) {
        throw new Error(`Failed to initialize dialogue: ${initData}`);
      }
      if (initData.firstMessage) {
        setMessages([
          {
            id: initData.nodeId,
            role: "assistant",
            content: initData.firstMessage,
          },
        ]);
      }
    } catch (error) {
      console.error("Error initializing dialogue:", error);
      throw error;
    }
  };

  /**
   * 发一条消息并等回复。
   *
   * @param options.parentNodeId 把新回复挂到指定父节点下（世界树真分支用）。
   *   不传就是旧行为：挂到对话树当前的 currentNodeId 上。
   */
  const handleSendMessage = async (
    message: string,
    options?: { parentNodeId?: string },
  ) => {
    if (!character || isSending) return;

    /*
     * 发之前先看配置齐不齐。
     *
     * 之前没有这道检查：没配模型时请求照样发出去，langchain 带着默认地址和空 model
     * 去撞 openai.com，被 CORS 拦下后再重试若干次——用户看到的是界面永远停在
     * 「正在输入…」，既没有错误也没有下一步该怎么做。这条守卫把那种"假死"变成一句话。
     */
    const configLanguage = localStorage.getItem("language") || "zh";
    const configLlmType = localStorage.getItem("llmType") || "openai";
    const configModel =
      localStorage.getItem(configLlmType === "openai" ? "openaiModel" : "ollamaModel") || "";
    const configBaseUrl =
      localStorage.getItem(configLlmType === "openai" ? "openaiBaseUrl" : "ollamaBaseUrl") || "";
    const configKey =
      configLlmType === "openai" ? localStorage.getItem("openaiApiKey") || "" : "";

    const missing: string[] = [];
    if (!configModel.trim()) missing.push(configLanguage === "en" ? "model" : "模型名");
    // 走自建服务器转发时，地址与 Key 都由服务器侧负责（baseURL 会被改写成 /api/proxy），
    // 所以这两项不必在本地填齐。
    const useProxy = localStorage.getItem("llmUseProxy") === "true";
    if (configLlmType === "openai" && !useProxy) {
      if (!configBaseUrl.trim()) missing.push(configLanguage === "en" ? "API address" : "API 地址");
      if (!configKey.trim()) missing.push(configLanguage === "en" ? "API key" : "API Key");
    }

    if (missing.length > 0) {
      const hint =
        configLanguage === "en"
          ? `Not configured yet: ${missing.join(", ")}. Open the gear icon → Model settings to fill it in.`
          : `还没有配置：${missing.join("、")}。点右上角齿轮 → 模型设置 填一下就能聊了。`;
      showErrorToast(hint);
      return;
    }

    // 收尾时要把"还没到点的流式节流定时器"掐掉。声明在 try 外面，catch/finally 才用得到。
    let cancelPendingFlush = () => {};

    try {
      setIsSending(true);
      setError("");

      setSuggestedInputs([]);
      const userMessage = {
        id: new Date().toISOString() + "-user",
        role: "user",
        thinkingContent: "",
        content: message,
      };
      setMessages((prev) => [...prev, userMessage]);

      const language = localStorage.getItem("language") || "zh";
      const llmType = localStorage.getItem("llmType") || "openai";
      const modelName =
        localStorage.getItem(
          llmType === "openai" ? "openaiModel" : "ollamaModel",
        ) || "";
      const baseUrl =
        localStorage.getItem(
          llmType === "openai" ? "openaiBaseUrl" : "ollamaBaseUrl",
        ) || "";
      const apiKey =
        llmType === "openai" ? localStorage.getItem("openaiApiKey") || "" : "";
      const storedNumber = localStorage.getItem("responseLength");
      const username = getDisplayUsername();
      const responseLength = storedNumber ? parseInt(storedNumber) : 200;
      const nodeId = uuidv4();
      const fastModel = localStorage.getItem("fastModelEnabled") === "true";
      /*
       * 真流式默认关闭：localStorage 里没有这个键就是关。
       * 关着的时候，下面发出去的请求和改动前完全一样——不传 onToken、streaming 传 false，
       * chat.ts 里 useStreaming 为 false，工作流照旧一次性返回。
       */
      const useStreaming = localStorage.getItem(STREAMING_STORAGE_KEY) === "true";

      const controller = new AbortController();
      abortRef.current = controller;

      // 已收到的流式文本。中止 / 降级之后都靠它兜底，保证半截内容不丢。
      let streamedText = "";
      let flushTimer: number | null = null;
      const flushStreamedText = () => {
        flushTimer = null;
        const snapshot = streamedText;
        setMessages((prev) =>
          upsertAssistantMessage(prev, nodeId, snapshot, { liveStreamed: true }),
        );
      };
      /**
       * 收尾前先掐掉还没到点的节流定时器。
       * 不掐的话，最后一个 token 排的队会在"最终正文已经写好"之后才触发，
       * 用还没过正则的原始增量把处理好的正文盖回去。
       */
      cancelPendingFlush = () => {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
      };
      const onToken = (token: string) => {
        const isFirstToken = streamedText.length === 0;
        streamedText += token;
        // 首字立刻上屏——这是"真流式"唯一能被用户直接感知到的证据
        if (isFirstToken) {
          cancelPendingFlush();
          flushStreamedText();
          return;
        }
        if (flushTimer !== null) return;
        flushTimer = window.setTimeout(flushStreamedText, STREAM_FLUSH_INTERVAL_MS);
      };

      const response = await handleCharacterChatRequest({
        username,
        characterId: character.id,
        message,
        modelName,
        baseUrl,
        apiKey,
        llmType,
        language: language as "zh" | "en",
        streaming: useStreaming,
        onToken: useStreaming ? onToken : undefined,
        signal: controller.signal,
        number: responseLength,
        nodeId,
        fastModel: fastModel,
        parentNodeId: options?.parentNodeId,
      });

      cancelPendingFlush();

      if (!response.ok) {
        // 中止导致的失败不当成"网络/API 有问题"来报，否则用户点了停止反而看到报错
        if (!controller.signal.aborted) {
          showErrorToast(await describeRequestFailure(response));
        }
        return;
      }

      const result = await response.json();

      if (result.success) {
        /*
         * 流式期间气泡里是"原始增量"（含 <thinking> 之类还没被解析的标记），
         * 这里换成经过正则插件处理的最终正文。
         * 被中止时最终正文就是那半截——内容不会丢，只是打上未完成标记。
         */
        const aborted = result.aborted === true;
        const finalContent = resolveFinalContent({
          resultContent: result.content,
          previewContent: streamedText,
          aborted,
        });
        setMessages((prev) =>
          upsertAssistantMessage(prev, nodeId, finalContent, {
            thinkingContent: result.thinkingContent ?? "",
            incomplete: aborted,
            liveStreamed: useStreaming,
          }),
        );

        if (result.parsedContent?.nextPrompts) {
          setSuggestedInputs(result.parsedContent.nextPrompts);
        }
      } else if (result.aborted) {
        // 一个字都没收到就被停止：撤掉占位气泡，不留一条空回复
        setMessages((prev) => prev.filter((msg) => msg.id !== nodeId));
      } else {
        // 工作流在模型层失败时会把原因塞进 message（如「[402] …余额不足」）
        showErrorToast(result.message ? humanizeApiMessage(result.message) : t("characterChat.checkNetworkOrAPI"));
      }
    } catch (err) {
      console.error("Error sending message:", err);
      if (!abortRef.current?.signal.aborted) {
        showErrorToast(humanizeApiMessage(err instanceof Error ? err.message : String(err)));
      }
    } finally {
      cancelPendingFlush();
      abortRef.current = null;
      // 状态复位：isSending 归 false 之后输入框和发送按钮自动恢复可用
      setIsSending(false);
    }
  };

  /** 停止生成：掐掉底层请求，已收到的内容由 handleSendMessage 负责落库。 */
  const handleStopGenerating = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (character && !isLoading && !isInitializing && !error) {
      const hasSeenCharacterTour = localStorage.getItem(
        "narratium_character_tour_completed",
      );
      if (!hasSeenCharacterTour) {
        setTimeout(() => {
          startCharacterTour();
        }, 2000);
      }
    }
  }, [character, isLoading, isInitializing, error, startCharacterTour]);

  useEffect(() => {
    const handleSwitchToPresetView = (event: any) => {
      setActiveView("preset");

      const detail = event.detail;
      if (detail) {
        if (detail.presetId) {
          sessionStorage.setItem("activate_preset_id", detail.presetId);
        } else if (detail.presetName) {
          sessionStorage.setItem("activate_preset_name", detail.presetName);
        }
      }
    };

    // Handle closing character sidebar when model sidebar opens on mobile
    const handleCloseCharacterSidebar = () => {
      setSidebarCollapsed(true);
    };

    // Handle display username changes
    const handleDisplayUsernameChanged = (event: any) => {
      // Refresh dialogue to apply new username in character prompts
      if (characterId) {
        fetchLatestDialogue();
      }
    };

    window.addEventListener("switchToPresetView", handleSwitchToPresetView);
    window.addEventListener("closeCharacterSidebar", handleCloseCharacterSidebar);
    window.addEventListener("displayUsernameChanged", handleDisplayUsernameChanged);

    return () => {
      window.removeEventListener(
        "switchToPresetView",
        handleSwitchToPresetView,
      );
      window.removeEventListener("closeCharacterSidebar", handleCloseCharacterSidebar);
      window.removeEventListener("displayUsernameChanged", handleDisplayUsernameChanged);
    };
  }, [characterId]);

  // Show loading animation during any loading phase
  if (isLoading || isInitializing) {
    return (
      <div className="flex flex-col justify-center items-center h-full fantasy-bg">
        <div className="relative w-12 h-12 flex items-center justify-center mb-4">
          <div className="absolute inset-0 rounded-full border-2 border-t-[var(--accent)] border-r-[var(--accent-2)] border-b-[var(--accent-3)] border-l-transparent animate-spin"></div>
          <div className="absolute inset-2 rounded-full border-2 border-t-[var(--accent-2)] border-r-[var(--accent-3)] border-b-[var(--accent)] border-l-transparent animate-spin-slow"></div>
        </div>
        <p className={`text-[var(--text)] ${serifFontClass} text-center mb-2`}>
          {loadingPhase}
        </p>
        {isInitializing && (
          <p
            className={`text-[var(--text-soft)] text-xs mt-4 max-w-xs text-center ${fontClass}`}
          >
            {t("characterChat.loadingTimeHint")}
          </p>
        )}
      </div>
    );
  }

  if (error || !character) {
    return (
      <div className="flex flex-col items-center justify-center h-full fantasy-bg">
        <h1 className="text-2xl text-[var(--text)] mb-4">
          {t("characterChat.error")}
        </h1>
        <p className="text-[var(--text-muted)] mb-6">
          {error || t("characterChat.characterNotFound")}
        </p>
        <a
          href="/character-cards"
          className="sl-btn sl-btn-accent font-medium py-2 px-4"
        >
          {t("characterChat.backToCharacters")}
        </a>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userInput.trim() || isSending) return;

    let message = userInput;
    let hints: string[] = [];

    if (activeModes["story-progress"]) {
      const progressHint = t("characterChat.storyProgressHint");
      hints.push(progressHint);
    }

    if (activeModes["perspective"].active) {
      if (activeModes["perspective"].mode === "novel") {
        const novelHint = t("characterChat.novelPerspectiveHint");
        hints.push(novelHint);
      } else if (activeModes["perspective"].mode === "protagonist") {
        const protagonistHint = t("characterChat.protagonistPerspectiveHint");
        hints.push(protagonistHint);
      }
    }

    if (activeModes["scene-setting"]) {
      const sceneSettingHint = t("characterChat.sceneTransitionHint");
      hints.push(sceneSettingHint);
    }

    if (hints.length > 0) {
      message = `
      <input_message>
      ${t("characterChat.playerInput")}：${userInput}
      </input_message>
      <response_instructions>
      ${t("characterChat.responseInstructions")}：${hints.join(" ")}
      </response_instructions>
          `.trim();
    } else {
      message = `
      <input_message>
      ${t("characterChat.playerInput")}：${userInput}
      </input_message>
          `.trim();
    }

    setUserInput("");
    await handleSendMessage(message);
  };

  const toggleSidebar = () => {
    const newSidebarState = !sidebarCollapsed;
    setSidebarCollapsed(newSidebarState);
    
    // On mobile, when opening CharacterSidebar, close ModelSidebar to prevent conflicts
    if (isMobile && !newSidebarState) {
      // Dispatch custom event to notify MainLayout to close ModelSidebar
      const closeModelSidebarEvent = new CustomEvent("closeModelSidebar");
      window.dispatchEvent(closeModelSidebarEvent);
    }
  };

  const handleSuggestedInput = (input: string) => {
    setUserInput(input);
  };

  return (
    /*
     * 注意：这里原来有一句 `style={{ left: "var(--app-sidebar-width, 0)" }}`。
     * 根节点是 position: relative，所以那不是在"算偏移"，而是真的把整个角色页
     * 往右推了一个侧栏宽度——侧栏宽度固定时看不出来（变量没被设过），侧栏可拖宽
     * 之后立刻变成"右边被 overflow-hidden 切掉一截"。
     * 左边距本来就由 MainLayout 的 #app-main 负责，这里什么都不该做。
     */
    <div className="flex h-full relative fantasy-bg overflow-hidden ">
      <CharacterSidebar
        character={character}
        isCollapsed={sidebarCollapsed}
        toggleSidebar={toggleSidebar}
        onDialogueEdit={() => fetchLatestDialogue()}
        onViewSwitch={() => {
          switchToView("worldbook");
          setTimeout(() => {
            switchToView("chat");
          }, 1000);
        }}
      />

      <div
        className={`${sidebarCollapsed ? "w-full" : "hidden md:block md:w-3/4"} fantasy-bg h-full transition-all duration-300 ease-in-out flex flex-col`}
      >
        <CharacterChatHeader
          character={character}
          serifFontClass={serifFontClass}
          sidebarCollapsed={sidebarCollapsed}
          activeView={activeView}
          toggleSidebar={toggleSidebar}
          onSwitchToView={switchToView}
          onToggleView={toggleView}
          onToggleRegexEditor={toggleRegexEditor}
          onOpenDialogueTree={() => setShowTreeModal(true)}
        />

        {activeView === "chat" ? (
          <CharacterChatPanel
            character={character}
            messages={messages}
            userInput={userInput}
            setUserInput={setUserInput}
            isSending={isSending}
            suggestedInputs={suggestedInputs}
            onSubmit={handleSubmit}
            onStop={handleStopGenerating}
            onSuggestedInput={handleSuggestedInput}
            onTruncate={truncateMessagesAfter}
            onRegenerate={handleRegenerate}
            onSwitchSibling={switchSiblingBranch}
            onRestartSession={() => setIsRestartModalOpen(true)}
            onEditMessage={handleEditMessageNode}
            onBranchHere={handleBranchHere}
            fontClass={fontClass}
            serifFontClass={serifFontClass}
            t={t}
            activeModes={activeModes}
            setActiveModes={setActiveModes}
          />
        ) : activeView === "worldbook" ? (
          <WorldBookEditor
            onClose={() => setActiveView("chat")}
            characterName={character?.name || ""}
            characterId={characterId || ""}
          />
        ) : activeView === "preset" ? (
          <PresetEditor
            onClose={() => setActiveView("chat")}
            characterName={character?.name || ""}
            characterId={characterId || ""}
          />
        ) : (
          <RegexScriptEditor
            onClose={() => setActiveView("chat")}
            characterName={character?.name || ""}
            characterId={characterId || ""}
          />
        )}
      </div>
      <UserTour
        steps={currentTourSteps}
        isVisible={isTourVisible}
        onComplete={() => {
          completeTour();
          localStorage.setItem("narratium_character_tour_completed", "true");
        }}
        onSkip={() => {
          skipTour();
          localStorage.setItem("narratium_character_tour_completed", "true");
        }}
      />
      <Toast
        type="error"
        message={errorToast.message}
        isVisible={errorToast.isVisible}
        onClose={hideErrorToast}
      />
      <Toast
        type="success"
        message={successToast.message}
        isVisible={successToast.isVisible}
        onClose={() => setSuccessToast({ isVisible: false, message: "" })}
      />
      {/*
        页头的「剧情分支」按钮打开的世界树。
        focusCurrentOnOpen：从这里进来时用户想知道「我讲到哪了」，先把视口对到当前节点。
        从 CharacterSidebar 进来的那个实例（角色列表菜单）行为不变。
      */}
      <DialogueTreeModal
        isOpen={showTreeModal}
        onClose={() => setShowTreeModal(false)}
        characterId={characterId || character?.id}
        onDialogueEdit={() => fetchLatestDialogue()}
        focusCurrentOnOpen
      />
      {/*
        重开确认弹窗。外观直接用现成的 .sl-modal / .sl-scrim / .sl-btn 三件套，
        不新造样式；文案走 i18n。确认按钮在导出备份成功之后才真正清空数据。
      */}
      {isRestartModalOpen && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center"
          data-testid="restart-modal"
        >
          <div
            className="absolute inset-0 sl-scrim"
            onClick={() => {
              if (!isRestarting) setIsRestartModalOpen(false);
            }}
          />
          <div
            className="sl-modal relative z-10 mx-4 w-full max-w-md p-6"
            role="dialog"
            aria-modal="true"
            aria-label={t("characterChat.restartSessionTitle")}
          >
            <h2 className={`sl-modal-title text-lg mb-3 ${serifFontClass}`}>
              {t("characterChat.restartSessionTitle")}
            </h2>
            <p className={`sl-modal-muted text-sm mb-3 ${fontClass}`}>
              {t("characterChat.restartSessionDescription")}
            </p>
            <div className={`sl-surface-2 p-3 text-xs mb-5 ${fontClass} text-[var(--text-muted)]`}>
              {t("characterChat.restartSessionBackupNote")}
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                className={`sl-btn ${fontClass}`}
                disabled={isRestarting}
                onClick={() => setIsRestartModalOpen(false)}
                data-testid="restart-cancel"
              >
                {t("characterChat.restartSessionCancel")}
              </button>
              <button
                type="button"
                className={`sl-btn sl-btn-accent ${fontClass}`}
                disabled={isRestarting}
                onClick={handleRestartSession}
                data-testid="restart-confirm"
              >
                {isRestarting
                  ? t("characterChat.restartSessionBusy")
                  : t("characterChat.restartSessionConfirm")}
              </button>
            </div>
          </div>
        </div>
      )}
      <LoginModal 
        isOpen={isLoginModalOpen} 
        onClose={() => setIsLoginModalOpen(false)} 
      />
    </div>
  );
}
