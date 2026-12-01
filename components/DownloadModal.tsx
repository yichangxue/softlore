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
      color: "text-green-400",
      url: APK_URL,
    },
    {
      platform: "windows",
      icon: <Monitor size={20} />,
      color: "text-blue-400",
    },
    {
      platform: "macos",
      icon: <Apple size={20} />,
      color: "text-gray-300",
    },
    {
      platform: "ios",
      icon: <Apple size={20} />,
      color: "text-gray-300",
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
            className="absolute inset-0 backdrop-blur-sm"
            onClick={onClose}
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="relative z-10 w-full max-w-md mx-4 bg-gradient-to-br from-[#1a1a1a] via-[#1e1e1e] to-[#1a1a1a] rounded-2xl shadow-2xl border border-[#3a3a3a]/50 overflow-hidden backdrop-filter backdrop-blur-sm"
          >
            {/* Animated background */}
            <div className="absolute inset-0 bg-gradient-to-br from-amber-500/5 via-transparent to-purple-500/5 opacity-60" />

            {/* Header */}
            <div className="relative p-6 pb-4">
              <div className="flex justify-between items-start">
                <div>
                  <h3 className={`text-xl font-bold text-white mb-2 flex items-center ${titleFontClass}`}>
                    <Download className="w-5 h-5 mr-2 text-[#f8d36a]" />
                    {t("appDownload.title")}
                  </h3>
                  <p className={`text-gray-300 text-sm ${langFontClass}`}>
                    {t("appDownload.subtitle").replace("{version}", APP_VERSION)}
                  </p>
                </div>
                <button
                  onClick={onClose}
                  aria-label={t("appDownload.close")}
                  className="text-gray-400 hover:text-white transition-colors p-1 rounded-lg hover:bg-white/10"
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
                      className={`w-full flex items-center p-4 rounded-xl transition-all duration-200 border backdrop-blur-sm group ${
                        available
                          ? "bg-gradient-to-r from-gray-800/80 to-gray-700/80 hover:from-gray-700/80 hover:to-gray-600/80 border-gray-600/50 hover:border-gray-500/70 cursor-pointer"
                          : "bg-gray-800/40 border-gray-700/40 cursor-not-allowed opacity-60"
                      }`}
                    >
                      <div
                        className={`${available ? option.color : "text-gray-500"} mr-4 ${
                          available ? "group-hover:scale-110" : ""
                        } transition-transform duration-200`}
                      >
                        {option.icon}
                      </div>
                      <div className="flex-1 text-left">
                        <div className={`font-semibold flex items-center gap-2 ${available ? "text-white" : "text-gray-400"} ${langFontClass}`}>
                          {t(`appDownload.platforms.${option.platform}`)}
                          {!available && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-700/70 text-gray-300 font-normal">
                              {t("appDownload.comingSoonBadge")}
                            </span>
                          )}
                        </div>
                        <div className={`text-sm ${available ? "text-gray-400" : "text-gray-500"} ${langFontClass}`}>
                          {available
                            ? t(`appDownload.descriptions.${option.platform}`)
                            : t("appDownload.comingSoon")}
                        </div>
                      </div>
                      {available ? (
                        <Download size={16} className="text-gray-500 group-hover:text-gray-300 transition-colors" />
                      ) : (
                        <span className="text-[11px] text-gray-500">{t("appDownload.soon")}</span>
                      )}
                    </motion.button>
                  );
                })}
              </div>

              <a
                href={REPO_URL + "/releases"}
                target="_blank"
                rel="noopener noreferrer"
                className={`mt-3 flex items-center justify-center gap-2 text-xs text-gray-400 hover:text-[#f8d36a] transition-colors ${langFontClass}`}
              >
                <Github size={14} />
                {t("appDownload.viewOnGithub")}
              </a>
            </div>

            {/* Tip Section */}
            <div className="relative px-6 pb-6">
              <div className="p-4 bg-gradient-to-r from-blue-900/20 to-purple-900/20 border border-blue-500/30 rounded-xl backdrop-blur-sm">
                <p className={`text-blue-300 text-xs leading-relaxed ${langFontClass}`}>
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
