"use client";

/**
 * 主题切换控件
 *
 * - <ThemeToggle />：侧栏底部。点一下按 light → sakura → neutral → mint → dark 循环，
 *   按钮上给出当前主题的色卡 + 名字（侧栏收起时只留图标）。
 *   `system` 不在循环里：它的"下一个"取决于系统，点一下会莫名跳两格。
 * - <ThemeModeSelector />：设置下拉里的主题胶囊列表（色卡 + 图标 + 名称，可横向滚动），
 *   想显式选哪套（含跟随系统）在这里点。
 *
 * 两者都只调用 ThemeContext，不直接碰 DOM / localStorage。
 */

import { useEffect, useRef } from "react";
import { Flower2, Leaf, Monitor, Moon, Sun, Contrast, type LucideIcon } from "lucide-react";
import { useLanguage } from "@/app/i18n";
import { useTheme, THEME_MODE_OPTIONS, type ThemeMode } from "@/contexts/ThemeContext";

const MODE_ICON: Record<ThemeMode, LucideIcon> = {
  light: Sun,
  sakura: Flower2,
  neutral: Contrast,
  mint: Leaf,
  dark: Moon,
  system: Monitor,
};

interface ThemeToggleProps {
  /** 紧凑模式（侧栏收起时用） */
  compact?: boolean;
  className?: string;
}

/**
 * 侧栏底部的主题按钮：循环切换五套配色。
 * 想要「跟随系统」去设置里选。
 */
export function ThemeToggle({ compact = false, className = "" }: ThemeToggleProps) {
  const { t } = useLanguage();
  const { resolvedTheme, cycleTheme, nextTheme } = useTheme();
  const Icon = MODE_ICON[resolvedTheme];
  const currentLabel = t(`theme.${resolvedTheme}`);
  const label = `${t("theme.cycleNext")}：${t(`theme.${nextTheme}`)}`;

  if (compact) {
    return (
      <button
        type="button"
        onClick={cycleTheme}
        data-tour="theme-toggle"
        data-tone={resolvedTheme}
        className={`sl-icon-btn w-8 h-8 ${className}`}
        aria-label={`${t("theme.label")}：${currentLabel}`}
        title={label}
      >
        <Icon size={15} strokeWidth={2} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={cycleTheme}
      data-tour="theme-toggle"
      data-tone={resolvedTheme}
      className={`focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300 py-1.5 px-2 flex items-center justify-center cursor-pointer ${className}`}
      aria-label={`${t("theme.label")}：${currentLabel}`}
      title={label}
    >
      <span className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
      <span className="relative flex items-center justify-center w-full z-10 gap-2">
        <span className="relative flex h-5 w-5 items-center justify-center shrink-0">
          <span className="sl-theme-swatch absolute inset-0 rounded-full opacity-90 transition-transform duration-300 group-hover:scale-110" />
          <Icon
            size={11}
            strokeWidth={2.4}
            className="relative text-[var(--text)] drop-shadow-[0_1px_1px_rgba(255,255,255,0.5)]"
          />
        </span>
        <span className="text-xs font-medium text-[var(--text-muted)] group-hover:text-[var(--text)] transition-colors duration-300 whitespace-nowrap">
          {currentLabel}
        </span>
      </span>
    </button>
  );
}

interface ThemeModeSelectorProps {
  className?: string;
}

/**
 * 设置面板里的主题胶囊列表。窄面板里横向滚动，不换行、不挤压。
 * 打开时把当前选中的胶囊滚到可视区（深色排在最后，不滚一下会看不见选中态）。
 */
export function ThemeModeSelector({ className = "" }: ThemeModeSelectorProps) {
  const { t } = useLanguage();
  const { mode, setMode } = useTheme();
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    // block: "nearest" 防止顺手把页面滚走；不用 smooth，免得和展开动画抢帧
    activeRef.current?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [mode]);

  return (
    <div
      className={`flex items-center gap-1 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1 ${className}`}
      role="group"
      aria-label={t("theme.label")}
    >
      {THEME_MODE_OPTIONS.map((option) => {
        const Icon = MODE_ICON[option];
        const active = mode === option;
        return (
          <button
            key={option}
            ref={active ? activeRef : undefined}
            type="button"
            onClick={() => setMode(option)}
            aria-pressed={active}
            data-tone={option}
            data-theme-option={option}
            data-active={active ? "true" : "false"}
            title={t(`theme.${option}Hint`)}
            className={`flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] transition-all duration-200 ${
              active
                ? "bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-sm)]"
                : "text-[var(--text-soft)] hover:text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <span
              className={`sl-theme-swatch h-3 w-3 shrink-0 rounded-full transition-opacity duration-200 ${
                active ? "opacity-100" : "opacity-70"
              }`}
            />
            <Icon
              size={11}
              strokeWidth={2}
              className={active ? "text-[var(--accent-strong)]" : ""}
            />
            <span className="whitespace-nowrap">{t(`theme.${option}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default ThemeToggle;
