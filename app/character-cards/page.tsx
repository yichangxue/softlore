/**
 * Character Cards Page Component
 * 
 * This page serves as the main interface for managing character cards in the application.
 * Features include:
 * - Grid and carousel view modes for character cards
 * - Character import functionality
 * - Character editing capabilities
 * - Character download options
 * - Character deletion
 * - Responsive design with fantasy-themed UI
 * 
 * The page integrates with various modals for character management and
 * provides a rich user experience with animations and interactive elements.
 * 
 * Dependencies:
 * - ImportCharacterModal: For importing new characters
 * - EditCharacterModal: For editing existing character
 * - DownloadCharacterModal: For downloading character data
 * - CharacterCardGrid: For displaying characters in grid view
 * - Framer Motion: For animations
 */

"use client";

import React, { useState, useEffect, useRef } from "react";
import { useLanguage } from "@/app/i18n";
import { motion } from "framer-motion";
import ImportCharacterModal from "@/components/ImportCharacterModal";
import EditCharacterModal from "@/components/EditCharacterModal";
import DownloadCharacterModal from "@/components/DownloadCharacterModal";
import CharacterCardGrid from "@/components/CharacterCardGrid";
import CharacterCardCarousel from "@/components/CharacterCardCarousel";
import { getAllCharacters } from "@/function/character/list";
import { deleteCharacter } from "@/function/character/delete";
import { handleCharacterUpload } from "@/function/character/import";
import { ensureBuiltinCharacters } from "@/lib/builtin-characters";
import { trackButtonClick } from "@/utils/google-analytics";
import { moveToTop } from "@/function/character/move-to-top";
import { Toast } from "@/components/Toast";
import {
  fetchJsonOrNull,
  fetchWithTimeout,
  getCharacterCardSource,
} from "@/lib/config/remote-sources";

/**
 * Interface defining the structure of a character object
 */
interface Character {
  id: string;
  name: string;
  personality: string;
  scenario?: string;
  first_mes?: string;
  creatorcomment?: string;
  created_at: string;
  avatar_path?: string;
}

/**
 * Main character cards page component
 * 
 * Manages the display and interaction with character cards, including:
 * - Fetching and displaying character data
 * - Handling character operations (import, edit, delete)
 * - Managing view modes (grid/carousel)
 * - Providing loading states and empty states
 * 
 * @returns {JSX.Element} The complete character cards page interface
 */
export default function CharacterCards() {
  const { t, fontClass, serifFontClass } = useLanguage();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [currentCharacter, setCurrentCharacter] = useState<Character | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "carousel">("grid");
  const [mounted, setMounted] = useState(false);
  const [imagesLoaded, setImagesLoaded] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isDownloadingPresets, setIsDownloadingPresets] = useState(false);
  
  // ErrorToast state
  const [errorToast, setErrorToast] = useState({
    isVisible: false,
    message: "",
  });

  const showErrorToast = (message: string) => {
    setErrorToast({
      isVisible: true,
      message,
    });
  };

  const hideErrorToast = () => {
    setErrorToast({
      isVisible: false,
      message: "",
    });
  };

  useEffect(() => {
    const savedViewMode = localStorage.getItem("characterCardsViewMode");
    if (savedViewMode === "grid" || savedViewMode === "carousel") {
      setViewMode(savedViewMode);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    
    checkMobile();
    window.addEventListener("resize", checkMobile);
    
    const sakuraImg = new Image();

    sakuraImg.src = "/background_sakura.png";

    // onerror 也 resolve：素材缺失时直接退化成 CSS 渐变，页面不会卡在空白
    Promise.all([
      new Promise(resolve => { sakuraImg.onload = resolve; sakuraImg.onerror = resolve; }),
    ]).then(() => {
      setImagesLoaded(true);
    });
    
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  const fetchCharacters = async () => {
    setIsLoading(true);
    const username = localStorage.getItem("username") || "";
    const language = localStorage.getItem("language") || "zh";
    try {
      let response = await getAllCharacters(language as "zh" | "en", username);

      // 内置角色增量补卡：清单里有、本地没有的才导入，幂等（见 lib/builtin-characters.ts）。
      // 每次进来都调，但已经播齐时在函数内部先比 id 集合就返回 0，不读 IndexedDB。
      // 单独兜一层：播种失败不该把已经读到的列表拖下水，更不该让整页白屏。
      let seeded = 0;
      try {
        seeded = await ensureBuiltinCharacters();
      } catch (seedError) {
        console.warn("内置角色播种失败:", seedError);
      }
      if (seeded > 0 || !response || response.length === 0) {
        const refreshed = await getAllCharacters(language as "zh" | "en", username);
        if (refreshed) response = refreshed;
      }

      if (!response) {
        setCharacters([]);
        return;
      }

      setCharacters(response);
    } catch (err) {
      console.error("Error fetching characters:", err);
      showErrorToast(t("characterCardsPage.fetchError") || "Failed to fetch characters");
      setCharacters([]);
    } finally {
      setIsLoading(false);
    }
  };
    
  /**
   * Records that the legacy data shape has been handled.
   *
   * The upstream implementation deleted **every character card** here (and,
   * through `deleteCharacter`, its dialogue tree, world books, regex scripts
   * and avatar) to work around a field rename (`parsed_content` ->
   * `parsedContent`). That is a data-loss bug rather than a migration: the
   * flag lives in localStorage while the data lives in IndexedDB, so clearing
   * site data — or simply opening the app in another browser — drops the flag
   * and wipes the user's library on the next visit.
   *
   * The rename is now handled tolerantly where dialogue nodes are read
   * (`LocalCharacterDialogueOperations.getDialogueTreeById`), so this
   * "migration" only needs to record that it ran.
   */
  const migrateDataStructure = async () => {
    if (localStorage.getItem("characterCardsDataMigration") === "completed") {
      return;
    }

    localStorage.setItem("characterCardsDataMigration", "completed");
    console.info("Data migration: legacy parsed_content is read tolerantly; nothing deleted.");
  };
    
  const handleDeleteCharacter = async (characterId: string) => {
    setIsLoading(true);
    try {
      const response = await deleteCharacter(characterId);

      if (!response.success) {
        throw new Error(t("characterCardsPage.deleteFailed"));
      }

      fetchCharacters();
    } catch (err) {
      console.error("Error deleting character:", err);
      showErrorToast(t("characterCardsPage.deleteFailed") || "Failed to delete character");
      setIsLoading(false);
    }
  };

  const handleMoveCharToTop = async (characterId: string) => {
    setIsLoading(true);
    try {
      const response = await moveToTop(characterId);

      if (!response.success) {
        throw new Error(t("characterCardsPage.topFailed"));
      }

      fetchCharacters();
    } catch (err) {
      console.error("Error moving character to top:", err);
      showErrorToast(t("characterCardsPage.topFailed") || "Failed to move character to top");
      setIsLoading(false);
    }
  };

  const handleEditClick = (character: Character, e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentCharacter(character);
    setIsEditModalOpen(true);
  };

  const handleEditSuccess = () => {
    fetchCharacters();
    setIsEditModalOpen(false);
    setCurrentCharacter(null);
  };

  /**
   * Downloads preset character cards for first-time users or when character list is empty
   * Fetches available characters from the configured remote source (see
   * `lib/config/remote-sources`) and downloads specific preset characters.
   * With no source configured the upstream repository is gone, so this is a
   * no-op and users import cards locally instead.
   */
  const downloadPresetCharacters = async () => {
    const source = getCharacterCardSource();
    if (!source) {
      return;
    }

    setIsDownloadingPresets(true);
    try {
      const data = await fetchJsonOrNull<Array<{ name: string; download_url?: string }>>(
        source.apiUrl,
      );

      if (!Array.isArray(data)) {
        console.error(`Failed to fetch character files from ${source.apiUrl}`);
        showErrorToast(t("characterCardsPage.downloadError") || "Failed to fetch preset characters");
        return;
      }

      // Define specific preset character files to download
      const presetCharacterNames = [
        "《致炽焰以战歌》(二次元)(同人、二创).png",
        "为美好的世界献上祝福恋爱角色扮演--纯爱，同人二创(同人、二创).png",
        "在地下城寻求邂逅是否搞错了什么（拓展神明扮演）--纯爱，系统工具(玄幻、同人、二创).png",
      ];

      // Filter and find the specific preset characters
      const pngFiles = data.filter((item) => 
        item.name.endsWith(".png") && presetCharacterNames.includes(item.name),
      );

      // Download and import each preset character
      for (const file of pngFiles) {
        try {
          const fileResponse = await fetchWithTimeout(
            file.download_url || `${source.rawBaseUrl}${file.name}`,
          );
          if (!fileResponse.ok) {
            console.error(`Failed to download ${file.name}`);
            showErrorToast(`Failed to download ${file.name}`);
            continue;
          }
          
          const blob = await fileResponse.blob();
          const fileObj = new File([blob], file.name, { type: blob.type });
          
          await handleCharacterUpload(fileObj);
        } catch (error) {
          console.error(`Failed to import ${file.name}:`, error);
        }
      }

      // Refresh character list after importing
      await fetchCharacters();

    } catch (error) {
      console.error("Error downloading preset characters:", error);
    } finally {
      setIsDownloadingPresets(false);
    }
  };

  useEffect(() => {
    const initializeData = async () => {
      // First run data structure migration if needed
      await migrateDataStructure();
      // Then fetch characters
      await fetchCharacters();
    };
    
    initializeData();
  }, []);

  // Attempt the preset download at most once per mount. The previous version
  // retriggered on every `isDownloadingPresets` flip, so an unreachable source
  // produced an endless fetch + toast loop instead of a single failure.
  const presetDownloadAttemptedRef = useRef(false);
  useEffect(() => {
    if (presetDownloadAttemptedRef.current) return;
    if (isLoading || isDownloadingPresets || characters.length > 0) return;

    presetDownloadAttemptedRef.current = true;
    downloadPresetCharacters();
  }, [characters.length, isLoading, isDownloadingPresets]);

  if (!mounted) return null;

  return (
    <div className="h-full w-full overflow-hidden login-fantasy-bg relative">
      {/* 背景图只是叠层；素材缺失时下面这层渐变仍然成立 */}
      <div
        className={`absolute inset-0 z-0 transition-opacity duration-700 ${
          imagesLoaded ? "opacity-40" : "opacity-0"
        }`}
        style={{
          backgroundImage: "url('/background_sakura.png')",
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
          mixBlendMode: "multiply",
        }}
      />

      {/* 柔光球：粉 → 紫 → 薄荷，纯 CSS */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <div className="absolute -top-32 right-[10%] h-80 w-80 rounded-full bg-[var(--accent)] opacity-20 blur-3xl" />
        <div className="absolute bottom-10 left-[4%] h-72 w-72 rounded-full bg-[var(--accent-2)] opacity-20 blur-3xl" />
      </div>

      <div className="h-full w-full overflow-y-auto">
        <div className="flex flex-col items-center justify-start w-full py-8">
          <div className="w-full max-w-4xl relative z-10 px-4">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="flex justify-between items-center mb-8 pr-14 md:pr-0"
            >
              <div className="flex items-center gap-3">
                <h1 className={`text-xl sm:text-2xl font-bold text-[var(--text)] ${serifFontClass}`}>{t("sidebar.characterCards")}</h1>
                <motion.button
                  className={`hidden md:block sl-icon-btn p-1.5 sm:p-2 rounded-xl cursor-pointer ${fontClass} translate-y-[1px]`}
                  whileHover={{ scale: 1.05 }}
                  transition={{ type: "spring", stiffness: 400, damping: 10 }}
                  onClick={() => {
                    trackButtonClick("view_mode_btn", "切换视图模式");
                    const newViewMode = viewMode === "grid" ? "carousel" : "grid";
                    setViewMode(newViewMode);
                    localStorage.setItem("characterCardsViewMode", newViewMode);
                  }}
                >
                  {viewMode === "grid" ? (
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sm:w-5 sm:h-5">
                      <rect x="3" y="3" width="7" height="7"></rect>
                      <rect x="14" y="3" width="7" height="7"></rect>
                      <rect x="14" y="14" width="7" height="7"></rect>
                      <rect x="3" y="14" width="7" height="7"></rect>
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sm:w-5 sm:h-5">
                      <circle cx="12" cy="12" r="10"></circle>
                      <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"></polygon>
                    </svg>
                  )}
                </motion.button>
              </div>
              <div className="flex gap-2 sm:gap-3">
                <motion.div
                  className={`sl-btn sl-btn-accent relative overflow-hidden px-2 py-1.5 sm:px-4 sm:py-2 cursor-pointer ${fontClass}`}
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{
                    type: "spring",
                    stiffness: 400,
                    damping: 12,
                  }}
                  onClick={() => setIsImportModalOpen(true)}
                >
                  <span className="relative z-10 text-xs sm:text-base">
                    {t("characterCardsPage.importCharacter")}
                  </span>
                </motion.div>
                <motion.div
                  className={`sl-btn relative overflow-hidden px-2 py-1.5 sm:px-4 sm:py-2 cursor-pointer ${fontClass}`}
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{
                    type: "spring",
                    stiffness: 400,
                    damping: 12,
                  }}
                  onClick={() => setIsDownloadModalOpen(true)}
                >
                  <span className="relative z-10 text-xs sm:text-base">
                    {t("characterCardsPage.downloadCharacter")}
                  </span>
                </motion.div>
              </div>
            </motion.div>

            {isLoading ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex justify-center items-center h-64"
              >
                <div className="relative w-16 h-16">
                  <div className="absolute inset-0 rounded-full border-2 border-t-[var(--accent)] border-r-[var(--accent-2)] border-b-[var(--accent-3)] border-l-transparent animate-spin"></div>
                  <div className="absolute inset-2 rounded-full border-2 border-t-[var(--accent-2)] border-r-[var(--accent-3)] border-b-[var(--accent)] border-l-transparent animate-spin-slow"></div>
                  <div className={`absolute w-full text-center top-20 text-[var(--text-muted)] ${fontClass}`}>
                    {isDownloadingPresets ? t("characterCardsPage.downloadingPresets") : t("characterCardsPage.loading")}
                  </div>
                </div>
              </motion.div>
            ) : characters.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
                className="sl-card p-8 text-center"
              >
                <div className="mb-6 opacity-60">
                  <svg className="mx-auto" width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M32 0L38 20H60L42 32L48 52L32 40L16 52L22 32L4 20H26L32 0Z" fill="var(--accent)" fillOpacity="0.45" />
                  </svg>
                </div>
                <p className={`text-[var(--text)] mb-6 ${serifFontClass}`}>{t("characterCardsPage.noCharacters")}</p>
                <motion.div
                  className={`sl-btn sl-btn-accent inline-block px-5 py-2 cursor-pointer ${fontClass}`}
                  whileHover={{ scale: 1.05 }}
                  transition={{ type: "spring", stiffness: 400, damping: 10 }}
                  onClick={() => setIsImportModalOpen(true)}
                >
                  {t("characterCardsPage.importFirstCharacter")}
                </motion.div>
              </motion.div>
            ) : viewMode === "grid" || isMobile ? (
              <CharacterCardGrid
                characters={characters}
                onEditClick={handleEditClick}
                onDeleteClick={handleDeleteCharacter}
                onMoveToTopClick={handleMoveCharToTop}
                onCoverChanged={fetchCharacters}
              />
            ) : (
              <CharacterCardCarousel
                characters={characters}
                onEditClick={handleEditClick}
                onDeleteClick={handleDeleteCharacter}
              />
            )}
          </div>

          <ImportCharacterModal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            onImport={fetchCharacters}
          />
          <DownloadCharacterModal
            isOpen={isDownloadModalOpen}
            onClose={() => setIsDownloadModalOpen(false)}
            onImport={fetchCharacters}
            onRequestLocalImport={() => setIsImportModalOpen(true)}
          />
          {currentCharacter && (
            <EditCharacterModal
              isOpen={isEditModalOpen}
              onClose={() => setIsEditModalOpen(false)}
              characterId={currentCharacter.id}
              characterData={{
                name: currentCharacter.name,
                personality: currentCharacter.personality,
                scenario: currentCharacter.scenario,
                first_mes: currentCharacter.first_mes,
                creatorcomment: currentCharacter.creatorcomment,
                avatar_path: currentCharacter.avatar_path,
              }}
              onSave={handleEditSuccess}
            />
          )}
          
          <Toast
            isVisible={errorToast.isVisible}
            message={errorToast.message}
            onClose={hideErrorToast}
            type="error"
          />
        </div>
      </div>
    </div>
  );
}
