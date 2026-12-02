/**
 * Character Chat Panel Component
 *
 * This component implements the main chat interface for character interactions, featuring:
 * - Real-time message display with HTML formatting
 * - Character avatar and name display
 * - Message regeneration and truncation capabilities
 * - Suggested input system
 * - Auto-scrolling chat history
 * - Fantasy-themed UI elements
 *
 * The component handles both user and character messages, with special formatting
 * and interactive features for each message type.
 *
 * Dependencies:
 * - ChatHtmlBubble: For rendering formatted chat messages
 * - CharacterAvatarBackground: For character avatar display
 * - Google Analytics: For tracking user interactions
 */

"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import ChatHtmlBubble from "@/components/ChatHtmlBubble";
import ThinkBubble from "@/components/ThinkBubble";
import { CharacterAvatarBackground } from "@/components/CharacterAvatarBackground";
import UserNameSettingModal from "@/components/UserNameSettingModal";
import { getDisplayUsername, setDisplayUsername } from "@/utils/username-helper";
import { trackButtonClick, trackFormSubmit } from "@/utils/google-analytics";
import { Toast, ToastType } from "@/components/Toast";

/**
 * 输入框（textarea）自适应的几个常量。
 *
 * 参照 SillyTavern 的做法（`#send_textarea`：min-height 一行、max-height 50vh、
 * `resize: vertical`、量高度前先把 height 归零），但比它多两件事：
 *   1. 上限取「最多 8 行」和「视口 25%」里更小的那个，超了就在框内滚动，
 *      不再继续吃聊天区；
 *   2. 顶部有一条自己画的拖拽手柄（SillyTavern 用的是浏览器右下角的原生 resize
 *      把手，方向反了、还难抓），手动定过高度之后自动增高让位，可一键复位。
 */
const INPUT_HEIGHT_STORAGE_KEY = "softlore_input_height";
const INPUT_MAX_ROWS_DESKTOP = 8;
const INPUT_MAX_ROWS_MOBILE = 4;
const INPUT_MAX_MANUAL_ROWS = 20;
/** 上限再叠一层视口约束：最多占视口高度的 25% */
const INPUT_MAX_VIEWPORT_RATIO = 0.25;
/** 手动拖拽最多到视口高度的 60%，再多就没聊天区了 */
const INPUT_MAX_MANUAL_VIEWPORT_RATIO = 0.6;

/** 底部控制区展开状态（用户要求记住） */
const CONTROL_PANEL_STORAGE_KEY = "softlore_control_panel_expanded";

interface InputHeightLimits {
  /** 一行的高度（含内边距与边框） */
  min: number;
  /** 自动增高的上限 */
  max: number;
  /** 手动拖拽的上限 */
  maxManual: number;
}

/** 从 textarea 的 computed style 反推行高与盒模型，算出三档高度上限。 */
function measureInputLimits(el: HTMLTextAreaElement, isMobile: boolean): InputHeightLimits {
  const styles = window.getComputedStyle(el);
  const lineHeight = parseFloat(styles.lineHeight) || 20;
  const chrome =
    parseFloat(styles.paddingTop) +
    parseFloat(styles.paddingBottom) +
    parseFloat(styles.borderTopWidth) +
    parseFloat(styles.borderBottomWidth);
  const maxRows = isMobile ? INPUT_MAX_ROWS_MOBILE : INPUT_MAX_ROWS_DESKTOP;
  const min = Math.round(lineHeight + chrome);
  // 行数与视口占比取小者：一行小屏上「8 行」可能就已经吃掉半屏了
  const max = Math.max(
    min,
    Math.round(Math.min(maxRows * lineHeight, window.innerHeight * INPUT_MAX_VIEWPORT_RATIO) + chrome),
  );
  const maxManual = Math.max(
    max,
    Math.round(
      Math.min(
        INPUT_MAX_MANUAL_ROWS * lineHeight + chrome,
        window.innerHeight * INPUT_MAX_MANUAL_VIEWPORT_RATIO,
      ),
    ),
  );
  return { min, max, maxManual };
}

/**
 * API Configuration types
 */
type LLMType = "openai" | "ollama";

interface APIConfig {
  id: string;
  name: string;
  type: LLMType;
  baseUrl: string;
  model: string;
  apiKey?: string;
  availableModels?: string[]; // Available models for this config
}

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
  timestamp?: string;
  isUser?: boolean;
  /** 被「停止生成」打断的半截回复 */
  incomplete?: boolean;
  /** 这条回复是真的边生成边渲染出来的，别再拿打字动画重放一遍 */
  liveStreamed?: boolean;
  /**
   * 这条回复在同一 parent 下的兄弟组里排第几（兄弟数 > 1 才带）。
   * 有它才显示 `‹ 2/3 ›`：切换只移动对话树的当前节点，不重新请求模型。
   */
  branch?: {
    index: number;
    total: number;
    siblings: string[];
  };
}

interface Props {
  character: Character;
  messages: Message[];
  userInput: string;
  setUserInput: (val: string) => void;
  isSending: boolean;
  suggestedInputs: string[];
  onSubmit: (e: React.FormEvent) => void;
  /** 生成过程中点「停止」：由 page 层 abort 掉请求 */
  onStop: () => void;
  onSuggestedInput: (input: string) => void;
  onTruncate: (id: string) => void;
  onRegenerate: (id: string) => void;
  /** 切到同一 parent 下的另一个版本（兄弟分支）：只移动当前节点，不重新生成 */
  onSwitchSibling: (id: string) => void;
  /** 打开「重开这一局」的确认弹窗（真正的清空与备份在 page 层做） */
  onRestartSession: () => void;
  /**
   * 保存一条助手消息的正文（走 function/dialogue/edit 那条「本地先落库」的路径）。
   * 返回 ok=false 表示没存住；summaryUpdated=false 表示正文存住了但摘要没更新
   * （断网/没额度时就是这样，界面只提示、不算失败）。
   */
  onEditMessage: (nodeId: string, content: string) => Promise<{
    ok: boolean;
    summaryUpdated: boolean;
  }>;
  /** 「在此开分支」：当前节点挪到这条消息的父节点，并回填它的用户输入 */
  onBranchHere: (nodeId: string) => void;
  fontClass: string;
  serifFontClass: string;
  t: (key: string) => string;
  activeModes: Record<string, any>;
  setActiveModes: React.Dispatch<React.SetStateAction<Record<string, any>>>;
}

/**
 * Main chat panel component that handles character interactions
 *
 * @param {Props} props - Component properties including character data, messages, and callbacks
 * @returns {JSX.Element} The complete chat interface with message history and input controls
 */
export default function CharacterChatPanel({
  character,
  messages,
  userInput,
  setUserInput,
  isSending,
  suggestedInputs,
  onSubmit,
  onStop,
  onSuggestedInput,
  onTruncate,
  onRegenerate,
  onSwitchSibling,
  onRestartSession,
  onEditMessage,
  onBranchHere,
  fontClass,
  serifFontClass,
  t,
  activeModes,
  setActiveModes,
}: Props) {
  const [streamingTarget, setStreamingTarget] = useState<number>(-1);
  const scrollRef = useRef<HTMLDivElement>(null);

  /**
   * 模型还没配齐时提前说清楚。
   *
   * 之前没有这个提示：用户直接打字发出去，请求会带着空的地址和模型去撞默认端点，
   * 被拦下来再重试，界面就一直停在「正在输入…」。与其让人对着转圈猜，不如在输入框上方
   * 直接写缺什么。
   */
  const [configMissing, setConfigMissing] = useState<string[]>([]);
  useEffect(() => {
    try {
      const llmType = localStorage.getItem("llmType") || "openai";
      const model = localStorage.getItem(llmType === "openai" ? "openaiModel" : "ollamaModel") || "";
      const baseUrl = localStorage.getItem(llmType === "openai" ? "openaiBaseUrl" : "ollamaBaseUrl") || "";
      const key = llmType === "openai" ? localStorage.getItem("openaiApiKey") || "" : "";
      // 走自建服务器转发时地址与 Key 由服务器负责
      const useProxy = localStorage.getItem("llmUseProxy") === "true";

      const missing: string[] = [];
      if (!model.trim()) missing.push(t("modelSettings.model") || "模型名");
      if (llmType === "openai" && !useProxy) {
        if (!baseUrl.trim()) missing.push(t("modelSettings.baseUrl") || "API 地址");
        if (!key.trim()) missing.push("API Key");
      }
      setConfigMissing(missing);
    } catch {
      setConfigMissing([]);
    }
  }, [t]);
  
  // Username setting states
  const [showUserNameModal, setShowUserNameModal] = useState(false);
  const [currentDisplayName, setCurrentDisplayName] = useState("");
  
  // Toggle buttons expansion state
  const [isButtonsExpanded, setIsButtonsExpanded] = useState(false);
  // Control panel expansion state
  const [isControlPanelExpanded, setIsControlPanelExpanded] = useState(false);

  /* ---------------------------------------------------------------------- *
   * 底部输入区：一行控制按钮 + 自适应 textarea
   * ---------------------------------------------------------------------- */
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const controlToggleRef = useRef<HTMLDivElement>(null);
  const controlPanelRef = useRef<HTMLDivElement>(null);
  const inputDragRef = useRef<{ startY: number; startHeight: number; current: number } | null>(null);

  /** 一串显示在底部控制按钮上的角标数字 */
  const activeModeCount =
    (activeModes["story-progress"] ? 1 : 0) +
    (activeModes["perspective"]?.active ? 1 : 0) +
    (activeModes["scene-setting"] ? 1 : 0);

  /** 手动拖出来的高度；null = 自动增高 */
  const [manualInputHeight, setManualInputHeight] = useState<number | null>(null);
  const [isInputResizing, setIsInputResizing] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);

  // 控制面板展开状态持久化（先读，之后的变化才写回去，避免把旧值冲掉）
  useEffect(() => {
    if (localStorage.getItem(CONTROL_PANEL_STORAGE_KEY) === "true") {
      setIsControlPanelExpanded(true);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(CONTROL_PANEL_STORAGE_KEY, isControlPanelExpanded ? "true" : "false");
  }, [isControlPanelExpanded]);

  // 展开时点外面就收起（按钮和浮层现在不在同一棵树里，两边都要排除）
  useEffect(() => {
    if (!isControlPanelExpanded) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (controlToggleRef.current?.contains(target)) return;
      if (controlPanelRef.current?.contains(target)) return;
      setIsControlPanelExpanded(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isControlPanelExpanded]);

  const getInputLimits = useCallback((): InputHeightLimits | null => {
    const el = inputRef.current;
    if (!el) return null;
    return measureInputLimits(el, isMobileViewport);
  }, [isMobileViewport]);

  /**
   * 把高度同步到「内容需要的量」。
   *
   * 关键一步是先 `height = "auto"` 再读 `scrollHeight`：不这么做，textarea 只会
   * 记住历史最大值，删字时高度不会回落（也就是 SillyTavern 那套 `resetScrollHeight`
   * 里 `css('height','0px')` 的原因）。
   */
  const syncInputHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const limits = getInputLimits();
    if (!limits) return;

    // 手动定过高度：高度就是用户定的那个值，内容多了在框内滚动
    if (manualInputHeight !== null) {
      const fixed = Math.min(Math.max(manualInputHeight, limits.min), limits.maxManual);
      el.style.height = `${fixed}px`;
      el.style.overflowY = el.scrollHeight > fixed + 1 ? "auto" : "hidden";
      return;
    }

    el.style.height = "auto";
    const natural = el.scrollHeight;
    const next = Math.min(Math.max(natural, limits.min), limits.max);
    el.style.height = `${next}px`;
    el.style.overflowY = natural > limits.max + 1 ? "auto" : "hidden";
  }, [getInputLimits, manualInputHeight]);

  // 输入内容 / 手动高度 / 视口变化都重新量一次
  useEffect(() => {
    syncInputHeight();
  }, [syncInputHeight, userInput, isMobileViewport]);

  // 读回上次手动调的高度
  useEffect(() => {
    const saved = Number(localStorage.getItem(INPUT_HEIGHT_STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) {
      setManualInputHeight(saved);
    }
  }, []);

  useEffect(() => {
    const handleViewportChange = () => setIsMobileViewport(window.innerWidth < 768);
    handleViewportChange();
    window.addEventListener("resize", handleViewportChange);
    return () => window.removeEventListener("resize", handleViewportChange);
  }, []);

  const persistInputHeight = (height: number | null) => {
    if (height === null) {
      localStorage.removeItem(INPUT_HEIGHT_STORAGE_KEY);
      return;
    }
    localStorage.setItem(INPUT_HEIGHT_STORAGE_KEY, String(height));
  };

  /** 顶部手柄：按下开始拖 */
  const handleInputResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isMobileViewport || event.button !== 0) return;
    const el = inputRef.current;
    if (!el) return;
    event.preventDefault();
    const startHeight = el.getBoundingClientRect().height;
    inputDragRef.current = { startY: event.clientY, startHeight, current: startHeight };
    setIsInputResizing(true);
    document.documentElement.setAttribute("data-input-resizing", "true");
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  /** 拖动过程中直接写 inline style，不走 state，免得整个聊天面板跟着重渲染 */
  const handleInputResizeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = inputDragRef.current;
    const el = inputRef.current;
    if (!drag || !el) return;
    const limits = getInputLimits();
    if (!limits) return;
    // 往上拖 = 变高
    const next = Math.round(
      Math.min(Math.max(drag.startHeight + (drag.startY - event.clientY), limits.min), limits.maxManual),
    );
    drag.current = next;
    el.style.height = `${next}px`;
    el.style.overflowY = "hidden";
  };

  const handleInputResizeEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = inputDragRef.current;
    if (!drag) return;
    inputDragRef.current = null;
    setIsInputResizing(false);
    document.documentElement.removeAttribute("data-input-resizing");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const limits = getInputLimits();
    const next = Math.round(drag.current);
    // 拖回一行附近就当没手动调过，直接回自动
    if (limits && next <= limits.min + 2) {
      setManualInputHeight(null);
      persistInputHeight(null);
      return;
    }
    setManualInputHeight(next);
    persistInputHeight(next);
  };

  /** 「恢复自动」：清掉手动高度 */
  const resetInputHeight = () => {
    setManualInputHeight(null);
    persistInputHeight(null);
    // 高度会由 syncInputHeight 从 auto 重新量，这里不用手动清
  };

  /**
   * Enter 发送 / Shift+Enter 换行。
   *
   * 原来是 <input type="text">，回车由表单默认行为接管；换成 textarea 之后回车
   * 默认是换行，必须自己拦。中文输入法组字期间的 Enter 是在选字，不能发出去。
   */
  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!userInput.trim() || isSending) return;
    composerFormRef.current?.requestSubmit();
  };

  // API Configuration states
  const [configs, setConfigs] = useState<APIConfig[]>([]);
  const [activeConfigId, setActiveConfigId] = useState<string>("");
  const [showApiDropdown, setShowApiDropdown] = useState(false);
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const [selectedConfigId, setSelectedConfigId] = useState<string>(""); // For the second level dropdown
  const [currentModel, setCurrentModel] = useState<string>(""); // Current active model

  useEffect(() => {
    const savedStreaming = localStorage.getItem("streamingEnabled");
    if (savedStreaming !== null) {
      const isStreamingEnabled = savedStreaming === "true";
      if (isStreamingEnabled && messages.length > 0) {
        setActiveModes((prev) => ({
          ...prev,
          streaming: true,
        }));
        setStreamingTarget(messages.length);
      } else {
        setActiveModes((prev) => ({
          ...prev,
          streaming: false,
        }));
        setStreamingTarget(-1);
      }
    } else {
      // 默认开启流式传输
      setActiveModes((prev) => ({
        ...prev,
        streaming: true,
      }));
      localStorage.setItem("streamingEnabled", "true");
    }

    // Load display username using helper function
    setCurrentDisplayName(getDisplayUsername());
  }, []);

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const maybeScrollToBottom = (threshold = 120) => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance < threshold) {
      scrollToBottom();
    }
  };

  const [suggestionsCollapsed, setSuggestionsCollapsed] = useState(false);

  const shouldShowRegenerateButton = (message: Message, index: number) => {
    if (isSending) return false;
    if (message.role !== "assistant") return false;
    if (index !== messages.length - 1) return false;

    return true;
  };

  /* ---------------------------------------------------------------------- *
   * 消息级操作条：复制 / 编辑 / 在此开分支
   *
   * 以前整条消息只有「重新生成」一个动作，而且只挂在最后一条上：往上翻到第 12 条，
   * 想改一个错字或者从那一句重新分叉，界面里没有任何入口。
   * ---------------------------------------------------------------------- */
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; original: string; draft: string } | null>(
    null,
  );
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  /** 操作条的反馈（已复制 / 摘要未更新 / 保存失败）；面板自己弹，不动页面级 Toast */
  const [toast, setToast] = useState<{ isVisible: boolean; message: string; type: ToastType }>({
    isVisible: false,
    message: "",
    type: "success",
  });
  const showToast = useCallback((message: string, type: ToastType = "success") => {
    setToast({ isVisible: true, message, type });
  }, []);

  const handleCopyMessage = async (message: Message) => {
    try {
      await navigator.clipboard.writeText(message.content);
      trackButtonClick("page", "复制消息");
      setCopiedMessageId(message.id);
      setTimeout(() => setCopiedMessageId((prev) => (prev === message.id ? null : prev)), 1500);
    } catch (error) {
      console.error("复制失败：", error);
      showToast(t("characterChat.copyFailed") || "复制失败", "error");
    }
  };

  const startEditingMessage = (message: Message) => {
    trackButtonClick("page", "编辑消息");
    setEditing({ id: message.id, original: message.content, draft: message.content });
  };

  const saveEditedMessage = async () => {
    if (!editing || isSavingEdit) return;

    // 一字未改：直接关掉，不写库、不碰模型（与世界树编辑弹窗同一条规矩）
    if (editing.draft === editing.original) {
      setEditing(null);
      return;
    }

    setIsSavingEdit(true);
    try {
      const result = await onEditMessage(editing.id, editing.draft);
      if (!result.ok) {
        showToast(t("characterChat.editFailed") || "保存失败，请重试", "error");
        return;
      }
      setEditing(null);
      if (!result.summaryUpdated) {
        showToast(t("characterChat.summaryNotUpdated") || "回复已保存；摘要没有更新", "warning");
      }
    } catch (error) {
      console.error("编辑消息失败：", error);
      showToast(t("characterChat.editFailed") || "保存失败，请重试", "error");
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Username setting helper functions
  const handleUserNameSave = (newDisplayName: string) => {
    setCurrentDisplayName(newDisplayName);
    // Use helper function to set username, which also triggers the event
    setDisplayUsername(newDisplayName);
  };

  // API configuration helper functions
  const getCurrentConfig = () => {
    return configs.find((c) => c.id === activeConfigId);
  };

  // Get icon based on configuration name (for first level)
  const getConfigIcon = (configName: string) => {
    const name = configName.toLowerCase();

    if (name.includes("deepseek") || name.includes("deep-seek")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/deepseek.svg"
            alt="DeepSeek"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("claude") || name.includes("anthropic")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/claude.svg"
            alt="Claude"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("gemini") || name.includes("google")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/gemini.svg"
            alt="Gemini"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("gemma")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/gemma.svg"
            alt="Gemma"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("ollama")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/ollama.svg"
            alt="Ollama"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (
      name.includes("qwen") ||
      name.includes("qwq") ||
      name.includes("tongyi")
    ) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/qwen.svg"
            alt="Qwen"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("grok") || name.includes("xai")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/grok.svg"
            alt="Grok"
            width={20}
            height={20}
            className="object-cover w-full h-full text-white"
          />
        </div>
      );
    } else if (name.includes("kimi") || name.includes("moonshot")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/kimi.svg"
            alt="Kimi"
            width={20}
            height={20}
            className="object-cover w-full h-full text-white"
          />
        </div>
      );
    } else {
      // Default OpenAI icon
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/openai.svg"
            alt="OpenAI"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    }
  };

  // Get icon based on model name (for second level)
  const getModelIcon = (modelName: string) => {
    const name = modelName.toLowerCase();

    if (name.includes("deepseek") || name.includes("deep-seek")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/deepseek.svg"
            alt="DeepSeek"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("claude") || name.includes("anthropic")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/claude.svg"
            alt="Claude"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("gemini") || name.includes("google")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/gemini.svg"
            alt="Gemini"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("gemma")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/gemma.svg"
            alt="Gemma"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (
      name.includes("ollama") ||
      name.includes("llama") ||
      name.includes("mistral") ||
      name.includes("codellama") ||
      name.includes("dolphin") ||
      name.includes("vicuna") ||
      name.includes("alpaca")
    ) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/ollama.svg"
            alt="Ollama"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (
      name.includes("qwen") ||
      name.includes("qwq") ||
      name.includes("tongyi")
    ) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/qwen.svg"
            alt="Qwen"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    } else if (name.includes("grok") || name.includes("xai")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/grok.svg"
            alt="Grok"
            width={20}
            height={20}
            className="object-cover w-full h-full text-white"
          />
        </div>
      );
    } else if (name.includes("kimi") || name.includes("moonshot")) {
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/kimi.svg"
            alt="Kimi"
            width={20}
            height={20}
            className="object-cover w-full h-full text-white"
          />
        </div>
      );
    } else {
      // Default OpenAI icon for GPT models and others
      return (
        <div className="w-5 h-5 rounded-full overflow-hidden bg-transparent flex items-center justify-center">
          <img
            src="/api-icons/openai.svg"
            alt="OpenAI"
            width={20}
            height={20}
            className="object-cover w-full h-full"
          />
        </div>
      );
    }
  };

  // Fetch available models for a config
  const fetchAvailableModels = async (config: APIConfig): Promise<string[]> => {
    if (config.type === "ollama") {
      // For Ollama, return the configured model
      return [config.model || "default"];
    }

    if (!config.baseUrl || !config.apiKey) {
      return ["default"];
    }

    try {
      const response = await fetch(`${config.baseUrl}/models`, {
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
        },
      });
      const data = await response.json();
      const modelList = data.data?.map((item: any) => item.id) || [];
      return modelList.length > 0 ? modelList : ["default"];
    } catch (error) {
      console.error("Failed to fetch models for config", config.id, error);
      return ["default"];
    }
  };

  const handleConfigSelect = async (configId: string) => {
    const selectedConfig = configs.find((c) => c.id === configId);
    if (!selectedConfig) return;

    // If config doesn't have availableModels, fetch them
    if (!selectedConfig.availableModels) {
      const models = await fetchAvailableModels(selectedConfig);
      selectedConfig.availableModels = models;

      // Update configs with available models
      const updatedConfigs = configs.map((c) =>
        c.id === configId ? { ...c, availableModels: models } : c,
      );
      setConfigs(updatedConfigs);
    }

    if (selectedConfig.availableModels.length === 1) {
      // If only one model available, switch directly
      handleModelSwitch(configId, selectedConfig.availableModels[0]);
      setShowApiDropdown(false);
      setShowModelDropdown(false);
    } else {
      // Show model dropdown for this config
      setSelectedConfigId(configId);
      setShowModelDropdown(true);
      setShowApiDropdown(false);
    }
  };

  const handleModelSwitch = (configId: string, modelName?: string) => {
    const selectedConfig = configs.find((c) => c.id === configId);
    if (!selectedConfig) {
      console.error("CharacterChatPanel: Config not found for id", configId);
      return;
    }

    // If modelName is provided, update the config's model
    // For "default", use the original configured model or "default" if none exists
    if (modelName && modelName !== selectedConfig.model) {
      const actualModelName =
        modelName === "default" ? selectedConfig.model || "default" : modelName;
      selectedConfig.model = actualModelName;
      const updatedConfigs = configs.map((c) =>
        c.id === configId ? { ...c, model: actualModelName } : c,
      );
      setConfigs(updatedConfigs);
      localStorage.setItem("apiConfigs", JSON.stringify(updatedConfigs));
    }

    setActiveConfigId(configId);
    setCurrentModel(selectedConfig.model);
    localStorage.setItem("activeConfigId", configId);

    // Load configuration values to localStorage
    localStorage.setItem("llmType", selectedConfig.type);
    localStorage.setItem(
      selectedConfig.type === "openai" ? "openaiBaseUrl" : "ollamaBaseUrl",
      selectedConfig.baseUrl,
    );
    localStorage.setItem(
      selectedConfig.type === "openai" ? "openaiModel" : "ollamaModel",
      selectedConfig.model,
    );
    localStorage.setItem("modelName", selectedConfig.model);
    localStorage.setItem("modelBaseUrl", selectedConfig.baseUrl);

    // Store API key properly
    if (selectedConfig.type === "openai" && selectedConfig.apiKey) {
      localStorage.setItem("openaiApiKey", selectedConfig.apiKey);
      localStorage.setItem("apiKey", selectedConfig.apiKey);
    }

    // Dispatch custom event to notify other components
    window.dispatchEvent(
      new CustomEvent("modelChanged", {
        detail: {
          configId,
          config: selectedConfig,
          modelName: selectedConfig.model,
          configName: selectedConfig.name,
        },
      }),
    );

    setShowApiDropdown(false);
    setShowModelDropdown(false);
    trackButtonClick("CharacterChat", "切换模型");
  };

  useEffect(() => {
    const id = setTimeout(() => scrollToBottom(), 300);
    return () => clearTimeout(id);
  }, [messages]);

  useEffect(() => {
    // On mount, restore fastModel state from localStorage
    const fastModelEnabled = localStorage.getItem("fastModelEnabled");
    if (fastModelEnabled !== null) {
      setActiveModes((prev) => ({
        ...prev,
        fastModel: fastModelEnabled === "true",
      }));
    } else {
      // 默认开启快速回复
      setActiveModes((prev) => ({
        ...prev,
        fastModel: true,
      }));
      localStorage.setItem("fastModelEnabled", "true");
    }
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (
        (showApiDropdown || showModelDropdown) &&
        !target.closest(".api-dropdown-container")
      ) {
        setShowApiDropdown(false);
        setShowModelDropdown(false);
      }
    };

    if (showApiDropdown || showModelDropdown) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [showApiDropdown, showModelDropdown]);

  // Load API configurations
  useEffect(() => {
    if (typeof window === "undefined") return;

    const loadConfigs = () => {
      const savedConfigsStr = localStorage.getItem("apiConfigs");
      let loadedConfigs: APIConfig[] = [];

      if (savedConfigsStr) {
        try {
          loadedConfigs = JSON.parse(savedConfigsStr) as APIConfig[];
        } catch (e) {
          console.error("Error parsing saved API configs", e);
        }
      }

      const storedActiveId = localStorage.getItem("activeConfigId");
      const activeIdCandidate =
        storedActiveId && loadedConfigs.some((c) => c.id === storedActiveId)
          ? storedActiveId
          : loadedConfigs[0]?.id || "";

      setConfigs(loadedConfigs);
      setActiveConfigId(activeIdCandidate);

      // Set current model
      const activeConfig = loadedConfigs.find(
        (c) => c.id === activeIdCandidate,
      );
      if (activeConfig) {
        setCurrentModel(activeConfig.model);
      }
    };

    // Initial load
    loadConfigs();

    // Listen for changes from ModelSidebar
    const handleModelChanged = (event: CustomEvent) => {
      loadConfigs();
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === "apiConfigs" || event.key === "activeConfigId") {
        loadConfigs();
      }
    };

    window.addEventListener(
      "modelChanged",
      handleModelChanged as EventListener,
    );
    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener(
        "modelChanged",
        handleModelChanged as EventListener,
      );
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  return (
    <div className="flex flex-col h-full max-h-screen">
      <div
        className="flex-grow overflow-y-auto p-6 fantasy-scrollbar"
        ref={scrollRef}
      >
        <div className="max-w-4xl mx-auto">
          {messages.length === 0 ? (
            <div className="text-center py-12">
              <div className="w-16 h-16 mx-auto mb-4 opacity-60">
                <svg className="w-full h-full" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                    stroke="var(--accent)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <p className={`text-[var(--text-muted)] ${serifFontClass}`}>
                {t("characterChat.startConversation")}
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {messages.map((message, index) => {
                if (message.role === "sample") return null;

                // 兄弟分支信息只在有多个版本时才存在；取出来给下面的 ‹ › 控件用
                const branch = message.branch;

                return message.role === "user" ? (
                  <div key={index} className="flex justify-end mb-4">
                    <div className="max-w-md lg:max-w-2xl break-words whitespace-pre-line story-text leading-relaxed rounded-2xl rounded-br-md border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 shadow-[var(--shadow-sm)] text-[var(--text)]">
                      {/*
                       * 这里原来是 dangerouslySetInnerHTML。
                       *
                       * 用户消息的内容不只有用户自己打的字——它可以来自导入的备份 JSON，
                       * 也可以来自模型返回的 nextPrompts（点一下就变成"用户输入"）。
                       * 走 innerHTML 等于让这些来源执行任意脚本，而脚本能读走 localStorage
                       * 里的 openaiApiKey / serverToken。用户打的字本来就是纯文本，
                       * 没有任何理由把它当 HTML 解释。
                       */}
                      <p className={`${serifFontClass}`}>
                        {(() => {
                          const inner = message.content.match(
                            /<input_message>([\s\S]*?)<\/input_message>/,
                          )?.[1];
                          // 没有 input_message 包裹时退回原文，避免消息变成空白
                          return (inner ?? message.content).replace(
                            /^[\s\n\r]*((<[^>]+>\s*)*)?(玩家输入指令|Player Input)[:：]\s*/i,
                            "",
                          );
                        })()}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div key={index} className="mb-6 group">
                    <div className="flex items-center mb-2">
                      <div className="w-8 h-8 rounded-full overflow-hidden mr-2">
                        {character.avatar_path ? (
                          <CharacterAvatarBackground
                            avatarPath={character.avatar_path}
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-[var(--surface-2)]">
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              className="h-4 w-4 text-[var(--text-soft)]"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={1.5}
                                d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                              />
                            </svg>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center">
                        <span
                          className={`text-sm font-medium text-[var(--text)] ${serifFontClass}`}
                        >
                          {character.name}
                        </span>
                        {/*
                          「重开这一局」入口：紧贴角色名，只在最后一条回复上出现。
                          放这里而不是输入区，是因为它属于「这一局」的操作，不是发送动作；
                          真正的确认弹窗、备份下载与清空都在 page 层。
                        */}
                        {message.role === "assistant"
                          && index === messages.length - 1
                          && !isSending && (
                          <button
                            onClick={() => {
                              trackButtonClick("page", "重开这一局");
                              onRestartSession();
                            }}
                            className="ml-2 w-6 h-6 flex items-center justify-center text-[#a18d6f] hover:text-red-400 bg-[#1c1c1c] rounded-lg border border-[#333333] shadow-inner transition-all duration-300 hover:border-[#444444] hover:shadow-[0_0_8px_rgba(239,68,68,0.4)] group relative"
                            data-testid="restart-session"
                            data-tooltip={t("characterChat.restartSession")}
                            aria-label={t("characterChat.restartSession")}
                          >
                            <div className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-1 bg-[#2a261f] text-[#f4e8c1] text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap border border-[#534741]">
                              {t("characterChat.restartSession")}
                            </div>
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              width="12"
                              height="12"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M3 12a9 9 0 1 0 3-6.7" />
                              <polyline points="3 4 3 10 9 10" />
                            </svg>
                          </button>
                        )}
                        {message.role === "assistant" &&
                          shouldShowRegenerateButton(message, index) && (
                          <>
                            {/* Two-Level API/Model Configuration Selector */}
                            <div className="relative mx-2 api-dropdown-container">
                              <button
                                onClick={() => {
                                  setShowApiDropdown(!showApiDropdown);
                                  setShowModelDropdown(false);
                                }}
                                className="p-1 rounded-md transition-all duration-300 group relative text-[#8a8a8a] hover:text-[#d1a35c] flex items-center"
                              >
                                <div className="flex items-center">
                                  {getCurrentConfig()
                                    ? getConfigIcon(getCurrentConfig()!.name)
                                    : getConfigIcon("openai")}
                                  <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    className="h-2 w-2 ml-0.5"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                    strokeWidth={3}
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M19 9l-7 7-7-7"
                                    />
                                  </svg>
                                </div>
                                <div className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-1 bg-[#2a261f] text-[#f4e8c1] text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap border border-[#534741] z-50">
                                  {getCurrentConfig()?.name ||
                                      t("modelSettings.noConfigs")}
                                </div>
                              </button>

                              {/* First Level Dropdown - API Configurations */}
                              {showApiDropdown && !showModelDropdown && (
                                <div className="absolute top-full left-0 mt-1 bg-[#2a261f] border border-[#534741] rounded-md shadow-lg z-50 min-w-[160px]">
                                  {configs.length > 0 ? (
                                    configs.map((config) => (
                                      <button
                                        key={config.id}
                                        onClick={() =>
                                          handleConfigSelect(config.id)
                                        }
                                        className={`w-full text-left px-2 py-1.5 text-xs hover:bg-[#3a3632] transition-colors flex items-center justify-between ${
                                          activeConfigId === config.id
                                            ? "bg-[#3a3632] text-[#d1a35c]"
                                            : "text-[#f4e8c1]"
                                        }`}
                                      >
                                        <div className="flex items-center">
                                          <span className="mr-2.5">
                                            {getConfigIcon(config.name)}
                                          </span>
                                          <span
                                            className="truncate"
                                            title={config.name}
                                          >
                                            {config.name.length > 20
                                              ? `${config.name.substring(0, 20)}...`
                                              : config.name}
                                          </span>
                                        </div>
                                        <svg
                                          xmlns="http://www.w3.org/2000/svg"
                                          className="h-3 w-3 ml-2"
                                          fill="none"
                                          viewBox="0 0 24 24"
                                          stroke="currentColor"
                                          strokeWidth={2}
                                        >
                                          <path
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            d="M9 5l7 7-7 7"
                                          />
                                        </svg>
                                      </button>
                                    ))
                                  ) : (
                                    <div className="px-2 py-1.5 text-xs text-[#8a8a8a]">
                                      {t("common.noApisConfigured")}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Second Level Dropdown - Models within Config */}
                              {showModelDropdown && selectedConfigId && (
                                <div className="absolute top-full left-0 mt-1 bg-[#2a261f] border border-[#534741] rounded-md shadow-lg z-50 min-w-[180px]">
                                  <div className="px-2 py-1.5 text-xs text-[#8a8a8a] border-b border-[#534741] flex items-center justify-between">
                                    <button
                                      onClick={() => {
                                        setShowModelDropdown(false);
                                        setShowApiDropdown(true);
                                      }}
                                      className="flex items-center text-[#c0a480] hover:text-[#d1a35c] transition-colors"
                                    >
                                      <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        className="h-3 w-3 mr-1"
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        stroke="currentColor"
                                        strokeWidth={2}
                                      >
                                        <path
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          d="M15 19l-7-7 7-7"
                                        />
                                      </svg>
                                      {t("characterChat.back")}
                                    </button>
                                    <span>
                                      {t("characterChat.selectModel")}
                                    </span>
                                  </div>
                                  {(() => {
                                    const selectedConfig = configs.find(
                                      (c) => c.id === selectedConfigId,
                                    );
                                    if (
                                      !selectedConfig ||
                                        !selectedConfig.availableModels
                                    ) {
                                      return (
                                        <div className="px-2 py-1.5 text-xs text-[#8a8a8a] flex items-center">
                                          <svg
                                            className="animate-spin h-3 w-3 mr-2"
                                            xmlns="http://www.w3.org/2000/svg"
                                            fill="none"
                                            viewBox="0 0 24 24"
                                          >
                                            <circle
                                              className="opacity-25"
                                              cx="12"
                                              cy="12"
                                              r="10"
                                              stroke="currentColor"
                                              strokeWidth="4"
                                            ></circle>
                                            <path
                                              className="opacity-75"
                                              fill="currentColor"
                                              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                                            ></path>
                                          </svg>
                                            Loading models...
                                        </div>
                                      );
                                    }

                                    return selectedConfig.availableModels.map(
                                      (modelName) => (
                                        <button
                                          key={modelName}
                                          onClick={() =>
                                            handleModelSwitch(
                                              selectedConfigId,
                                              modelName,
                                            )
                                          }
                                          className={`w-full text-left px-2 py-1.5 text-xs hover:bg-[#3a3632] transition-colors flex items-center ${
                                            selectedConfig.model ===
                                                modelName ||
                                              (modelName === "default" &&
                                                selectedConfig.model ===
                                                  "default")
                                              ? "bg-[#3a3632] text-[#d1a35c]"
                                              : "text-[#f4e8c1]"
                                          }`}
                                        >
                                          <span className="mr-2.5">
                                            {modelName === "default"
                                              ? getConfigIcon(
                                                selectedConfig.name,
                                              )
                                              : getModelIcon(modelName)}
                                          </span>
                                          <span
                                            className="truncate"
                                            title={
                                              modelName === "default"
                                                ? t(
                                                  "characterChat.defaultModel",
                                                )
                                                : modelName
                                            }
                                          >
                                            {modelName === "default"
                                              ? t(
                                                "characterChat.defaultModel",
                                              )
                                              : modelName.length > 25
                                                ? `${modelName.substring(0, 25)}...`
                                                : modelName}
                                          </span>
                                        </button>
                                      ),
                                    );
                                  })()}
                                </div>
                              )}
                            </div>
                            <button
                              onClick={() => {
                                setActiveModes((prev) => {
                                  const newStreaming = !prev.streaming;
                                  return { ...prev, streaming: newStreaming };
                                });
                                const newStreaming = !activeModes.streaming;
                                setStreamingTarget(
                                  newStreaming ? messages.length : -1,
                                );
                                localStorage.setItem(
                                  "streamingEnabled",
                                  String(newStreaming),
                                );
                                trackButtonClick(
                                  "toggle_streaming",
                                  "流式输出切换",
                                );
                              }}
                              className={`mx-1 w-6 h-6 flex items-center justify-center bg-[#1c1c1c] rounded-lg border shadow-inner transition-all duration-300 group relative ${
                                activeModes.streaming
                                  ? "text-amber-400 hover:text-amber-300 border-amber-400/60 hover:border-amber-300/70 hover:shadow-[0_0_8px_rgba(252,211,77,0.4)]"
                                  : "text-[#a18d6f] hover:text-[#c0a480] border-[#333333] hover:border-[#444444]"
                              }`}
                              data-tooltip={
                                activeModes.streaming
                                  ? t("characterChat.disableStreaming")
                                  : t("characterChat.enableStreaming")
                              }
                            >
                              <div className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-1 bg-[#2a261f] text-[#f4e8c1] text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap border border-[#534741]">
                                {activeModes.streaming
                                  ? t("characterChat.disableStreaming")
                                  : t("characterChat.enableStreaming")}
                              </div>
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="12"
                                height="12"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth={2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                {/* Stream/Flow icon - horizontal flowing lines */}
                                <path
                                  d="M3 6h18M3 12h18M3 18h18"
                                  stroke={
                                    activeModes.streaming
                                      ? "#FFC107"
                                      : "currentColor"
                                  }
                                  strokeLinecap="round"
                                  strokeDasharray={
                                    activeModes.streaming ? "4,2" : "none"
                                  }
                                >
                                  {activeModes.streaming && (
                                    <animate
                                      attributeName="stroke-dashoffset"
                                      values="0;6"
                                      dur="1s"
                                      repeatCount="indefinite"
                                    />
                                  )}
                                </path>
                              </svg>
                            </button>
                            <button
                              onClick={() => {
                                setActiveModes((prev) => {
                                  const newFastModel = !prev.fastModel;
                                  // Store fastModel state in localStorage
                                  localStorage.setItem(
                                    "fastModelEnabled",
                                    String(newFastModel),
                                  );
                                  return { ...prev, fastModel: newFastModel };
                                });
                                trackButtonClick(
                                  "toggle_fastmodel",
                                  "快速模式切换",
                                );
                              }}
                              className={`mx-1 w-6 h-6 flex items-center justify-center bg-[#1c1c1c] rounded-lg border shadow-inner transition-all duration-300 group relative ${
                                activeModes.fastModel
                                  ? "text-blue-500 hover:text-blue-400 border-blue-500/60 hover:border-blue-400/70 hover:shadow-[0_0_8px_rgba(59,130,246,0.4)]"
                                  : "text-[#a18d6f] hover:text-[#c0a480] border-[#333333] hover:border-[#444444]"
                              }`}
                              data-tooltip={
                                activeModes.fastModel
                                  ? t("characterChat.disableFastModel")
                                  : t("characterChat.enableFastModel")
                              }
                            >
                              <div className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-1 bg-[#2a261f] text-[#f4e8c1] text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap border border-[#534741]">
                                {activeModes.fastModel
                                  ? t("characterChat.disableFastModel")
                                  : t("characterChat.enableFastModel")}
                              </div>
                              {/* Lightning bolt SVG for fastmodel, blue when active - mirrored */}
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="12"
                                height="12"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth={2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                style={{ transform: "scaleX(-1)" }}
                              >
                                <path
                                  d="M7 2L17 14h-7v8l-8-12h7z"
                                  fill={
                                    activeModes.fastModel ? "#3B82F6" : "none"
                                  }
                                  stroke={
                                    activeModes.fastModel
                                      ? "#3B82F6"
                                      : "currentColor"
                                  }
                                />
                              </svg>
                            </button>
                          </>
                        )}
                      </div>
                      <div className="flex items-center">
                        {/*
                          兄弟分支切换器：只有这条回复确实有别的版本时才出现。
                          点它只移动对话树的当前节点（page 层 switchSiblingBranch），
                          不会重新请求模型 —— 两个版本都是现成的。
                        */}
                        {message.role === "assistant" && branch && branch.total > 1 && (
                          <div
                            className="ml-1 flex items-center bg-[#1c1c1c] rounded-lg border border-[#333333] shadow-inner overflow-hidden"
                            data-testid="branch-switcher"
                            title={t("characterChat.branchSwitch")}
                          >
                            <button
                              onClick={() => {
                                if (branch.index === 0) return;
                                trackButtonClick("page", "切换到上一版");
                                onSwitchSibling(branch.siblings[branch.index - 1]);
                              }}
                              disabled={branch.index === 0}
                              className="w-5 h-6 flex items-center justify-center text-[#a18d6f] hover:text-amber-400 disabled:opacity-30 disabled:hover:text-[#a18d6f] transition-colors"
                              data-testid="branch-prev"
                              aria-label={t("characterChat.previousBranch")}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="12"
                                height="12"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <polyline points="15 18 9 12 15 6" />
                              </svg>
                            </button>
                            <span
                              className="px-1 text-[10px] leading-none text-[#a18d6f] tabular-nums select-none"
                              data-testid="branch-indicator"
                            >
                              {branch.index + 1}/{branch.total}
                            </span>
                            <button
                              onClick={() => {
                                if (branch.index >= branch.total - 1) return;
                                trackButtonClick("page", "切换到下一版");
                                onSwitchSibling(branch.siblings[branch.index + 1]);
                              }}
                              disabled={branch.index >= branch.total - 1}
                              className="w-5 h-6 flex items-center justify-center text-[#a18d6f] hover:text-amber-400 disabled:opacity-30 disabled:hover:text-[#a18d6f] transition-colors"
                              data-testid="branch-next"
                              aria-label={t("characterChat.nextBranch")}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="12"
                                height="12"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <polyline points="9 18 15 12 9 6" />
                              </svg>
                            </button>
                          </div>
                        )}
                        <button
                          onClick={() => {
                            trackButtonClick("page", "跳转到此消息");
                            onTruncate(message.id);
                          }}
                          className="ml-1 w-6 h-6 flex items-center justify-center text-[#a18d6f] hover:text-green-400 bg-[#1c1c1c] rounded-lg border border-[#333333] shadow-inner transition-all duration-300 hover:border-[#444444] hover:shadow-[0_0_8px_rgba(34,197,94,0.4)] group relative"
                          data-tooltip={t("characterChat.jumpToMessage")}
                        >
                          <div className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-1 bg-[#2a261f] text-[#f4e8c1] text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap border border-[#534741]">
                            {t("characterChat.jumpToMessage")}
                          </div>
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            width="12"
                            height="12"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M12 19V5"></path>
                            <polyline points="5 12 12 5 19 12"></polyline>
                          </svg>
                        </button>
                        <button
                          onClick={() => {
                            trackButtonClick("page", "重新生成消息");
                            onRegenerate(message.id);
                          }}
                          className={`ml-1 w-6 h-6 flex items-center justify-center text-[#a18d6f] hover:text-orange-400 bg-[#1c1c1c] rounded-lg border border-[#333333] shadow-inner transition-all duration-300 hover:border-[#444444] hover:shadow-[0_0_8px_rgba(249,115,22,0.4)] group relative ${
                            shouldShowRegenerateButton(message, index)
                              ? ""
                              : "hidden"
                          }`}
                          data-testid="regenerate-message"
                          data-tooltip={t("characterChat.regenerateMessage")}
                        >
                          <div className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-1 bg-[#2a261f] text-[#f4e8c1] text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap border border-[#534741]">
                            {t("characterChat.regenerateMessage")}
                          </div>
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            width="12"
                            height="12"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="17 1 21 5 17 9"></polyline>
                            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
                            <polyline points="7 23 3 19 7 15"></polyline>
                            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
                          </svg>
                        </button>
                      </div>
                    </div>

                    {/* 角色消息：白色气泡 + 淡粉紫描边，浅色主题下也能和背景分开 */}
                    <div className="rounded-2xl rounded-tl-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3 shadow-[var(--shadow-sm)]">
                      {/* Think Bubble - Show thinking content if available */}
                      <ThinkBubble
                        thinkingContent={message.thinkingContent || ""}
                        characterName={character.name}
                        fontClass={fontClass}
                        serifFontClass={serifFontClass}
                        t={t}
                      />

                      {/* 生成被手动停止：内容保留，但这条不是完整回复 */}
                      {message.incomplete && (
                        <div className="mb-1.5 inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                          <span aria-hidden>⏹</span>
                          <span>{t("characterChat.incomplete") || "未完成（已停止生成）"}</span>
                        </div>
                      )}

                      <ChatHtmlBubble
                        key={message.id}
                        html={message.content}
                        isLoading={
                          isSending &&
                          index === messages.length - 1 &&
                          message.content.trim() === ""
                        }
                        enableStreaming={
                          activeModes.streaming &&
                          // 真流式渲染过的消息不用再"重放"一遍打字动画，否则会
                          // 先把已经显示完的整段文字抹掉重新打一次
                          !message.liveStreamed &&
                          message.role === "assistant" &&
                          index >= streamingTarget
                        }
                        onContentChange={
                          index === messages.length - 1
                            ? () => maybeScrollToBottom()
                            : undefined
                        }
                      />
                    </div>

                    {/*
                      消息级操作条（T9）：这一条回复自己的三个动作，悬停/聚焦时才出现。
                      放在气泡下面而不是塞进已有的那一行按钮里 —— 那一行挤着「重开这一局 /
                      模型选择 / 兄弟分支 / 跳转 / 重新生成」，再把三个动作塞进去等于全书都挤在一行。
                      只读当前这条消息，不改输入区、底部控制区与发送/停止按钮。
                    */}
                    <div
                      className="mt-1 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200"
                      data-testid="message-actions"
                    >
                      <button
                        onClick={() => handleCopyMessage(message)}
                        className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] leading-none text-[var(--text-muted)] transition-colors duration-200 hover:border-[var(--accent)] hover:text-[var(--accent-strong)]"
                        data-testid="message-copy"
                        title={t("characterChat.copyMessage")}
                        aria-label={t("characterChat.copyMessage")}
                      >
                        {copiedMessageId === message.id ? (
                          <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="9" y="9" width="12" height="12" rx="2" ry="2" />
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                          </svg>
                        )}
                        <span>
                          {copiedMessageId === message.id
                            ? t("characterChat.copied")
                            : t("characterChat.copyMessage")}
                        </span>
                      </button>

                      <button
                        onClick={() => startEditingMessage(message)}
                        className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] leading-none text-[var(--text-muted)] transition-colors duration-200 hover:border-[var(--accent)] hover:text-[var(--accent-strong)]"
                        data-testid="message-edit"
                        title={t("characterChat.editMessage")}
                        aria-label={t("characterChat.editMessage")}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                        </svg>
                        <span>{t("characterChat.editMessage")}</span>
                      </button>

                      {/*
                        「在此开分支」：把这棵树的当前节点挪到这条回复的父节点，并把它的
                        用户输入回填到输入框 —— 用户改一版再发送，就长出一条新分支，
                        旧回复一个字都不动（数据层就是 worldtree 那轮做的兄弟分支能力）。
                      */}
                      <button
                        onClick={() => onBranchHere(message.id)}
                        className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] leading-none text-[var(--text-muted)] transition-colors duration-200 hover:border-[var(--accent)] hover:text-[var(--accent-strong)]"
                        data-testid="message-branch-here"
                        title={t("characterChat.branchFromHere")}
                        aria-label={t("characterChat.branchFromHere")}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="6" cy="5" r="2.2" />
                          <circle cx="18" cy="12" r="2.2" />
                          <circle cx="6" cy="19" r="2.2" />
                          <path d="M8.2 5h4.3a3 3 0 0 1 3 3v1.2" />
                          <path d="M8.2 19h4.3a3 3 0 0 0 3-3v-1.2" />
                        </svg>
                        <span>{t("characterChat.branchFromHere")}</span>
                      </button>
                    </div>
                  </div>
                );
              })}

              {isSending && (
                <div className="flex items-center space-x-2 text-[var(--text-muted)] mb-8 pb-4 pt-2 min-h-[40px]">
                  <div className="relative w-6 h-6 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full border-2 border-t-[var(--accent)] border-r-[var(--accent-2)] border-b-[var(--accent-3)] border-l-transparent animate-spin"></div>
                    <div className="absolute inset-1 rounded-full border-2 border-t-[var(--accent-2)] border-r-[var(--accent-3)] border-b-[var(--accent)] border-l-transparent animate-spin-slow"></div>
                  </div>
                  <span className={`text-sm ${serifFontClass}`}>
                    {character.name}{" "}
                    {t("characterChat.isTyping") || "is typing..."}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/*
        底部输入区。
        用户原话：「输入消息栏下面的区域（展开控制按钮所在的地方）占用面积太大」。
        所以这里不再给「按钮行」单独留一行：展开控制按钮压成图标，跟输入框、
        发送按钮并排站一行；细节全部收进按钮上方的浮层，浮层自己限高滚动，
        展开也不挤聊天区。整条底栏现在就是「输入框 + 一圈窄边距」。
      */}
      <div
        id="sl-composer"
        className={`sl-composer sticky bottom-0 bg-[var(--surface-2)] border-t border-[var(--border)] z-5 ${
          suggestedInputs.length > 0 && !isSending ? "pt-9 pb-1.5" : "pt-2 pb-1.5"
        }`}
      >
        {suggestedInputs.length > 0 && !isSending && (
          <div className="relative max-w-4xl mx-auto">
            <button
              onClick={() => setSuggestionsCollapsed(!suggestionsCollapsed)}
              className="sl-chip absolute -top-10 right-0 p-1.5 rounded-xl shadow-[var(--shadow-sm)] z-10"
              aria-label={suggestionsCollapsed ? t("characterChat.expandSuggestions") : t("characterChat.collapseSuggestions")}
            >
              {suggestionsCollapsed ? (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-4 w-4"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
                    clipRule="evenodd"
                  />
                </svg>
              ) : (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-4 w-4"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path
                    fillRule="evenodd"
                    d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z"
                    clipRule="evenodd"
                  />
                </svg>
              )}
            </button>

            <div
              className={`transition-all duration-300 ease-in-out overflow-hidden ${
                suggestionsCollapsed
                  ? "max-h-0 opacity-0 mb-0"
                  : "max-h-40 opacity-100 mb-6"
              }`}
            >
              <div className="flex flex-wrap gap-2.5">
                {suggestedInputs.map((input, index) => (
                  <button
                    key={index}
                    onClick={() => {
                      trackButtonClick("page", "建议输入");
                      onSuggestedInput(input);
                    }}
                    disabled={isSending}
                    className={`sl-chip py-1.5 px-4 text-xs ${isSending ? "opacity-50 cursor-not-allowed" : ""} ${fontClass}`}
                  >
                    {input}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        <form
          ref={composerFormRef}
          onSubmit={(event) => {
            trackFormSubmit("page", "提交表单");
            onSubmit(event);
          }}
          className="relative max-w-4xl mx-auto"
        >
          {configMissing.length > 0 && (
            <div className="mb-2 flex items-start gap-2 rounded-xl border border-[var(--border-accent)] bg-[var(--accent-soft)] px-3 py-2 text-[11px] leading-relaxed text-[var(--accent-strong)]">
              <span aria-hidden>⚠</span>
              <span>
                {(
                  t("characterChat.missingConfig") ||
                  "还没有配置：{items}。点右上角齿轮 → 模型设置 填一下就能聊了。"
                ).replace("{items}", configMissing.join(t("common.listSeparator") || "、"))}
              </span>
            </div>
          )}
          <div className="relative flex items-end gap-1.5 sm:gap-2">
            {/*
              展开控制按钮：原来它在输入框下面单独占一行（外加 20~24px 的空隙），
              现在压成一个 32px 的图标按钮，和输入框、发送按钮排在同一行。
              模式全开时右上角有小角标数字，收起态也看得出「开着几个」。
            */}
            <div ref={controlToggleRef} className="relative shrink-0">
              <button
                id="sl-control-toggle"
                type="button"
                onClick={() => {
                  setIsControlPanelExpanded(!isControlPanelExpanded);
                  trackButtonClick("page", "切换控制面板");
                }}
                aria-expanded={isControlPanelExpanded}
                aria-controls="sl-control-panel"
                aria-label={isControlPanelExpanded ? t("characterChat.collapseControls") : t("characterChat.expandControls")}
                title={isControlPanelExpanded ? t("characterChat.collapseControls") : t("characterChat.expandControls")}
                className="sl-composer-icon-btn"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`transition-transform duration-300 ${isControlPanelExpanded ? "rotate-180" : ""}`}
                >
                  <path d="M18 15l-6-6-6 6"></path>
                </svg>
                {activeModeCount > 0 && (
                  <span className="sl-composer-badge">{activeModeCount}</span>
                )}
                {/* 保住一点可发现性：旁边写个"控制"，窄屏只留图标 */}
                <span className="hidden sm:inline">{t("characterChat.controls")}</span>
              </button>
            </div>

            {/* 输入框：自动增高 + 顶部拖拽手柄 */}
            <div className="flex-grow magical-input relative group min-w-0">
              <div className="absolute -inset-0.5 bg-gradient-to-r from-[var(--accent-soft)] via-[var(--accent-2-soft)] to-[var(--accent-soft)] rounded-2xl blur opacity-0 group-hover:opacity-100 transition duration-300"></div>
              <textarea
                ref={inputRef}
                id="sl-chat-input"
                rows={1}
                value={userInput}
                onChange={(e) => setUserInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  t("characterChat.typeMessage") || "Type a message..."
                }
                data-tour="chat-input"
                className="sl-input sl-chat-textarea relative z-1 rounded-2xl text-sm transition-all duration-300"
                disabled={isSending}
              />
              {/*
                高度拖拽手柄：贴在输入框上沿，拖拽区 10px、视觉上只有一根短横线。
                移动端不渲染（CSS 里也 display:none 兜一层），自动增高上限收紧。
              */}
              <div
                id="sl-input-resizer"
                className="sl-input-resizer"
                role="separator"
                aria-orientation="horizontal"
                aria-label={t("characterChat.resizeInputAria")}
                tabIndex={0}
                data-resizing={isInputResizing ? "true" : "false"}
                title={t("characterChat.resizeInputHint")}
                onPointerDown={handleInputResizeStart}
                onPointerMove={handleInputResizeMove}
                onPointerUp={handleInputResizeEnd}
                onPointerCancel={handleInputResizeEnd}
                onDoubleClick={resetInputHeight}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  const el = inputRef.current;
                  const limits = getInputLimits();
                  if (!el || !limits) return;
                  const delta = event.key === "ArrowUp" ? 24 : -24;
                  const base = manualInputHeight ?? el.getBoundingClientRect().height;
                  const next = Math.round(
                    Math.min(Math.max(base + delta, limits.min), limits.maxManual),
                  );
                  if (next <= limits.min) {
                    resetInputHeight();
                    return;
                  }
                  setManualInputHeight(next);
                  persistInputHeight(next);
                }}
              />
            </div>

            {/* 手动定过高度时给一个一键复原的出口 */}
            {manualInputHeight !== null && (
              <button
                id="sl-input-auto-height"
                type="button"
                onClick={resetInputHeight}
                title={t("characterChat.restoreAutoHeight")}
                aria-label={t("characterChat.restoreAutoHeight")}
                className="sl-composer-icon-btn shrink-0"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7"></path>
                  <path d="M3 4v5h5"></path>
                </svg>
                <span className="hidden lg:inline">{t("characterChat.restoreAutoHeightShort")}</span>
              </button>
            )}

            {isSending ? (
              /*
               * 生成过程中这里原本只是一个转不停的圈——点不了、也中止不了请求。
               * 现在换成「停止」：abort 掉请求，已经吐出来的那部分正文留在气泡里。
               */
              <button
                type="button"
                onClick={() => {
                  trackButtonClick("page", "停止生成");
                  onStop();
                }}
                title={t("characterChat.stopGenerating") || "停止生成"}
                aria-label={t("characterChat.stopGenerating") || "停止生成"}
                className={`sl-btn py-2 px-3 sm:px-4 text-sm shrink-0 flex items-center gap-1.5 bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] hover:border-[var(--accent)] ${fontClass}`}
              >
                <span className="relative w-3.5 h-3.5 shrink-0 flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full border-2 border-t-[var(--accent)] border-r-[var(--accent-2)] border-b-[var(--accent-3)] border-l-transparent animate-spin"></span>
                  <span className="w-1.5 h-1.5 rounded-[1px] bg-[var(--text)]"></span>
                </span>
                <span className="hidden sm:inline">
                  {t("characterChat.stopGenerating") || "停止生成"}
                </span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!userInput.trim()}
                className={`sl-btn sl-btn-accent py-2 px-3 sm:px-4 text-sm shrink-0 ${
                  !userInput.trim() ? "opacity-50 cursor-not-allowed" : ""
                }`}
              >
                {t("characterChat.send") || "Send"}
              </button>
            )}
          </div>
          <div
            id="sl-control-panel"
            ref={controlPanelRef}
            className={`sl-control-panel ${isControlPanelExpanded ? "is-open" : ""}`}
            aria-hidden={!isControlPanelExpanded}
          >
            <div className="sl-control-panel-inner">
              {/* 剧情推进 */}
              <button
                type="button"
                onClick={() => {
                  trackButtonClick("page", "切换故事进度");
                  setActiveModes((prev) => ({
                    ...prev,
                    "story-progress": !prev["story-progress"],
                  }));
                }}
                className={`px-1.5 sm:px-2 md:px-4 py-1.5 text-xs rounded-full border transition-all duration-300 whitespace-nowrap min-w-fit ${
                  activeModes["story-progress"]
                    ? "bg-[#d1a35c] text-[#2a261f] border-[#d1a35c] shadow-[0_0_8px_rgba(209,163,92,0.5)]"
                    : "bg-[#2a261f] text-[#d1a35c] border-[#534741] hover:border-[#d1a35c] shadow-sm hover:shadow-md"
                }`}
              >
                <span className="flex items-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mr-1 sm:mr-1"
                  >
                    <path d="M5 12h14"></path>
                    <path d="m12 5 7 7-7 7"></path>
                  </svg>
                  <span className="text-[10px] sm:text-xs">
                    {t("characterChat.storyProgress") || "剧情推进"}
                  </span>
                </span>
              </button>

              {/* 视角设计 */}
              <button
                type="button"
                onClick={() => {
                  trackButtonClick("page", "切换视角");
                  setActiveModes((prev) => {
                    const perspective = prev["perspective"];

                    if (!perspective.active) {
                      return {
                        ...prev,
                        perspective: {
                          active: true,
                          mode: "novel",
                        },
                      };
                    }

                    if (perspective.mode === "novel") {
                      return {
                        ...prev,
                        perspective: {
                          active: true,
                          mode: "protagonist",
                        },
                      };
                    }

                    return {
                      ...prev,
                      perspective: {
                        active: false,
                        mode: "novel",
                      },
                    };
                  });
                }}
                className={`px-1.5 sm:px-2 md:px-4 py-1.5 text-xs rounded-full border transition-all duration-300 whitespace-nowrap min-w-fit ${
                  !activeModes["perspective"].active
                    ? "bg-[#2a261f] text-[#56b3b4] border-[#534741] hover:border-[#56b3b4] shadow-sm hover:shadow-md"
                    : activeModes["perspective"].mode === "novel"
                      ? "bg-[#56b3b4] text-[#2a261f] border-[#56b3b4] shadow-[0_0_8px_rgba(86,179,180,0.5)]"
                      : "bg-[#378384] text-[#2a261f] border-[#378384] shadow-[0_0_8px_rgba(55,131,132,0.5)]"
                }`}
              >
                <span className="flex items-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mr-1 sm:mr-1"
                  >
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="2" y1="12" x2="22" y2="12"></line>
                    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
                  </svg>
                  <span className="text-[10px] sm:text-xs">
                    {!activeModes["perspective"].active
                      ? t("characterChat.perspective") || "视角设计"
                      : activeModes["perspective"].mode === "novel"
                        ? t("characterChat.novelPerspective") || "小说视角"
                        : t("characterChat.protagonistPerspective") || "主角视角"}
                  </span>
                </span>
              </button>

              {/* 场景过渡 */}
              <button
                type="button"
                onClick={() => {
                  trackButtonClick("page", "切换场景设置");
                  setActiveModes((prev) => ({
                    ...prev,
                    "scene-setting": !prev["scene-setting"],
                  }));
                }}
                className={`px-1.5 sm:px-2 md:px-4 py-1.5 text-xs rounded-full border transition-all duration-300 whitespace-nowrap min-w-fit ${
                  activeModes["scene-setting"]
                    ? "bg-[#c093ff] text-[#2a261f] border-[#c093ff] shadow-[0_0_8px_rgba(192,147,255,0.5)]"
                    : "bg-[#2a261f] text-[#c093ff] border-[#534741] hover:border-[#c093ff] shadow-sm hover:shadow-md"
                }`}
              >
                <span className="flex items-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mr-1 sm:mr-1"
                  >
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                    <line x1="3" y1="9" x2="21" y2="9"></line>
                    <line x1="3" y1="15" x2="21" y2="15"></line>
                    <line x1="9" y1="3" x2="9" y2="21"></line>
                    <line x1="15" y1="3" x2="15" y2="21"></line>
                  </svg>
                  <span className="text-[10px] sm:text-xs">
                    {t("characterChat.sceneTransition")}
                  </span>
                </span>
              </button>

              {/* 用户名称 */}
              <button
                type="button"
                onClick={() => {
                  trackButtonClick("page", "设置用户名称");
                  setShowUserNameModal(true);
                }}
                className={"px-1.5 sm:px-2 md:px-4 py-1.5 text-xs rounded-full border transition-all duration-300 whitespace-nowrap min-w-fit bg-[#2a261f] text-[#f9c86d] border-[#534741] hover:border-[#f9c86d] shadow-sm hover:shadow-md"}
              >
                <span className="flex items-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mr-1 sm:mr-1"
                  >
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                    <circle cx="12" cy="7" r="4"></circle>
                  </svg>
                  <span className="text-[10px] sm:text-xs">
                    {t("characterChat.userNameSetting")}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Username Setting Modal */}
      <UserNameSettingModal
        isOpen={showUserNameModal}
        onClose={() => setShowUserNameModal(false)}
        currentDisplayName={currentDisplayName}
        onSave={handleUserNameSave}
      />

      {/*
        编辑这条回复：作用范围只有这一条消息本身（改错字、改语气），
        所以是面板自己的小弹窗，不是世界树那套节点编辑器。
        保存走 page 层的 onEditMessage —— 那条路径先生成本地正文再可选地要摘要，
        断网也能存住（见 function/dialogue/edit.ts）。
      */}
      {editing && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 sl-scrim"
            onClick={() => {
              if (!isSavingEdit) setEditing(null);
            }}
          />
          <div
            className="sl-modal relative z-10 w-full max-w-2xl p-5"
            data-testid="message-edit-dialog"
          >
            <div className="mb-3 flex items-center justify-between">
              <h4 className={`text-[var(--text)] text-base ${serifFontClass}`}>
                {t("characterChat.editMessageTitle")}
              </h4>
              <button
                onClick={() => setEditing(null)}
                className="text-[var(--text-soft)] hover:text-[var(--accent-strong)] transition-colors"
                aria-label={t("common.close")}
                disabled={isSavingEdit}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <textarea
              value={editing.draft}
              onChange={(event) =>
                setEditing((prev) => (prev ? { ...prev, draft: event.target.value } : prev))
              }
              className={`fantasy-scrollbar w-full h-64 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm leading-relaxed text-[var(--text)] focus:border-[var(--accent)] focus:outline-none ${fontClass}`}
              data-testid="message-edit-textarea"
              disabled={isSavingEdit}
            />

            <div className="mt-4 flex items-center justify-end gap-4">
              <button
                onClick={() => setEditing(null)}
                className={`text-[var(--text-soft)] hover:text-[var(--accent-strong)] transition-colors ${serifFontClass}`}
                disabled={isSavingEdit}
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={saveEditedMessage}
                className={`text-[var(--accent-strong)] hover:text-[var(--accent)] transition-colors ${serifFontClass} disabled:opacity-50`}
                disabled={isSavingEdit}
                data-testid="message-edit-save"
              >
                {isSavingEdit ? t("common.saving") || "…" : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 操作条的反馈（已忽略复制失败 / 摘要未更新 / 保存失败） */}
      <Toast
        message={toast.message}
        isVisible={toast.isVisible}
        onClose={() => setToast((prev) => ({ ...prev, isVisible: false }))}
        type={toast.type}
      />
    </div>
  );
}
