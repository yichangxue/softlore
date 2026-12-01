"use client";

/**
 * 主题上下文：light / dark / system
 *
 * 设计取舍：
 * - 主题写在 <html data-theme="light|dark">，CSS 变量按属性切换（见 app/globals.css）。
 * - 默认 **浅色**，不跟随系统（二次元少女向的浅色是主推外观）。
 * - 只有用户显式选了 system 才读 prefers-color-scheme。
 * - 持久化键名固定为 `softlore_theme`，与其他 `narratium_*` 键互不干扰。
 * - 首屏防闪烁由 app/layout.tsx 里的内联脚本负责，这里只管运行时的状态同步。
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

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "softlore_theme";
export const DEFAULT_THEME_MODE: ThemeMode = "light";
export const THEME_MODES: ThemeMode[] = ["light", "dark", "system"];

interface ThemeContextValue {
  /** 用户选择的模式（可能是 system） */
  mode: ThemeMode;
  /** 实际生效的主题 */
  theme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  /** 在 light / dark 之间切换（system 会被解析成当前实际主题再取反） */
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const isThemeMode = (value: unknown): value is ThemeMode =>
  value === "light" || value === "dark" || value === "system";

export const getSystemTheme = (): ResolvedTheme => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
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

const resolveTheme = (mode: ThemeMode): ResolvedTheme =>
  mode === "system" ? getSystemTheme() : mode;

const applyTheme = (theme: ResolvedTheme) => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [theme, setTheme] = useState<ResolvedTheme>("light");

  // 首次挂载时读 localStorage（内联脚本已经先刷过一遍 data-theme，这里只是把状态对齐）
  useEffect(() => {
    const stored = readStoredThemeMode();
    setModeState(stored);
    const resolved = resolveTheme(stored);
    setTheme(resolved);
    applyTheme(resolved);
  }, []);

  // 选了 system 时跟随系统变化
  useEffect(() => {
    if (mode !== "system" || typeof window.matchMedia !== "function") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const resolved = getSystemTheme();
      setTheme(resolved);
      applyTheme(resolved);
    };

    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    const resolved = resolveTheme(next);
    setTheme(resolved);
    applyTheme(resolved);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // 隐私模式下 localStorage 可能抛错，主题仍然在本次会话生效
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setMode(theme === "dark" ? "light" : "dark");
  }, [setMode, theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, theme, setMode, toggleTheme }),
    [mode, theme, setMode, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
