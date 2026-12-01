"use client";

import { motion, AnimatePresence } from "framer-motion";
import { Download, X, Monitor, Smartphone, Apple, Github } from "lucide-react";
import { useLanguage } from "@/app/i18n";
import { APP_VERSION } from "@/lib/version";

interface DownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** APK 的固定下载地址：始终指向最新 release 里那个固定文件名的产物。 */
const APK_URL = "https://github.com/yichangxue/softlore/releases/latest/download/softlore-debug.apk";
/**
 * Windows 桌面端（便携版 exe）。
 *
 * 桌面端不只是"套个壳"：浏览器禁止页面设置 User-Agent，而 OpenCode Go 强制要求
 * `opencode/*` 的 UA 且不给 CORS 头，所以网页端连不上它；桌面端用 Electron 的
 * webRequest 钩子补上这两样，**直连即可用**，不需要额外搭中转服务器。
 */
const DESKTOP_URL = "https://github.com/yichangxue/softlore/releases/latest/download/softlore-desktop.exe";
const REPO_URL = "https://github.com/yichangxue/softlore";

type Platform = {
  platform: "android" | "windows" | "macos" | "ios";
  icon: React.ReactNode;
  color: string;
  /** 有地址就是可以下载；没有就是"即将支持"。 */
  url?: string;
};

export default function DownloadModal({ isOpen, onClose }: DownloadModalProps) {
  const { t, fontClass: langFontClass, titleFontClass } = useLanguage();

  const downloadOptions: Platform[] = [
    {
      platform: "android",
      icon: <Smartphone size={20} />,
      color: "text-[var(--success)]",
      url: APK_URL,
    },
    {
      platform: "windows",
      icon: <Monitor size={20} />,
      color: "text-[var(--accent-2-strong)]",
      url: DESKTOP_URL,
    },
    {
      platform: "macos",
      icon: <Apple size={20} />,
      color: "text-[var(--text-soft)]",
    },
    {
      platform: "ios",
      icon: <Apple size={20} />,
      color: "text-[var(--text-soft)]",
    },
  ];

  const handlePlatformDownload = (option: Platform) => {
    if (!option.url) return; // 未支持：按钮本身是禁用的，不会走到这里
    window.open(option.url, "_blank", "noopener,noreferrer");
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 sl-scrim"
            onClick={onClose}
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="sl-panel relative z-10 w-full max-w-md mx-4 rounded-3xl shadow-[var(--shadow-lg)] border border-[var(--border)] overflow-hidden backdrop-filter backdrop-blur-sm"
          >
            {/* Animated background */}
            <div className="absolute inset-0 bg-gradient-to-br from-[var(--accent-soft)] via-transparent to-[var(--accent-2-soft)] opacity-80" />

            {/* Header */}
            <div className="relative p-6 pb-4">
              <div className="flex justify-between items-start">
                <div>
                  <h3 className={`text-xl font-bold text-[var(--text)] mb-2 flex items-center ${titleFontClass}`}>
                    <Download className="w-5 h-5 mr-2 text-[var(--accent-strong)]" />
                    {t("appDownload.title")}
                  </h3>
                  <p className={`text-[var(--text-muted)] text-sm ${langFontClass}`}>
                    {t("appDownload.subtitle").replace("{version}", APP_VERSION)}
                  </p>
                </div>
                <button
                  onClick={onClose}
                  aria-label={t("appDownload.close")}
                  className="text-[var(--text-soft)] hover:text-[var(--text)] transition-colors p-1 rounded-lg hover:bg-[var(--surface-hover)]"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Platform Options */}
            <div className="relative px-6 pb-4">
              <div className="space-y-3">
                {downloadOptions.map((option) => {
                  const available = Boolean(option.url);
                  return (
                    <motion.button
                      key={option.platform}
                      whileHover={available ? { scale: 1.02 } : undefined}
                      whileTap={available ? { scale: 0.98 } : undefined}
                      onClick={() => handlePlatformDownload(option)}
                      disabled={!available}
                      aria-disabled={!available}
                      className={`w-full flex items-center p-4 rounded-2xl transition-all duration-200 border backdrop-blur-sm group ${
                        available
                          ? "bg-[var(--surface)] hover:bg-[var(--surface-hover)] border-[var(--border)] hover:border-[var(--border-accent)] shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow)] cursor-pointer"
                          : "bg-[var(--surface-2)] border-[var(--border)] cursor-not-allowed opacity-60"
                      }`}
                    >
                      <div
                        className={`${available ? option.color : "text-[var(--text-soft)]"} mr-4 ${
                          available ? "group-hover:scale-110" : ""
                        } transition-transform duration-200`}
                      >
                        {option.icon}
                      </div>
                      <div className="flex-1 text-left">
                        <div className={`font-semibold flex items-center gap-2 ${available ? "text-[var(--text)]" : "text-[var(--text-muted)]"} ${langFontClass}`}>
                          {t(`appDownload.platforms.${option.platform}`)}
                          {!available && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--accent-2-soft)] text-[var(--accent-2-strong)] font-normal">
                              {t("appDownload.comingSoonBadge")}
                            </span>
                          )}
                        </div>
                        <div className={`text-sm ${available ? "text-[var(--text-muted)]" : "text-[var(--text-soft)]"} ${langFontClass}`}>
                          {available
                            ? t(`appDownload.descriptions.${option.platform}`)
                            : t("appDownload.comingSoon")}
                        </div>
                      </div>
                      {available ? (
                        <Download size={16} className="text-[var(--text-soft)] group-hover:text-[var(--accent-strong)] transition-colors" />
                      ) : (
                        <span className="text-[11px] text-[var(--text-soft)]">{t("appDownload.soon")}</span>
                      )}
                    </motion.button>
                  );
                })}
              </div>

              <a
                href={REPO_URL + "/releases"}
                target="_blank"
                rel="noopener noreferrer"
                className={`mt-3 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--accent-strong)] transition-colors ${langFontClass}`}
              >
                <Github size={14} />
                {t("appDownload.viewOnGithub")}
              </a>
            </div>

            {/* Tip Section */}
            <div className="relative px-6 pb-6">
              <div className="p-4 bg-[var(--accent-2-soft)] border border-[var(--border)] rounded-2xl backdrop-blur-sm">
                <p className={`text-[var(--text-muted)] text-xs leading-relaxed ${langFontClass}`}>
                  {t("appDownload.tip")}
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
