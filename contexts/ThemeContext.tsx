"use client";

/**
 * 主题上下文：light / sakura / neutral / mint / dark / system
 *
 * 设计取舍：
 * - 主题写在 <html data-theme="light|sakura|neutral|mint|dark">，CSS 变量按属性切换
 *   （见 app/globals.css）。`system` 不是一套配色，只是"跟随系统外观"的开关。
 * - `light` 保留为默认浅色：老用户 localStorage 里存的 `light` 继续有效，不需要迁移。
 * - 默认 **浅色**，不跟随系统（二次元浅色是主推外观）；
 *   只有用户显式选了 system 才读 prefers-color-scheme。
 * - 持久化键名固定为 `softlore_theme`，与其他 `narratium_*` 键互不干扰。
 * - 首屏防闪烁由 app/layout.tsx 里的内联脚本负责，这里只管运行时的状态同步。
 *
 * 关于 context 里 `theme` 字段的语义（重要）：
 * 它返回的是 **色系**（light / dark），不是配色名。ChatHtmlBubble 用它决定 iframe 里
 * 正文的取色（`theme === "light"` 时压暗内联颜色），而 iframe 只区分亮暗两态，
 * 分不清也不该分清 sakura / neutral / mint。具体配色名走 `resolvedTheme`。
 * 这样新增主题时，既有调用方零改动、行为正确。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/** 用户可选的模式；system 表示"跟随系统外观" */
export type ThemeMode = "light" | "sakura" | "neutral" | "mint" | "dark" | "system";

/** 真正落到 <html data-theme> 上的配色名（system 已解析），CSS 里一一对应 */
export type ResolvedTheme = "light" | "sakura" | "neutral" | "mint" | "dark";

/** 亮 / 暗两态色系 */
export type ThemeScheme = "light" | "dark";

export const THEME_STORAGE_KEY = "softlore_theme";
/**
 * 默认主题。
 *
 * 用「清」（neutral）而不是浅色：它是不带性别倾向的冷调浅色，
 * 是主人点名要的那套观感，也是新用户第一眼该看到的东西。
 * 老用户的 `softlore_theme` 仍然优先，不会被这次改动影响。
 */
export const DEFAULT_THEME_MODE: ThemeMode = "neutral";

/** 可循环 / 可选的外观主题（不含 system），侧栏按钮按这个顺序轮换 */
export const THEME_MODES: ResolvedTheme[] = ["light", "sakura", "neutral", "mint", "dark"];

/** 设置面板里的完整选项（含跟随系统） */
export const THEME_MODE_OPTIONS: ThemeMode[] = [...THEME_MODES, "system"];

/** 配色名 → 色系 */
export const THEME_SCHEME: Record<ResolvedTheme, ThemeScheme> = {
  light: "light",
  sakura: "light",
  neutral: "light",
  mint: "light",
  dark: "dark",
};

/** system 落在浅色时使用的配色：保持"默认浅色"的老行为，不要偷偷换成樱 */
export const SYSTEM_LIGHT_THEME: ResolvedTheme = "light";

interface ThemeContextValue {
  /** 用户选择的模式（可能是 system） */
  mode: ThemeMode;
  /** 已解析的配色名（system 已换成实际配色） */
  resolvedTheme: ResolvedTheme;
  /** 色系：light / dark。给只需要两态的地方用（如 iframe 正文取色） */
  theme: ThemeScheme;
  scheme: ThemeScheme;
  setMode: (mode: ThemeMode) => void;
  /** 在 light / dark 两态之间切换（保留旧 API，system 会先解析成当前色系再取反） */
  toggleTheme: () => void;
  /** 按 THEME_MODES 顺序切到下一个主题 */
  cycleTheme: () => void;
  /** 下一次 cycleTheme 会切到的主题（给按钮的 title / aria-label 用） */
  nextTheme: ResolvedTheme;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const isThemeMode = (value: unknown): value is ThemeMode =>
  typeof value === "string" && (THEME_MODE_OPTIONS as string[]).includes(value);

const isResolvedTheme = (value: unknown): value is ResolvedTheme =>
  typeof value === "string" && (THEME_MODES as string[]).includes(value);

export const getSystemTheme = (): ResolvedTheme =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : SYSTEM_LIGHT_THEME;

export const resolveTheme = (mode: ThemeMode): ResolvedTheme => {
  if (mode === "system") return getSystemTheme();
  return isResolvedTheme(mode) ? mode : (DEFAULT_THEME_MODE as ResolvedTheme);
};

export const readStoredThemeMode = (): ThemeMode => {
  if (typeof window === "undefined") return DEFAULT_THEME_MODE;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(stored) ? stored : DEFAULT_THEME_MODE;
  } catch {
    return DEFAULT_THEME_MODE;
  }
};

const applyTheme = (resolved: ResolvedTheme) => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.style.colorScheme = THEME_SCHEME[resolved];
};

const nextOf = (resolved: ResolvedTheme): ResolvedTheme => {
  const index = THEME_MODES.indexOf(resolved);
  return THEME_MODES[(index + 1) % THEME_MODES.length];
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(
    DEFAULT_THEME_MODE as ResolvedTheme,
  );

  // 首次挂载时读 localStorage（内联脚本已经先刷过一遍 data-theme，这里只是把状态对齐）
  useEffect(() => {
    const stored = readStoredThemeMode();
    setModeState(stored);
    const resolved = resolveTheme(stored);
    setResolvedTheme(resolved);
    applyTheme(resolved);
  }, []);

  // 选了 system 时跟随系统变化
  useEffect(() => {
    if (mode !== "system" || typeof window.matchMedia !== "function") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const resolved = getSystemTheme();
      setResolvedTheme(resolved);
      applyTheme(resolved);
    };

    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    const resolved = resolveTheme(next);
    setResolvedTheme(resolved);
    applyTheme(resolved);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // 隐私模式下 localStorage 可能抛错，主题仍然在本次会话生效
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setMode(THEME_SCHEME[resolvedTheme] === "dark" ? "light" : "dark");
  }, [resolvedTheme, setMode]);

  const cycleTheme = useCallback(() => {
    setMode(nextOf(resolvedTheme));
  }, [resolvedTheme, setMode]);

  const value = useMemo<ThemeContextValue>(() => {
    const scheme = THEME_SCHEME[resolvedTheme];
    return {
      mode,
      resolvedTheme,
      theme: scheme,
      scheme,
      setMode,
      toggleTheme,
      cycleTheme,
      nextTheme: nextOf(resolvedTheme),
    };
  }, [mode, resolvedTheme, setMode, toggleTheme, cycleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
