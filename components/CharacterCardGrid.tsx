/**
 * Character Card Grid Component
 * 
 * This component provides a grid layout display for character cards with the following features:
 * - Responsive grid layout (1-3 columns based on screen size)
 * - Animated card appearance with staggered loading
 * - Interactive card tilt effect with glare
 * - Quick action buttons for chat, edit, and delete
 * - Avatar display with fallback
 * - Character name and personality preview
 * 
 * The component handles:
 * - Character card rendering and layout
 * - Interactive animations and effects
 * - Action button event handling
 * - Responsive design adaptation
 * 
 * Dependencies:
 * - framer-motion: For animations
 * - react-parallax-tilt: For card tilt effect
 * - CharacterAvatarBackground: For avatar display
 * - useLanguage: For internationalization
 */

import React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import Tilt from "react-parallax-tilt";
import { useLanguage } from "@/app/i18n";
import { CharacterAvatarBackground } from "@/components/CharacterAvatarBackground";
import { trackButtonClick } from "@/utils/google-analytics";
import { buildCharacterCardExport, buildCharacterCardPng } from "@/function/character/export";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { setBlob } from "@/lib/data/local-storage";

/**
 * Interface definitions for the component's data structures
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

interface CharacterCardGridProps {
  characters: Character[];
  onEditClick: (character: Character, e: React.MouseEvent) => void;
  onDeleteClick: (characterId: string) => void;
  onMoveToTopClick: (characterId: string) => void;
  /** 封面换好之后通知父组件刷新列表。 */
  onCoverChanged?: () => void;
}

/**
 * Main grid component for displaying character cards
 * 
 * @param {CharacterCardGridProps} props - Component props
 * @returns {JSX.Element} The rendered grid of character cards
 */
const CharacterCardGrid: React.FC<CharacterCardGridProps> = ({
  characters,
  onEditClick,
  onDeleteClick,
  onMoveToTopClick,
  onCoverChanged,
}) => {
  const { t, fontClass, serifFontClass } = useLanguage();

  /**
   * 换封面：只替换头像那一份 blob，角色数据一个字不动。
   * 用户可能只是不喜欢这张脸，没必要连描述一起改。
   */
  const handleReplaceCover = async (character: Character, file: File) => {
    /*
     * 按类型 + 扩展名双重判断：某些环境（含自动化测试里 setFiles 传入的文件）
     * `file.type` 会是空字符串，只靠 MIME 判断会把正常图片挡在外面、还不给任何提示。
     */
    const looksLikeImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name);
    if (!looksLikeImage) {
      console.warn("换封面：不是图片文件", file.name, file.type);
      return;
    }
    try {
      const record = await LocalCharacterRecordOperations.getCharacterById(character.id);
      if (!record) {
        console.warn("换封面：找不到角色记录", character.id);
        return;
      }
      await setBlob(record.imagePath, file);
      onCoverChanged?.();
    } catch (error) {
      console.error("换封面失败:", error);
    }
  };

  /**
   * 导出角色卡。
   *
   * 优先 PNG（SillyTavern 直接拖进角色列表就能用，元数据在 tEXt 的 chara/ccv3 里）；
   * 拿不到立绘时退回 JSON，至少不让用户什么都拿不到。
   */
  const handleExportCharacter = async (character: Character, event: React.MouseEvent) => {
    event.stopPropagation();
    try {
      const png = await buildCharacterCardPng(character.id);
      const save = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      };

      const baseName = character.name || character.id;
      if (png) {
        save(png, `${baseName}.png`);
        return;
      }
      const exported = await buildCharacterCardExport(character.id);
      save(new Blob([exported.cardJson], { type: "application/json" }), `${baseName}.json`);
    } catch (error) {
      console.error("导出角色卡失败:", error);
    }
  };

  // 卡片右上角的快捷操作按钮：白底圆角 + 悬停樱粉
  const actionButtonClass =
    "p-2 sm:p-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-soft)] hover:text-[var(--accent-strong)] hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] shadow-[var(--shadow-sm)] transition-all duration-200";

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5, staggerChildren: 0.1 }}
      className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5"
    >
      {characters.map((character, index) => (
        <motion.div
          key={character.id}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.05 }}
          className="scale-[0.9] sm:scale-100"
        >
          <Tilt
            tiltMaxAngleX={-10}
            tiltMaxAngleY={-10}
            glareEnable={true}
            glareMaxOpacity={0.18}
            glareColor="#ffffff"
            glarePosition="all"
            glareBorderRadius="20px"
            scale={1.015}
            transitionSpeed={2000}
            className="h-full"
          >
            <div className="sl-card sl-card-hover relative h-full">
              {/* Action buttons for each card */}
              <div className="absolute top-1 right-1 sm:top-2 sm:right-2 flex space-x-0.5 sm:space-x-1 z-10">
                {/* move character to top of the screen */}
                <button
                  onClick={(e) => {e.stopPropagation(); trackButtonClick("move_to_top_character_btn", "置顶角色"); onMoveToTopClick(character.id);}}
                  className={actionButtonClass}
                  title={t("characterCardsPage.move_to_top")}
                  aria-label={t("characterCardsPage.move_to_top")}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sm:w-3.5 sm:h-3.5">
                    <path d="M3 6h18"/>
                    <path d="M12 18V8"/>
                    <path d="M8 12l4-4 4 4"/>
                  </svg>
                  {/* 用 label 包住 input：原生关联，不依赖 ref，点击即弹选择器 */}
                  <label
                    className={`${actionButtonClass} cursor-pointer`}
                    title={t("characterCardsPage.replaceCover") || "换封面"}
                    aria-label={t("characterCardsPage.replaceCover") || "换封面"}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void handleReplaceCover(character, file);
                        event.target.value = "";
                      }}
                    />
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <polyline points="21 15 16 10 5 21" />
                    </svg>
                  </label>
                </button>                <button
                  onClick={(e) => handleExportCharacter(character, e)}
                  className={actionButtonClass}
                  title={t("characterCardsPage.export") || "导出角色卡"}
                  aria-label={t("characterCardsPage.export") || "导出角色卡"}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </button>

                <button
                  onClick={(e) => {trackButtonClick("edit_character_btn", "编辑角色"); onEditClick(character, e);}}
                  className={actionButtonClass}
                  title={t("characterCardsPage.edit")}
                  aria-label={t("characterCardsPage.edit")}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sm:w-3.5 sm:h-3.5">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                  </svg>
                </button>
                <button
                  onClick={(e) => {
                    trackButtonClick("delete_character_btn", "删除角色");
                    e.stopPropagation();
                    onDeleteClick(character.id);
                  }}
                  className={actionButtonClass}
                  title={t("characterCardsPage.delete")}
                  aria-label={t("characterCardsPage.delete")}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sm:w-3.5 sm:h-3.5">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                </button>
              </div>
            
              {/* Character card content */}
              <Link
                href={`/character?id=${character.id}`}
                className="block h-full flex flex-col"
              >
                <div className="relative w-full overflow-hidden rounded-t-[1.25rem] rounded-b-lg aspect-[4/5]">
                  {character.avatar_path ? (
                    <CharacterAvatarBackground avatarPath={character.avatar_path} />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[var(--accent-soft)] via-[var(--surface-2)] to-[var(--accent-2-soft)]">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-16 w-16 sm:h-24 sm:w-24 text-[var(--text-soft)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                    </div>
                  )}
                </div>
              
                <div className="p-3 sm:p-4">
                  <h2 className={`text-sm sm:text-lg text-[var(--text)] line-clamp-1 ${serifFontClass}`}>{character.name}</h2>
                  <div className={`text-[10px] sm:text-xs text-[var(--text-soft)] mt-1 sm:mt-2 ${fontClass}`}>
                    <span className="inline-block mr-1 opacity-70">✨</span>
                    <span className="line-clamp-2">{character.personality}</span>
                  </div>
                </div>
              </Link>
            </div>
          </Tilt>
        </motion.div>
      ))}
    </motion.div>
  );
};

export default CharacterCardGrid; 
