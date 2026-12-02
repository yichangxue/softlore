"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useLanguage } from "@/app/i18n";
import { isUpdateAvailable, fetchLatestRelease } from "@/utils/version-compare";
import "@/app/styles/fantasy-ui.css";
import { useAuth } from "@/hooks/useAuth";
import PWAInstallButton from "./PWAInstallButton";
import { ThemeToggle } from "./ThemeToggle";

// Current app version from package.json
const CURRENT_VERSION = "1.1.9";

/**
 * 侧栏宽度可调（用户反馈「侧边栏无法调节宽度」）。
 *
 * 原来宽度写死在 className 里（w-72 = 288px），这里改成 state + localStorage：
 * 拖右边缘的手柄改宽度，刷新后还在；收起态（w-16）完全不受影响。
 * 移动端（<768px）不启用拖拽——那套是抽屉，拖宽没有意义。
 */
const SIDEBAR_WIDTH_STORAGE_KEY = "softlore_sidebar_width";
const SIDEBAR_DEFAULT_WIDTH = 288; // 与原来的 w-72 等价
const SIDEBAR_MIN_WIDTH = 180;
const SIDEBAR_MAX_WIDTH = 420;

function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

interface SidebarProps {
  isOpen: boolean;
  toggleSidebar: () => void;
  openLoginModal: () => void;
  openAccountModal?: () => void;
  openDownloadModal: () => void;
}

export default function Sidebar({ isOpen, toggleSidebar, openLoginModal, openAccountModal, openDownloadModal }: SidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isAuthenticated, logout } = useAuth();
  const [isHomeOpen, setIsHomeOpen] = useState(true);
  const [isGameOpen, setIsGameOpen] = useState(true);

  const { t, language, fontClass } = useLanguage();
  const [animationComplete, setAnimationComplete] = useState(false);
  const [isCreatorOpen, setIsCreatorOpen] = useState(true);
  const [updateInfo, setUpdateInfo] = useState<{version: string, url: string} | null>(null);
  const [hasCheckedUpdate, setHasCheckedUpdate] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);

  // 侧栏宽度（拖拽手柄）——默认 288px，即原来写死的 w-72
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const resizeDragRef = useRef<{ startX: number; startWidth: number; current: number } | null>(null);

  // 读回上次拖的宽度
  useEffect(() => {
    const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) {
      setSidebarWidth(clampSidebarWidth(saved));
    }
  }, []);

  // 移动端（<768px）不启用拖拽，保持抽屉式
  useEffect(() => {
    const checkViewport = () => setIsMobileViewport(window.innerWidth < 768);
    checkViewport();
    window.addEventListener("resize", checkViewport);
    return () => window.removeEventListener("resize", checkViewport);
  }, []);

  /*
   * 把当前宽度写给布局：`--app-sidebar-width` 现在只有一个消费者 ——
   * MainLayout 里 #app-main 的左边距（globals.css 末尾接管了原来的 md:ml-72）。
   * 收起时给 0px，和原来收起态的 md:ml-0 一致。
   */
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--app-sidebar-width",
      isOpen ? `${sidebarWidth}px` : "0px",
    );
  }, [isOpen, sidebarWidth]);

  const persistSidebarWidth = (width: number) => {
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
  };

  const handleResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    resizeDragRef.current = {
      startX: event.clientX,
      startWidth: sidebarWidth,
      current: sidebarWidth,
    };
    setIsResizing(true);
    document.documentElement.setAttribute("data-sidebar-resizing", "true");
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleResizePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current;
    if (!drag) return;
    const next = clampSidebarWidth(drag.startWidth + (event.clientX - drag.startX));
    drag.current = next;
    setSidebarWidth(next);
  };

  const finishResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current;
    if (!drag) return;
    resizeDragRef.current = null;
    setIsResizing(false);
    document.documentElement.removeAttribute("data-sidebar-resizing");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    persistSidebarWidth(drag.current);
  };

  // 双击手柄 = 回到默认宽度（顺带把存的也改回去）
  const resetSidebarWidth = () => {
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    persistSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
  };

  // 键盘也能调：手柄可聚焦，左右方向键 ±16px
  const handleResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 16 : -16;
    const next = clampSidebarWidth(sidebarWidth + delta);
    setSidebarWidth(next);
    persistSidebarWidth(next);
  };

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => setAnimationComplete(true), 50);
      return () => clearTimeout(timer);
    } else {
      setAnimationComplete(false);
    }
  }, [isOpen]);

  // Check for updates on component mount
  useEffect(() => {
    const checkForUpdates = async () => {
      if (hasCheckedUpdate) return;
      
      try {
        const latestRelease = await fetchLatestRelease();
        if (latestRelease && isUpdateAvailable(CURRENT_VERSION, latestRelease.version)) {
          setUpdateInfo(latestRelease);
        }
      } catch (error) {
        console.warn("Failed to check for updates:", error);
      } finally {
        setHasCheckedUpdate(true);
      }
    };

    // Delay the check to avoid blocking initial render
    const timer = setTimeout(checkForUpdates, 2000);
    return () => clearTimeout(timer);
  }, [hasCheckedUpdate]);

  const handleOpenAccount = () => {
    if (openAccountModal) {
      openAccountModal();
    }
  };

  const isHomeActive = pathname === "/";
  const isGameAreaActive = pathname.startsWith("/character");
  const isCreatorAreaActive = pathname.startsWith("/creator-input") || pathname.startsWith("/creator-area");

  // 逐字入场的小动画（保留原有节奏，只换配色）
  const AnimatedLabel = ({ text, delay }: { text: string; delay: number }) => (
    <span className="whitespace-nowrap block text-sm transition-colors duration-300">
      {isOpen &&
        text.split("").map((char, index) => (
          <span
            key={index}
            className="inline-block transition-all duration-300"
            style={{
              opacity: animationComplete ? 1 : 0,
              transform: animationComplete ? "translateY(0)" : "translateY(8px)",
              transitionDelay: `${delay + index * 30}ms`,
              width: char === " " ? "0.25em" : "auto",
            }}
          >
            {char}
          </span>
        ))}
    </span>
  );

  const sectionHeaderClass =
    "px-2 py-1 flex justify-between items-center text-[10px] text-[var(--text-soft)] uppercase tracking-wider font-medium transition-all duration-300 ease-in-out overflow-hidden";

  return (
    <div
      className={`sl-app-sidebar relative h-full breathing-bg magic-border text-[var(--text)] transition-all duration-300 ease-in-out flex flex-col ${isOpen ? "w-72" : "w-16"} z-50`}
      style={isOpen ? { width: `${sidebarWidth}px` } : undefined}
    >
      <div className="flex justify-between items-center h-16 py-3 px-4">
        <div className={`logo-magic-container transition-all duration-300 ease-in-out ${isOpen ? "opacity-100 max-w-[200px]" : "opacity-0 max-w-0"}`} style={{ overflow: "hidden", transitionDelay: isOpen ? "0ms" : "0ms" }}>
          <div className="flex items-center h-10">
            <div className="flex h-10 items-center">
              {/*
                素材由另一个并行任务替换，可能暂时不存在：
                用 onError 隐藏掉坏图，旁边的渐变字标始终在，所以缺图也不难看。
              */}
              {!logoBroken && (
                <img
                  src="/logo-softlore.png"
                  alt="Softlore"
                  className="h-8 w-auto max-w-[64px] object-contain"
                  onError={() => setLogoBroken(true)}
                />
              )}
              {logoBroken && (
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] text-sm font-bold text-white">
                  S
                </span>
              )}
            </div>
            <span className={"ml-2 text-lg font-cinzel font-bold tracking-wider h-10 flex items-center"} style={{ fontFamily: "var(--font-cinzel)" }}>
              <span className={"sl-grad-text font-cinzel"}>Softlore</span>
            </span>
          </div>
        </div>
        <button
          onClick={() => {
            toggleSidebar();
            localStorage.setItem("sidebarState", isOpen ? "closed" : "open");
          }}
          className={"sl-icon-btn w-8 h-8 transition-all duration-300"}
          aria-label={isOpen ? (language === "zh" ? "收起侧边栏" : "Collapse Sidebar") : (language === "zh" ? "展开侧边栏" : "Expand Sidebar")}
        >
          {isOpen ? (
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300">
              <path d="M9 18l6-6-6-6" />
            </svg>
          )}
        </button>
      </div>
      <div className="mx-2 my-1 menu-divider"></div>
      <nav className={"mt-3 flex-none px-2"}>
        <ul className="space-y-1">
          <li className="min-h-[10px]">
            <div className="mb-4">
              <div className={sectionHeaderClass} style={{ width: isOpen ? "auto" : "0", maxWidth: isOpen ? "100%" : "0", padding: isOpen ? "0.25rem 0.5rem" : "0", opacity: isOpen ? 1 : 0, whiteSpace: "nowrap", transitionDelay: isOpen ? "0ms" : "0ms" }}>
                <span>{t("sidebar.home")}</span>
                {isOpen && (
                  <button 
                    onClick={() => setIsHomeOpen(!isHomeOpen)}
                    className="w-5 h-5 flex items-center justify-center text-[var(--text-soft)] hover:text-[var(--accent-strong)] transition-colors duration-300 rounded-full"
                    aria-label={isHomeOpen ? t("sidebar.collapseHome") : t("sidebar.expandHome")}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform duration-300 ${isHomeOpen ? "rotate-180" : ""}`}>
                      <path d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                )}
              </div>
              <div className={`overflow-hidden transition-all duration-300 ${isOpen ? (isHomeOpen ? "max-h-20 opacity-100 mb-1" : "max-h-0 opacity-0 mb-0") : "max-h-20 opacity-100 mb-1"} mx-1`}>
                <div className="relative group">
                  <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
                  {!isOpen ? (
                    <Link href="/" className={`menu-item flex justify-center p-2 rounded-xl cursor-pointer transition-all duration-300 ${isHomeActive ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-hover)]"}`}>
                      <div className={`flex items-center justify-center rounded-xl transition-all duration-300 w-8 h-8 border ${isHomeActive ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-strong)] shadow-[var(--glow)]" : "bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent-strong)]"}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                          <polyline points="9 22 9 12 15 12 15 22" />
                        </svg>
                      </div>
                    </Link>
                  ) : (
                    <Link href="/" className="focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300">
                      <div className={`absolute inset-0 rounded-xl transition-opacity duration-300 ${isHomeActive ? "bg-gradient-to-br from-[var(--accent-soft)] via-[var(--accent-2-soft)] to-transparent opacity-100" : "bg-gradient-to-br from-[var(--accent-soft)] via-transparent to-transparent opacity-0 group-hover:opacity-100"}`}></div>
                      <div className="relative flex items-center p-2 w-full transition-all duration-300 z-10">
                        <div className={`w-8 h-8 flex items-center justify-center flex-shrink-0 rounded-xl border transition-all duration-300 ${isHomeActive ? "bg-[var(--surface)] border-[var(--accent)] text-[var(--accent-strong)] shadow-[var(--glow)]" : "bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent-strong)]"}`}>
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                            <polyline points="9 22 9 12 15 12 15 22" />
                          </svg>
                        </div>
                        <div className={"ml-2 transition-all duration-300 ease-in-out overflow-hidden"} style={{ transitionDelay: isOpen ? "50ms" : "0ms", opacity: isOpen ? 1 : 0 }}>
                          <span className={`block transition-colors duration-300 ${fontClass} ${isHomeActive ? "text-[var(--accent-strong)]" : "text-[var(--text-muted)] group-hover:text-[var(--accent-strong)]"}`}>
                            <AnimatedLabel text={t("sidebar.home")} delay={100} />
                          </span>
                        </div>
                      </div>
                      <div className={`absolute bottom-0 left-0 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent transition-all duration-500 ${isHomeActive ? "w-full" : "w-0 group-hover:w-full"}`}></div>
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </li>
          
          <li className="min-h-[15px]">
            <div className="mb-4">
              <div className={sectionHeaderClass} style={{ width: isOpen ? "auto" : "0", maxWidth: isOpen ? "100%" : "0", padding: isOpen ? "0.25rem 0.5rem" : "0", opacity: isOpen ? 1 : 0, whiteSpace: "nowrap", transitionDelay: isOpen ? "0ms" : "0ms" }}>
                <span>{t("sidebar.gameArea")}</span>
                {isOpen && (
                  <button 
                    onClick={() => setIsGameOpen(!isGameOpen)}
                    className="w-5 h-5 flex items-center justify-center text-[var(--text-soft)] hover:text-[var(--accent-strong)] transition-colors duration-300 rounded-full"
                    aria-label={isGameOpen ? t("sidebar.collapseCreation") : t("sidebar.expandCreation")}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform duration-300 ${isGameOpen ? "rotate-180" : ""}`}>
                      <path d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                )}
              </div>

              <div className={`overflow-hidden transition-all duration-300 ${isOpen ? (isGameOpen ? "max-h-20 opacity-100 mt-1" : "max-h-0 opacity-0 mt-0") : "max-h-20 opacity-100 mt-1"} mx-1`}>
                <div className="relative group">
                  <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-2-soft)] to-[var(--accent-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
                  {!isOpen ? (
                    <Link href="/character-cards" className={`menu-item flex justify-center p-2 rounded-xl cursor-pointer transition-all duration-300 ${isGameAreaActive ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-hover)]"}`}>
                      <div className={`flex items-center justify-center rounded-xl transition-all duration-300 w-8 h-8 border ${isGameAreaActive ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-strong)] shadow-[var(--glow)]" : "bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent-strong)]"}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300">
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                          <circle cx="12" cy="7" r="4" />
                        </svg>
                      </div>
                    </Link>
                  ) : (
                    <Link href="/character-cards" className="focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300">
                      <div className={`absolute inset-0 rounded-xl transition-opacity duration-300 ${isGameAreaActive ? "bg-gradient-to-br from-[var(--accent-2-soft)] via-[var(--accent-soft)] to-transparent opacity-100" : "bg-gradient-to-br from-[var(--accent-2-soft)] via-transparent to-transparent opacity-0 group-hover:opacity-100"}`}></div>
                      <div className="relative flex items-center p-2 w-full transition-all duration-300 z-10">
                        <div className={`w-8 h-8 flex items-center justify-center flex-shrink-0 rounded-xl border transition-all duration-300 ${isGameAreaActive ? "bg-[var(--surface)] border-[var(--accent)] text-[var(--accent-strong)] shadow-[var(--glow)]" : "bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent-strong)]"}`}>
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                          </svg>
                        </div>
                        <div className={"ml-2 transition-all duration-300 ease-in-out overflow-hidden"} style={{ transitionDelay: isOpen ? "50ms" : "0ms", opacity: isOpen ? 1 : 0 }}>
                          <span className={`block transition-colors duration-300 ${fontClass} ${isGameAreaActive ? "text-[var(--accent-strong)]" : "text-[var(--text-muted)] group-hover:text-[var(--accent-strong)]"}`}>
                            <AnimatedLabel text={t("sidebar.characterCards")} delay={200} />
                          </span>
                        </div>
                      </div>
                      <div className={`absolute bottom-0 left-0 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[var(--accent-2)] to-transparent transition-all duration-500 ${isGameAreaActive ? "w-full" : "w-0 group-hover:w-full"}`}></div>
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </li>
        </ul>
      </nav>
      <div className="relative mt-auto pt-4 px-2 mb-3 transition-all duration-300 overflow-hidden group/footer">
        <div className="sl-divider absolute top-0 left-0 right-0"></div>
        
        <div className="mb-2">
          {!isAuthenticated ? (
            <button 
              onClick={openLoginModal}
              data-tour="login-button"
              className={`focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300 ${!isOpen ? "p-2 flex justify-center" : "py-1.5 px-2 flex items-center justify-center"} cursor-pointer`}
            >
              <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
              <div className="relative flex items-center justify-center w-full transition-all duration-300 z-10">
                <div className={`${isOpen ? "w-6 h-6" : "w-8 h-8"} flex items-center justify-center flex-shrink-0 text-[var(--accent-strong)] transition-colors duration-300`}>
                  <svg xmlns="http://www.w3.org/2000/svg" width={isOpen ? "14" : "16"} height={isOpen ? "14" : "16"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                    <polyline points="10 17 15 12 10 7" />
                    <line x1="15" y1="12" x2="3" y2="12" />
                  </svg>
                </div>
                {isOpen && (
                  <div className="ml-2 transition-all duration-300 ease-in-out overflow-hidden" style={{ transitionDelay: isOpen ? "50ms" : "0ms", opacity: isOpen ? 1 : 0 }}>
                    <span className={`whitespace-nowrap block text-xs font-medium text-[var(--accent-strong)] ${fontClass}`}>
                      {isOpen && t("sidebar.nologin").split("").map((char, index) => (
                        <span 
                          key={index} 
                          className="inline-block transition-all duration-300" 
                          style={{ 
                            opacity: animationComplete ? 1 : 0,
                            transform: animationComplete ? "translateY(0)" : "translateY(8px)",
                            transitionDelay: `${250 + index * 30}ms`,
                            width: char === " " ? "0.25em" : "auto",
                          }}
                        >
                          {char}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
              </div>
              <div className="absolute bottom-0 left-0 h-[1px] bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent w-0 group-hover:w-full transition-all duration-500"></div>
            </button>
          ) : (
            <button
              onClick={handleOpenAccount}
              className={`focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300 ${!isOpen ? "p-2 flex justify-center" : "py-1.5 px-2 flex items-center justify-center"} cursor-pointer`}
            >
              <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
              <div className="relative flex items-center justify-center w-full transition-all duration-300 z-10">
                <div className={`${isOpen ? "w-6 h-6" : "w-8 h-8"} flex items-center justify-center flex-shrink-0 text-[var(--accent-strong)] transition-colors duration-300 `}>
                  <svg xmlns="http://www.w3.org/2000/svg" width={isOpen ? "14" : "16"} height={isOpen ? "14" : "16"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </div>
                {isOpen && (
                  <div className="ml-2 transition-all duration-300 ease-in-out overflow-hidden" style={{ transitionDelay: isOpen ? "50ms" : "0ms", opacity: isOpen ? 1 : 0 }}>
                    <div>
                      <span className={`whitespace-nowrap block text-xs font-medium text-[var(--accent-strong)] ${fontClass}`}>
                        {isOpen && user?.username.split("").map((char, index) => (
                          <span 
                            key={index} 
                            className="inline-block transition-all duration-300" 
                            style={{ 
                              opacity: animationComplete ? 1 : 0,
                              transform: animationComplete ? "translateY(0)" : "translateY(8px)",
                              transitionDelay: `${250 + index * 30}ms`,
                              width: char === " " ? "0.25em" : "auto",
                            }}
                          >
                            {char}
                          </span>
                        ))}
                      </span>
                    </div>
                    <div className="mt-1">
                      <span className={`whitespace-nowrap block text-xs font-medium text-[var(--accent-strong)] ${fontClass}`}>
                        {isOpen && t("sidebar.openAccount").split("").map((char, index) => (
                          <span 
                            key={index} 
                            className="inline-block transition-all duration-300" 
                            style={{ 
                              opacity: animationComplete ? 1 : 0,
                              transform: animationComplete ? "translateY(0)" : "translateY(8px)",
                              transitionDelay: `${250 + index * 30}ms`,
                              width: char === " " ? "0.25em" : "auto",
                            }}
                          >
                            {char}
                          </span>
                        ))}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              <div className="absolute bottom-0 left-0 h-[1px] bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent w-0 group-hover:w-full transition-all duration-500"></div>
            </button>
          )}
        </div>

        {/* PWA Install Button */}
        <PWAInstallButton 
          isOpen={isOpen} 
          animationComplete={animationComplete} 
          fontClass={fontClass}
          onOpenDownloadModal={openDownloadModal}
        />

        <div>
          <a 
            href="https://github.com/yichangxue/softlore"
            target="_blank"
            rel="noopener noreferrer"
            className={`focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300 ${!isOpen ? "p-2 flex justify-center" : "py-1.5 px-2 flex items-center justify-center"}`}
          >
            <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-2-soft)] opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
            <div className="relative flex items-center justify-center transition-all duration-300 z-10">
              <div className={`${isOpen ? "w-6 h-6" : "w-8 h-8"} flex items-center justify-center flex-shrink-0 text-[var(--accent-strong)] transition-colors duration-300`}>
                <svg xmlns="http://www.w3.org/2000/svg" width={isOpen ? "14" : "16"} height={isOpen ? "14" : "16"} viewBox="0 0 24 24" fill="currentColor" className="transition-transform duration-300 group-hover:scale-110">
                  <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 
                  3.438 9.8 8.205 11.387.6.113.82-.258.82-.577 
                  0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.416-4.042-1.416 
                  -.546-1.387-1.333-1.757-1.333-1.757-1.09-.745.084-.729.084-.729 
                  1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.304 
                  3.495.997.108-.776.418-1.305.76-1.605-2.665-.3-5.466-1.334-5.466-5.93 
                  0-1.31.468-2.38 1.236-3.22-.124-.303-.536-1.523.117-3.176 
                  0 0 1.008-.322 3.3 1.23a11.52 11.52 0 013.003-.404c1.018.005 2.045.138 3.003.404 
                  2.29-1.552 3.295-1.23 3.295-1.23.655 1.653.243 2.873.12 3.176 
                  .77.84 1.234 1.91 1.234 3.22 0 4.61-2.807 5.625-5.48 5.92.43.37.823 1.096.823 2.21 
                  0 1.595-.015 2.88-.015 3.27 0 .32.216.694.825.576 
                  C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                </svg>
              </div>
              {isOpen && (
                <div className="ml-2 transition-all duration-300 ease-in-out overflow-hidden" style={{ transitionDelay: isOpen ? "50ms" : "0ms", opacity: isOpen ? 1 : 0 }}>
                  <span className={`whitespace-nowrap block text-xs font-medium text-[var(--accent-strong)] ${fontClass}`}>
                    {isOpen && "Star us on GitHub".split("").map((char, index) => (
                      <span 
                        key={index} 
                        className="inline-block transition-all duration-300" 
                        style={{ 
                          opacity: animationComplete ? 1 : 0,
                          transform: animationComplete ? "translateY(0)" : "translateY(8px)",
                          transitionDelay: `${250 + index * 30}ms`,
                          width: char === " " ? "0.25em" : "auto",
                        }}
                      >
                        {char}
                      </span>
                    ))}
                  </span>
                </div>
              )}
            </div>
            <div className="absolute bottom-0 left-0 h-[1px] bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent w-0 group-hover:w-full transition-all duration-500"></div>
          </a>
        </div>

        {/* 主题切换：浅色 / 深色 */}
        <div className="mt-1">
          <ThemeToggle compact={!isOpen} />
        </div>

        {/*
          LICENSE 要求的署名：可见链接 + "Powered by Narratium.ai" 字样。
          原来的「Star us on GitHub」按钮指向的是这个已归档的上游仓库，名不副实；
          现在把 star 按钮指向本仓库，署名单独放在这里。
        */}
        {isOpen && (
          <div className="mt-2 text-center">
            <a
              href="https://github.com/Narratium/Narratium.ai"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[10px] text-[var(--text-soft)] hover:text-[var(--accent-2-strong)] transition-colors"
            >
              Powered by Narratium.ai
            </a>
          </div>
        )}

        {/* Update notification */}
        {updateInfo && (
          <div className="mt-2">
            <a 
              href={updateInfo.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`focus:outline-none group relative overflow-hidden rounded-xl w-full transition-all duration-300 ${!isOpen ? "p-2 flex justify-center" : "py-1.5 px-2 flex items-center justify-center"}`}
            >
              <div className="absolute inset-0 rounded-xl bg-[var(--accent-3)]/15 opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-0" />
              <div className="relative flex items-center justify-center transition-all duration-300 z-10">
                <div className={`${isOpen ? "w-6 h-6" : "w-8 h-8"} flex items-center justify-center flex-shrink-0 text-[var(--success)] transition-colors duration-300`}>
                  <svg xmlns="http://www.w3.org/2000/svg" width={isOpen ? "14" : "16"} height={isOpen ? "14" : "16"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                    <path d="M21 12c0 1-.6 1.8-1.5 2.1l-.3.1c-.3.1-.6.4-.6.8 0 .3.1.6.3.8l.3.3c.6.6 1 1.4 1 2.2s-.4 1.6-1 2.2c-.6.6-1.4 1-2.2 1s-1.6-.4-2.2-1l-.3-.3c-.2-.2-.5-.3-.8-.3-.4 0-.7.3-.8.6l-.1.3C12.8 20.4 12 21 11 21s-1.8-.6-2.1-1.5l-.1-.3c-.1-.3-.4-.6-.8-.6-.3 0-.6.1-.8.3l-.3.3c-.6.6-1.4 1-2.2 1s-1.6-.4-2.2-1c-.6-.6-1-1.4-1-2.2s.4-1.6 1-2.2l.3-.3c.2-.2.3-.5.3-.8 0-.4-.3-.7-.6-.8l-.3-.1C3.6 13.8 3 13 3 12s.6-1.8 1.5-2.1l.3-.1c.3-.1.6-.4.6-.8 0-.3-.1-.6-.3-.8l-.3-.3C4.2 7.3 3.8 6.5 3.8 5.7s.4-1.6 1-2.2c.6-.6 1.4-1 2.2-1s1.6.4 2.2 1l.3.3c.2.2.5.3.8.3.4 0 .7-.3.8-.6l.1-.3C11.2 3.6 12 3 13 3s1.8.6 2.1 1.5l.1.3c.1.3.4.6.8.6.3 0 .6-.1.8-.3l.3-.3c.6-.6 1.4-1 2.2-1s1.6.4 2.2 1c.6.6 1 1.4 1 2.2s-.4 1.6-1 2.2l-.3.3c-.2.2-.3.5-.3.8 0 .4.3.7.6.8l.3.1c.9.3 1.5 1.1 1.5 2.1z"/>
                    <path d="m9 12 2 2 4-4"/>
                  </svg>
                </div>
                {isOpen && (
                  <div className="ml-2 transition-all duration-300 ease-in-out overflow-hidden" style={{ transitionDelay: isOpen ? "50ms" : "0ms", opacity: isOpen ? 1 : 0 }}>
                    <span className={`whitespace-nowrap block text-xs font-medium text-[var(--success)] transition-colors duration-300 ${fontClass}`}>
                      {isOpen && t("sidebar.goToUpdate").split("").map((char, index) => (
                        <span 
                          key={index} 
                          className="inline-block transition-all duration-300" 
                          style={{ 
                            opacity: animationComplete ? 1 : 0,
                            transform: animationComplete ? "translateY(0)" : "translateY(8px)",
                            transitionDelay: `${250 + index * 30}ms`,
                            width: char === " " ? "0.25em" : "auto",
                          }}
                        >
                          {char}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            </a>
          </div>
        )}
      </div>

      {/* 拖拽手柄：只有展开态 + 桌面端才出现，收起态（w-16）保持原样 */}
      {isOpen && !isMobileViewport && (
        <div
          className="sl-sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label={
            language === "zh" ? "拖动调整侧边栏宽度（双击复位）" : "Resize sidebar (double-click to reset)"
          }
          aria-valuenow={sidebarWidth}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          tabIndex={0}
          data-resizing={isResizing ? "true" : "false"}
          title={
            language === "zh"
              ? `侧边栏宽度 ${sidebarWidth}px · 双击回到默认 ${SIDEBAR_DEFAULT_WIDTH}px`
              : `Sidebar ${sidebarWidth}px · double-click to reset`
          }
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={handleResizeKeyDown}
        />
      )}
    </div>
  );
}

