"use client";

import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  X, 
  Settings, 
  Power, 
  PowerOff, 
  Info, 
  CheckCircle, 
  AlertCircle,
  Package,
  ExternalLink,
  User,
  RefreshCw,
  Wrench,
  AlertTriangle,
  Clock,
  ChevronDown,
  Filter,
} from "lucide-react";
import { useLanguage } from "@/app/i18n";

interface PluginEntry {
  plugin: any;
  manifest: any;
  enabled: boolean;
  initialized: boolean;
  loaded: boolean;
  error?: string;
  loadTime?: Date;
}

interface PluginManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function PluginManagerModal({ isOpen, onClose }: PluginManagerModalProps) {
  const { t, fontClass } = useLanguage();
  const [plugins, setPlugins] = useState<PluginEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "enabled" | "disabled">("all");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadPlugins();
    }
  }, [isOpen]);

  const loadPlugins = async () => {
    setIsLoading(true);
    try {
      // 确保插件系统已初始化
      if (typeof window !== "undefined" && (window as any).pluginRegistry) {
        await (window as any).pluginRegistry.initialize();
        const allPlugins = (window as any).pluginRegistry.getPlugins();
        setPlugins(allPlugins);
      }
    } catch (error) {
      console.error("Failed to load plugins:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRefreshPlugins = async () => {
    setIsRefreshing(true);
    try {
      // 重新发现插件
      if (typeof window !== "undefined" && (window as any).pluginDiscovery) {
        await (window as any).pluginDiscovery.discoverPlugins();
      }
      await loadPlugins();
    } catch (error) {
      console.error("Failed to refresh plugins:", error);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleTogglePlugin = async (pluginId: string, enabled: boolean) => {
    try {
      if (typeof window !== "undefined" && (window as any).pluginRegistry) {
        if (enabled) {
          await (window as any).pluginRegistry.enablePlugin(pluginId);
        } else {
          await (window as any).pluginRegistry.disablePlugin(pluginId);
        }
        // 刷新插件列表
        await loadPlugins();
      }
    } catch (error) {
      console.error(`Failed to ${enabled ? "enable" : "disable"} plugin:`, error);
    }
  };

  const getFilteredPlugins = () => {
    switch (filter) {
    case "enabled":
      return plugins.filter(plugin => plugin.enabled);
    case "disabled":
      return plugins.filter(plugin => !plugin.enabled);
    default:
      return plugins;
    }
  };

  const getPluginStatusIcon = (plugin: PluginEntry) => {
    if (plugin.error) {
      return <AlertTriangle className="w-4 h-4 text-[var(--danger)]" />;
    }
    if (plugin.enabled) {
      return <CheckCircle className="w-4 h-4 text-[var(--success)]" />;
    }
    return <AlertCircle className="w-4 h-4 text-[var(--text-soft)]" />;
  };

  const getPluginStatusText = (plugin: PluginEntry) => {
    if (plugin.error) {
      return { text: "错误", color: "text-[var(--danger)]" };
    }
    if (plugin.enabled) {
      return { text: "已启用", color: "text-[var(--success)]" };
    }
    return { text: "已禁用", color: "text-[var(--text-soft)]" };
  };

  const filteredPlugins = getFilteredPlugins();

  // Filter options with icons and counts
  const filterOptions = [
    {
      value: "all",
      label: t("plugins.allPlugins"),
      icon: Package,
      count: plugins.length,
      color: "text-[var(--text)]",
    },
    {
      value: "enabled",
      label: t("plugins.enabled"),
      icon: CheckCircle,
      count: plugins.filter(p => p.enabled).length,
      color: "text-[var(--success)]",
    },
    {
      value: "disabled", 
      label: t("plugins.disabled"),
      icon: AlertCircle,
      count: plugins.filter(p => !p.enabled).length,
      color: "text-[var(--text-soft)]",
    },
  ];

  const currentFilter = filterOptions.find(option => option.value === filter);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* 背景遮罩 */}
          <div className="fixed inset-0 z-50 flex items-center justify-center">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 sl-scrim"
              onClick={onClose}
            />
            {/* 模态框 */}
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="sl-modal w-full max-w-3xl max-h-[85vh] overflow-hidden relative z-10"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 头部 */}
              <div className="flex items-center justify-between p-6 pb-4">
                <div className="flex items-center space-x-3">
                  <div className="p-2 bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] rounded-xl">
                    <Package className="w-5 h-5 text-[var(--text)]" />
                  </div>
                  <div>
                    <h2 className={`text-lg font-semibold text-[var(--text)] ${fontClass}`}>
                      {t("plugins.title")}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] opacity-80">
                      {t("plugins.enhancedSystem")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <motion.button
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={handleRefreshPlugins}
                    disabled={isRefreshing}
                    className="p-2 bg-[var(--accent-2-soft)] hover:bg-[var(--surface-hover)] text-[var(--text)] rounded-lg transition-all duration-200 disabled:opacity-50 group"
                    title={t("plugins.refresh")}
                  >
                    <RefreshCw className={`w-4 h-4 ${isRefreshing ? "animate-spin" : "group-hover:rotate-180"} transition-transform duration-300`} />
                  </motion.button>
                  <motion.button
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={onClose}
                    className="p-2 text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] rounded-lg transition-all duration-200"
                  >
                    <X className="w-4 h-4" />
                  </motion.button>
                </div>
              </div>

              {/* 工具栏 */}
              <div className="px-6 py-3 border-b border-[var(--border)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    {/* 优化的下拉框 */}
                    <div className="relative" ref={dropdownRef}>
                      <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                        className="flex items-center space-x-2 bg-gradient-to-r from-[var(--accent-2-soft)] to-[var(--accent-2-soft)] hover:from-[var(--accent-soft)] hover:to-[var(--accent-2-soft)] text-[var(--text)] px-4 py-2.5 rounded-xl border border-[var(--border)] hover:border-[var(--border-accent)] transition-all duration-200 group min-w-[140px]"
                      >
                        <Filter className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text)] transition-colors" />
                        <div className="flex items-center space-x-2 flex-1">
                          {currentFilter && (
                            <>
                              <currentFilter.icon className={`w-4 h-4 ${currentFilter.color}`} />
                              <span className="text-sm font-medium">{currentFilter.label}</span>
                              <span className="text-xs bg-[var(--accent-2-soft)] px-2 py-0.5 rounded-full text-[var(--text-muted)]">
                                {currentFilter.count}
                              </span>
                            </>
                          )}
                        </div>
                        <ChevronDown className={`w-4 h-4 text-[var(--text-muted)] transition-transform duration-200 ${isDropdownOpen ? "rotate-180" : ""}`} />
                      </motion.button>

                      {/* 下拉菜单 */}
                      <AnimatePresence>
                        {isDropdownOpen && (
                          <motion.div
                            initial={{ opacity: 0, y: -10, scale: 0.95 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -10, scale: 0.95 }}
                            transition={{ duration: 0.15 }}
                            className="absolute top-full left-0 mt-2 w-full bg-[var(--surface)] border border-[var(--border)] rounded-xl shadow-[var(--shadow-lg)] overflow-hidden z-20"
                          >
                            {filterOptions.map((option) => (
                              <motion.button
                                key={option.value}
                                whileHover={{ backgroundColor: "rgba(83, 71, 65, 0.2)" }}
                                onClick={() => {
                                  setFilter(option.value as "all" | "enabled" | "disabled");
                                  setIsDropdownOpen(false);
                                }}
                                className={`w-full flex items-center space-x-3 px-4 py-3 text-left transition-all duration-150 ${
                                  filter === option.value 
                                    ? "bg-[var(--accent-2-soft)] border-r-2 border-[var(--accent)]" 
                                    : "hover:bg-[var(--surface-hover)]"
                                }`}
                              >
                                <option.icon className={`w-4 h-4 ${option.color}`} />
                                <span className={`text-sm flex-1 ${
                                  filter === option.value ? "text-[var(--text)] font-medium" : "text-[var(--text-muted)]"
                                }`}>
                                  {option.label}
                                </span>
                                <span className={`text-xs px-2 py-1 rounded-full ${
                                  filter === option.value 
                                    ? "bg-[var(--accent-soft)] text-[var(--text)]" 
                                    : "bg-[var(--accent-2-soft)] text-[var(--text-muted)]"
                                }`}>
                                  {option.count}
                                </span>
                              </motion.button>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                    
                    <div className="flex items-center space-x-2 text-xs">
                      <div className="px-3 py-1.5 bg-gradient-to-r from-[var(--accent-2-soft)] to-[var(--accent-2-soft)] rounded-lg text-[var(--text-muted)] border border-[var(--border)]">
                        <span className="font-medium text-[var(--text)]">{filteredPlugins.length}</span>
                        <span className="mx-1 text-[var(--text-soft)]">/</span>
                        <span>{plugins.length}</span>
                        <span className="ml-1 text-[var(--text-muted)]">{t("plugins.items")}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2 text-xs text-[var(--text-muted)] opacity-70">
                    <span>{t("plugins.version")}</span>
                  </div>
                </div>
              </div>

              {/* 内容区域 */}
              <div className="p-6 overflow-y-auto max-h-[60vh]">
                {isLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--accent)]"></div>
                    <span className="ml-3 text-[var(--text)]">{t("plugins.loading")}</span>
                  </div>
                ) : filteredPlugins.length === 0 ? (
                  <div className="text-center py-12">
                    <Package className="w-16 h-16 text-[var(--text-soft)] mx-auto mb-4" />
                    <p className="text-[var(--text-soft)] text-lg">
                      {filter === "all" ? t("plugins.noPluginsFound") : filter === "enabled" ? t("plugins.noEnabledPlugins") : t("plugins.noDisabledPlugins")}
                    </p>
                    <p className="text-[var(--text-soft)] text-sm mt-2">
                      {t("plugins.pluginDirectory")}
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-4">
                    {filteredPlugins.map((plugin) => (
                      <motion.div
                        key={plugin.manifest.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.1 }}
                        whileHover={{ y: -2, transition: { duration: 0.2 } }}
                        className="group sl-card sl-card-hover p-5 backdrop-blur-sm"
                      >
                        <div className="flex items-start justify-between">
                          {/* 插件信息 */}
                          <div className="flex items-start space-x-4 flex-1">
                            {/* 插件图标 */}
                            <div className="w-12 h-12 bg-gradient-to-br from-[var(--accent-2-soft)] to-[var(--accent-soft)] rounded-xl flex items-center justify-center overflow-hidden group-hover:from-[var(--accent-soft)] group-hover:to-[var(--accent-2-soft)] transition-all duration-300">
                              {plugin.manifest.icon ? (
                                // Check if icon is a URL or emoji/text
                                plugin.manifest.icon.startsWith("http") || plugin.manifest.icon.startsWith("/") ? (
                                  // Special handling for dialogue-stats plugin
                                  plugin.manifest.id === "dialogue-stats" ? (
                                    // Inline SVG for dialogue-stats
                                    <svg width="24" height="24" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                                      <circle cx="16" cy="16" r="15" fill="var(--surface-2)" stroke="var(--accent-strong)" strokeWidth="1"/>
                                      <rect x="7" y="20" width="2.5" height="6" fill="var(--accent-3)"/>
                                      <rect x="11" y="17" width="2.5" height="9" fill="var(--gold)"/>
                                      <rect x="15" y="14" width="2.5" height="12" fill="var(--accent-2)"/>
                                      <rect x="19" y="11" width="2.5" height="15" fill="var(--accent)"/>
                                      <rect x="23" y="16" width="2.5" height="10" fill="var(--success)"/>
                                    </svg>
                                  ) : (
                                    // Regular image files
                                    <img
                                      src={plugin.manifest.icon}
                                      alt={plugin.manifest.name}
                                      className="w-8 h-8 rounded object-cover"
                                      onError={(e) => {
                                        console.log("Icon failed to load:", plugin.manifest.icon);
                                      }}
                                    />
                                  )
                                ) : (
                                  // Emoji or text icon
                                  <span className="text-2xl select-none">{plugin.manifest.icon}</span>
                                )
                              ) : (
                                <Package className="w-6 h-6 text-[var(--text)]" />
                              )}
                            </div>

                            {/* 插件详情 */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center space-x-2 mb-2">
                                <h3 className="font-medium text-[var(--text)] truncate">
                                  {plugin.manifest.name}
                                </h3>
                                <span className="text-xs bg-[var(--accent-2-soft)] px-2 py-1 rounded-md text-[var(--text-muted)] flex-shrink-0">
                                  v{plugin.manifest.version}
                                </span>
                                <div className="flex items-center space-x-1 flex-shrink-0">
                                  {getPluginStatusIcon(plugin)}
                                  <span className={`text-xs font-medium ${getPluginStatusText(plugin).color}`}>
                                    {getPluginStatusText(plugin).text}
                                  </span>
                                </div>
                              </div>

                              <p className="text-sm text-[var(--text-muted)] mb-3 leading-relaxed" style={{
                                display: "-webkit-box",
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: "vertical",
                                overflow: "hidden",
                              }}>
                                {plugin.manifest.description}
                              </p>

                              <div className="flex items-center space-x-3 text-xs text-[var(--text-soft)]">
                                <div className="flex items-center space-x-1">
                                  <User className="w-3 h-3" />
                                  <span>{plugin.manifest.author}</span>
                                </div>
                                <div className="flex items-center space-x-1">
                                  <Wrench className="w-3 h-3" />
                                  <span className="capitalize">{plugin.manifest.category}</span>
                                </div>
                              </div>

                              {plugin.error && (
                                <div className="mt-3 p-3 bg-[var(--surface-3)] border border-[var(--border)] rounded-lg text-[var(--danger)] text-xs">
                                  <strong>{t("plugins.error")}</strong> {plugin.error}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 操作按钮 */}
                          <div className="flex items-center space-x-2 flex-shrink-0">
                            <motion.button
                              whileHover={{ scale: 1.05 }}
                              whileTap={{ scale: 0.95 }}
                              onClick={() => handleTogglePlugin(plugin.manifest.id, !plugin.enabled)}
                              className={`flex items-center space-x-2 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                                plugin.enabled
                                  ? "bg-[var(--surface-3)] hover:bg-[var(--surface-hover)] text-[var(--danger)] border border-[var(--border)]"
                                  : "bg-[var(--accent-soft)] hover:bg-[var(--accent-2-soft)] text-[var(--accent-strong)] border border-[var(--border-accent)]"
                              }`}
                            >
                              {plugin.enabled ? (
                                <PowerOff className="w-4 h-4" />
                              ) : (
                                <Power className="w-4 h-4" />
                              )}
                              <span className="hidden sm:inline">{plugin.enabled ? t("plugins.disable") : t("plugins.enable")}</span>
                            </motion.button>

                            <motion.button
                              whileHover={{ scale: 1.05 }}
                              whileTap={{ scale: 0.95 }}
                              onClick={() => {
                                if (plugin.manifest.homepage) {
                                  window.open(plugin.manifest.homepage, "_blank");
                                }
                              }}
                              disabled={!plugin.manifest.homepage}
                              className="p-2 bg-[var(--accent-2-soft)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] rounded-lg transition-all duration-200 disabled:opacity-30 disabled:cursor-not-allowed"
                              title={t("plugins.homepage")}
                            >
                              <ExternalLink className="w-4 h-4" />
                            </motion.button>

                            <motion.button
                              whileHover={{ scale: 1.05 }}
                              whileTap={{ scale: 0.95 }}
                              className="p-2 bg-[var(--accent-2-soft)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] rounded-lg transition-all duration-200"
                              onClick={() => {
                                console.log("Plugin details:", plugin);
                              }}
                              title={t("plugins.details")}
                            >
                              <Info className="w-4 h-4" />
                            </motion.button>
                          </div>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                )}
              </div>

              {/* 底部状态栏 */}
              <div className="px-6 py-4 border-t border-[var(--border)] bg-[var(--surface-2)]">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center space-x-3 text-[var(--text-muted)]">
                    <div className="flex items-center space-x-2">
                      <div className="w-2 h-2 bg-[var(--success)] rounded-full animate-pulse"></div>
                      <span>{t("plugins.systemStatus")}</span>
                    </div>
                    <span className="text-[var(--border-strong)]">•</span>
                    <span>
                      {t("plugins.pluginStats").replace("{enabled}", plugins.filter(p => p.enabled).length.toString()).replace("{total}", plugins.length.toString())}
                    </span>
                  </div>
                  <div className="text-[var(--text-soft)]">
                    <span>v1.0.0</span>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
} 
