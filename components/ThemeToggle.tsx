"use client";

/**
 * 主题切换控件
 *
 * - <ThemeToggle />：太阳 / 月亮图标按钮，放在侧栏底部；点一下在浅色 / 深色之间切换。
 * - <ThemeModeSelector />：三段式（浅色 / 深色 / 跟随系统），放在设置下拉里。
 *
 * 两者都只调用 ThemeContext，不直接碰 DOM / localStorage。
 */

import { Moon, Sun, Monitor } from "lucide-react";
import { useLanguage } from "@/app/i18n";
import { useTheme, THEME_MODES, type ThemeMode } from "@/contexts/ThemeContext";

const MODE_ICON: Record<ThemeMode, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

interface ThemeToggleProps {
  /** 紧凑模式（侧栏收起时用） */
  compact?: boolean;
  className?: string;
}

/**
 * 侧栏底部的太阳 / 月亮按钮。
 * 只切 light ↔ dark；想要「跟随系统」去设置里选。
 */
export function ThemeToggle({ compact = false, className = "" }: ThemeToggleProps) {
  const { t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const label = isDark ? t("theme.switchToLight") : t("theme.switchToDark");
  const Icon = isDark ? Sun : Moon;

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        data-tour="theme-toggle"
        className={`sl-icon-btn w-8 h-8 ${className}`}
        aria-label={label}
        title={label}
      >
        <Icon size={15} strokeWidth={2} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      data-tour="theme-toggle"
      className={`focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300 py-1.5 px-2 flex items-center justify-center cursor-pointer ${className}`}
      aria-label={label}
      title={label}
    >
      <span className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
      <span className="relative flex items-center justify-center w-full z-10">
        <span className="w-6 h-6 flex items-center justify-center flex-shrink-0 text-[var(--accent-strong)] transition-transform duration-300 group-hover:scale-110">
          <Icon size={14} strokeWidth={2} />
        </span>
        <span className="ml-2 text-xs font-medium text-[var(--text-muted)] group-hover:text-[var(--text)] transition-colors duration-300 whitespace-nowrap">
          {isDark ? t("theme.light") : t("theme.dark")}
        </span>
      </span>
    </button>
  );
}

interface ThemeModeSelectorProps {
  className?: string;
}

/**
 * 设置面板里的三段式主题选择器。
 */
export function ThemeModeSelector({ className = "" }: ThemeModeSelectorProps) {
  const { t } = useLanguage();
  const { mode, setMode } = useTheme();

  return (
    <div className={`flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1 ${className}`}>
      {THEME_MODES.map((option) => {
        const Icon = MODE_ICON[option];
        const active = mode === option;
        return (
          <button
            key={option}
            type="button"
            onClick={() => setMode(option)}
            aria-pressed={active}
            className={`flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] transition-all duration-200 ${
              active
                ? "bg-[var(--surface)] text-[var(--accent-strong)] shadow-[var(--shadow-sm)]"
                : "text-[var(--text-soft)] hover:text-[var(--text-muted)]"
            }`}
          >
            <Icon size={12} strokeWidth={2} />
            <span className="whitespace-nowrap">{t(`theme.${option}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default ThemeToggle;
