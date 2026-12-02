"use client";

import { useState, useEffect } from "react";
import { toast } from "react-hot-toast";
import { Reorder, useDragControls } from "framer-motion";
import { getAllPresets, getPreset, deletePreset, togglePresetEnabled, getPromptsForDisplay } from "@/function/preset/global";
import { deletePromptFromPreset, togglePromptEnabled, reorderPresetPrompts } from "@/function/preset/edit";
import { nextPromptPosition } from "@/lib/core/preset-assembler";
import { useLanguage } from "@/app/i18n";
import ImportPresetModal from "@/components/ImportPresetModal";
import CreatePresetModal from "@/components/CreatePresetModal";
import EditPresetNameModal from "@/components/EditPresetNameModal";
import CopyPresetModal from "@/components/CopyPresetModal";
import "@/app/styles/fantasy-ui.css";
import React from "react";
import EditPromptModal from "@/components/EditPromptModal";
import { Toast } from "@/components/Toast";

interface PresetEditorProps {
  onClose: () => void;
  characterName?: string;
  characterId?: string;
}

interface PresetData {
  id: string;
  name: string;
  enabled?: boolean;
  prompts: PresetPromptData[];
  created_at?: string;
  updated_at?: string;
  totalPrompts: number;
  enabledPrompts: number;
  lastUpdated: number;
}

interface PresetPromptData {
  identifier: string;
  name: string;
  system_prompt?: boolean;
  enabled?: boolean;
  marker?: boolean;
  role?: string;
  content?: string;
  injection_position?: number;
  injection_depth?: number;
  /** 注入顺序下标；从 SillyTavern 导入时即 `prompt_order` 的下标。 */
  position?: number;
  forbid_overrides?: boolean;
  contentLength: number;
}

/**
 * 拖拽排序用的一行。
 *
 * 用 `useDragControls` + 独立手柄，而不是让整张卡都能拖：卡片里有"启用/编辑/删除"
 * 三个按钮，整卡可拖会让点击和拖拽互相抢手势。
 */
function PromptOrderRow({
  value,
  children,
}: {
  value: string;
  children: React.ReactNode;
}) {
  const dragControls = useDragControls();
  return (
    <Reorder.Item
      value={value}
      as="div"
      dragListener={false}
      dragControls={dragControls}
      className="border border-[var(--border)] rounded p-2 sm:p-3 bg-[var(--surface-3)]"
      whileDrag={{ scale: 1.01, boxShadow: "0 8px 24px rgba(0,0,0,0.35)" }}
    >
      <div className="flex items-start gap-1.5 sm:gap-2">
        <button
          type="button"
          aria-label="drag to reorder"
          data-testid="preset-drag-handle"
          className="mt-0.5 w-5 h-5 sm:w-6 sm:h-6 flex-shrink-0 flex items-center justify-center text-[var(--text-soft)] hover:text-[var(--accent-strong)] cursor-grab active:cursor-grabbing touch-none rounded hover:bg-[var(--surface-hover)]"
          onPointerDown={(event) => dragControls.start(event)}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="9" cy="5" r="2" />
            <circle cx="15" cy="5" r="2" />
            <circle cx="9" cy="12" r="2" />
            <circle cx="15" cy="12" r="2" />
            <circle cx="9" cy="19" r="2" />
            <circle cx="15" cy="19" r="2" />
          </svg>
        </button>
        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </Reorder.Item>
  );
}

export default function PresetEditor({ 
  onClose, 
  characterName, 
  characterId,
}: PresetEditorProps) {
  const { t, fontClass, serifFontClass } = useLanguage();
  const [presets, setPresets] = useState<PresetData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedPreset, setSelectedPreset] = useState<PresetData | null>(null);
  const [animationComplete, setAnimationComplete] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [sortBy, setSortBy] = useState<string>("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [filterBy, setFilterBy] = useState<string>("all");
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [currentEditingPrompt, setCurrentEditingPrompt] = useState<PresetPromptData | null>(null);
  /** 弹窗模式：编辑现有条目 / 新增一条自定义条目。 */
  const [promptModalMode, setPromptModalMode] = useState<"edit" | "create">("edit");
  const [isEditNameModalOpen, setIsEditNameModalOpen] = useState(false);
  const [currentEditingPreset, setCurrentEditingPreset] = useState<PresetData | null>(null);
  const [isCopyModalOpen, setIsCopyModalOpen] = useState(false);
  const [currentCopyingPreset, setCurrentCopyingPreset] = useState<PresetData | null>(null);
  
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

  const SORT_STORAGE_KEY = `preset_sort_${characterId || "global"}`;
  const FILTER_STORAGE_KEY = `preset_filter_${characterId || "global"}`;

  const loadSortPreferences = () => {
    try {
      const stored = localStorage.getItem(SORT_STORAGE_KEY);
      if (stored) {
        const { sortBy: storedSortBy, sortOrder: storedSortOrder } = JSON.parse(stored);
        if (storedSortBy) setSortBy(storedSortBy);
        if (storedSortOrder) setSortOrder(storedSortOrder);
      } else {
        setSortBy("name");
        setSortOrder("asc");
      }
    } catch (error) {
      console.error("Failed to load sort preferences:", error);
      setSortBy("name");
      setSortOrder("asc");
    }
  };

  const loadFilterPreferences = () => {
    try {
      const stored = localStorage.getItem(FILTER_STORAGE_KEY);
      if (stored) {
        const { filterBy: storedFilterBy } = JSON.parse(stored);
        if (storedFilterBy) setFilterBy(storedFilterBy);
      } else {
        setFilterBy("all");
      }
    } catch (error) {
      console.error("Failed to load filter preferences:", error);
      setFilterBy("all");
    }
  };

  const saveSortPreferences = (newSortBy: string, newSortOrder: "asc" | "desc") => {
    try {
      const preferences = {
        sortBy: newSortBy,
        sortOrder: newSortOrder,
        timestamp: Date.now(),
      };
      localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(preferences));
    } catch (error) {
      console.error("Failed to save sort preferences:", error);
    }
  };

  const handleSortByChange = (newSortBy: string) => {
    setSortBy(newSortBy);
    saveSortPreferences(newSortBy, sortOrder);
  };

  const handleSortOrderChange = () => {
    const newSortOrder = sortOrder === "asc" ? "desc" : "asc";
    setSortOrder(newSortOrder);
    saveSortPreferences(sortBy, newSortOrder);
  };

  const handleFilterByChange = (newFilterBy: string) => {
    setFilterBy(newFilterBy);
    saveFilterPreferences(newFilterBy);
  };

  const saveFilterPreferences = (newFilterBy: string) => {
    try {
      const preferences = {
        filterBy: newFilterBy,
        timestamp: Date.now(),
      };
      localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(preferences));
    } catch (error) {
      console.error("Failed to save filter preferences:", error);
    }
  };

  useEffect(() => {
    loadSortPreferences();
    loadFilterPreferences();
    
    loadPresetData().then(async () => {
      const activatePresetId = sessionStorage.getItem("activate_preset_id");
      const activatePresetName = sessionStorage.getItem("activate_preset_name");
    
      if (activatePresetId) {
        try {
          const preset = await getPreset(activatePresetId);
          if (preset.success && preset.data) {
            await handleTogglePreset(activatePresetId, true);
            toast.success(t("preset.presetEnabledExclusiveSuccess"));
          }
        } catch (error) {
          console.error("Error activating preset by ID:", error);
        }
        sessionStorage.removeItem("activate_preset_id");
      } else if (activatePresetName) {
        try {
          const allPresets = await getAllPresets();
          if (allPresets.success && allPresets.data) {
            const matchingPresets = allPresets.data.filter(p => 
              p.name && p.name.toLowerCase().includes(activatePresetName.toLowerCase()),
            );
          
            if (matchingPresets.length > 0 && matchingPresets[0].id) {
              await handleTogglePreset(matchingPresets[0].id, true);
              toast.success(t("preset.presetEnabledExclusiveSuccess"));

              setPresets(prevPresets =>
                prevPresets.map(preset => ({
                  ...preset,
                  enabled: preset.id === matchingPresets[0].id,
                })),
              );
            } else {
              showErrorToast(`No preset found matching "${activatePresetName}"`);
            }
          }
        } catch (error) {
          console.error("Error activating preset by name:", error);
          showErrorToast("Failed to activate preset");
        }
        sessionStorage.removeItem("activate_preset_name");
      }
    });
    
    const timer = setTimeout(() => setAnimationComplete(true), 100);
    return () => clearTimeout(timer);
  }, []);

  const loadPresetData = async () => {
    setIsLoading(true);
    try {
      const result = await getAllPresets();
      
      if (result.success && result.data) {
        const formattedPresets = result.data.map((preset) => ({
          ...preset,
          id: preset.id || `preset-${Date.now()}`,
          enabled: preset.enabled !== false,
          totalPrompts: preset.prompts?.length || 0,
          enabledPrompts: preset.prompts?.filter((p:any) => p.enabled !== false).length || 0,
          lastUpdated: new Date(preset.updated_at || preset.created_at || Date.now()).getTime(),
        })) as PresetData[];
        setPresets(formattedPresets);
      } else {
        showErrorToast(t("preset.loadFailed") || "Failed to load presets");
      }
      setIsLoading(false);
      setAnimationComplete(true);
    } catch (error) {
      console.error("Error loading presets:", error);
      showErrorToast(t("preset.loadFailed") || "Failed to load presets");
      setIsLoading(false);
    }
  };

  const filterPresets = (presets: PresetData[], filterBy: string) => {
    switch (filterBy) {
    case "all":
      return presets;
    case "active":
      return presets.filter(p => p.totalPrompts > 0);
    case "empty":
      return presets.filter(p => p.totalPrompts === 0);
    default:
      return presets;
    }
  };

  const sortPresets = (presets: PresetData[], sortBy: string, sortOrder: "asc" | "desc") => {
    const sorted = [...presets].sort((a, b) => {
      let valueA: any, valueB: any;
      
      switch (sortBy) {
      case "name":
        valueA = a.name.toLowerCase();
        valueB = b.name.toLowerCase();
        break;
      case "promptCount":
        valueA = a.totalPrompts;
        valueB = b.totalPrompts;
        break;
      case "lastUpdated":
        valueA = a.lastUpdated;
        valueB = b.lastUpdated;
        break;
      default:
        valueA = a.name.toLowerCase();
        valueB = b.name.toLowerCase();
      }
      
      if (valueA < valueB) return sortOrder === "asc" ? -1 : 1;
      if (valueA > valueB) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
    
    return sorted;
  };

  const filteredPresets = filterPresets(presets, filterBy);
  const sortedPresets = sortPresets(filteredPresets, sortBy, sortOrder);

  const handleCreatePreset = async () => {
    setIsCreateModalOpen(true);
  };

  const handleDeletePreset = async (presetId: string) => {
    try {
      const result = await deletePreset(presetId);
      if (result.success) {
        setSelectedPreset(null);
        await loadPresetData();
        toast.success(t("preset.deleteSuccess"));
      } else {
        showErrorToast(t("preset.deleteFailed") || "Failed to delete preset");
      }
    } catch (error) {
      console.error("Delete preset failed:", error);
      showErrorToast(t("preset.deleteFailed") || "Failed to delete preset");
    }
  };

  const handleSelectPreset = async (presetId: string) => {
    try {
      const result = await getPreset(presetId);
      if (result.success && result.data) {
        const orderedPromptsResult = await getPromptsForDisplay(presetId);
        if (!orderedPromptsResult.success || !orderedPromptsResult.data) {
          showErrorToast(t("preset.loadDetailsFailed") || "Failed to load preset details");
          return;
        }
        const formattedPreset = {
          ...result.data,
          totalPrompts: result.data.prompts?.length || 0,
          enabledPrompts: result.data.prompts?.filter((p: any) => p.enabled !== false).length || 0,
          lastUpdated: new Date(result.data.updated_at || result.data.created_at || Date.now()).getTime(),
          enabled: result.data.enabled !== false,
          id: result.data.id,
          prompts: orderedPromptsResult.data,
        };
        setSelectedPreset(formattedPreset as PresetData);
      } else {
        showErrorToast(t("preset.loadDetailsFailed") || "Failed to load preset details");
      }
    } catch (error) {
      console.error("Load preset failed:", error);
      showErrorToast(t("preset.loadDetailsFailed") || "Failed to load preset details");
    }
  };

  const toggleRowExpansion = (presetId: string) => {
    setExpandedRows(prev => {
      const newSet = new Set(prev);
      if (newSet.has(presetId)) {
        newSet.delete(presetId);
      } else {
        newSet.add(presetId);
        if (!selectedPreset || selectedPreset.id !== presetId) {
          handleSelectPreset(presetId);
        }
      }
      return newSet;
    });
  };

  const handleDeletePrompt = async (presetId: string, promptIdentifier: string) => {
    try {
      const result = await deletePromptFromPreset(presetId, promptIdentifier);
      if (result.success) {
        await loadPresetData();
        await handleSelectPreset(presetId);
        toast.success(t("preset.deletePromptSuccess"));
      } else {
        showErrorToast(t("preset.deletePromptFailed") || "Failed to delete prompt");
      }
    } catch (error) {
      console.error("Delete prompt failed:", error);
      showErrorToast(t("preset.deletePromptFailed") || "Failed to delete prompt");
    }
  };

  const handleEditPrompt = (prompt: PresetPromptData) => {
    setPromptModalMode("edit");
    setCurrentEditingPrompt(prompt);
    setIsEditModalOpen(true);
  };

  /**
   * 新增一条自定义提示词。
   *
   * 只负责开弹窗；identifier / position / role 的缺省值由
   * `function/preset/edit.ts#addPromptToPreset` 定（单一事实来源），这里把
   * 建议的 position 传进去只是为了"新增时输入框里能看见它"。
   */
  const handleAddPrompt = () => {
    if (!selectedPreset) return;
    setPromptModalMode("create");
    setCurrentEditingPrompt(null);
    setIsEditModalOpen(true);
  };

  const handleCloseEditModal = () => {
    setIsEditModalOpen(false);
    setCurrentEditingPrompt(null);
  };

  const handleSaveEditPrompt = async () => {
    if (selectedPreset) {
      await handleSelectPreset(selectedPreset.id);
    }
  };

  const handleEditPresetName = (preset: PresetData) => {
    setCurrentEditingPreset(preset);
    setIsEditNameModalOpen(true);
  };

  const handleCloseEditNameModal = () => {
    setIsEditNameModalOpen(false);
    setCurrentEditingPreset(null);
  };

  const handleSaveEditPresetName = async () => {
    await loadPresetData();
    if (selectedPreset && currentEditingPreset && selectedPreset.id === currentEditingPreset.id) {
      await handleSelectPreset(selectedPreset.id);
    }
  };

  const handleCopyPreset = (preset: PresetData) => {
    setCurrentCopyingPreset(preset);
    setIsCopyModalOpen(true);
  };

  const handleCloseCopyModal = () => {
    setIsCopyModalOpen(false);
    setCurrentCopyingPreset(null);
  };

  const handleSaveCopyPreset = async () => {
    await loadPresetData();
  };

  const handleTogglePrompt = async (presetId: string, promptIdentifier: string, enableState: boolean) => {
    if (selectedPreset && selectedPreset.id === presetId) {
      const updatedPrompts = selectedPreset.prompts.map(p => {
        if (p.identifier === promptIdentifier) {
          return { ...p, enabled: enableState };
        }
        return p;
      });
      setSelectedPreset({
        ...selectedPreset,
        prompts: updatedPrompts,
        enabledPrompts: enableState 
          ? selectedPreset.enabledPrompts + 1 
          : selectedPreset.enabledPrompts - 1,
      });
    }
    
    setPresets(prevPresets => 
      prevPresets.map(preset => {
        if (preset.id === presetId) {
          return {
            ...preset,
            enabledPrompts: enableState 
              ? preset.enabledPrompts + 1 
              : preset.enabledPrompts - 1,
          };
        }
        return preset;
      }),
    );

    try {
      const result = await togglePromptEnabled(presetId, promptIdentifier, enableState);
      if (result.success) {
        toast.success(enableState 
          ? t("preset.promptEnabledSuccess") 
          : t("preset.promptDisabledSuccess"));
      } else {
        if (selectedPreset && selectedPreset.id === presetId) {
          const revertedPrompts = selectedPreset.prompts.map(p => {
            if (p.identifier === promptIdentifier) {
              return { ...p, enabled: !enableState };
            }
            return p;
          });
          setSelectedPreset({
            ...selectedPreset,
            prompts: revertedPrompts,
            enabledPrompts: enableState 
              ? selectedPreset.enabledPrompts - 1 
              : selectedPreset.enabledPrompts + 1,
          });
        }
        
        setPresets(prevPresets => 
          prevPresets.map(preset => {
            if (preset.id === presetId) {
              return {
                ...preset,
                enabledPrompts: enableState 
                  ? preset.enabledPrompts - 1 
                  : preset.enabledPrompts + 1,
              };
            }
            return preset;
          }),
        );
        
        showErrorToast(t("preset.togglePromptFailed") || "Failed to toggle prompt");
      }
    } catch (error) {
      if (selectedPreset && selectedPreset.id === presetId) {
        const revertedPrompts = selectedPreset.prompts.map(p => {
          if (p.identifier === promptIdentifier) {
            return { ...p, enabled: !enableState };
          }
          return p;
        });
        setSelectedPreset({
          ...selectedPreset,
          prompts: revertedPrompts,
          enabledPrompts: enableState 
            ? selectedPreset.enabledPrompts - 1 
            : selectedPreset.enabledPrompts + 1,
        });
      }
      
      setPresets(prevPresets => 
        prevPresets.map(preset => {
          if (preset.id === presetId) {
            return {
              ...preset,
              enabledPrompts: enableState 
                ? preset.enabledPrompts - 1 
                : preset.enabledPrompts + 1,
            };
          }
          return preset;
        }),
      );
      
      console.error("Toggle prompt failed:", error);
      showErrorToast(t("preset.togglePromptFailed") || "Failed to toggle prompt");
    }
  };

  /**
   * 拖拽后的顺序落库。
   *
   * 先改本地状态（界面立刻跟手），再写库；写失败就重新拉一遍，别让界面显示
   * 一个其实没存下去的顺序。
   */
  const handleReorderPrompts = async (nextIdentifiers: string[]) => {
    if (!selectedPreset) return;

    const byIdentifier = new Map(selectedPreset.prompts.map(prompt => [prompt.identifier, prompt]));
    const reordered = nextIdentifiers
      .map(identifier => byIdentifier.get(identifier))
      .filter((prompt): prompt is PresetPromptData => Boolean(prompt));

    if (reordered.length !== selectedPreset.prompts.length) {
      await handleSelectPreset(selectedPreset.id);
      return;
    }

    setSelectedPreset({
      ...selectedPreset,
      prompts: reordered.map((prompt, index) => ({ ...prompt, position: index })),
    });

    const result = await reorderPresetPrompts(selectedPreset.id, nextIdentifiers);
    if (!result.success) {
      showErrorToast(t("preset.reorderFailed") || "保存排序失败，已恢复原顺序");
      await handleSelectPreset(selectedPreset.id);
    }
  };

  const handleTogglePreset = async (presetId: string, enableState: boolean) => {
    setPresets(prevPresets => 
      prevPresets.map(preset => {
        if (preset.id === presetId) {
          return {
            ...preset,
            enabled: enableState,
          };
        } else if (enableState) {
          return {
            ...preset,
            enabled: false,
          };
        }
        return preset;
      }),
    );

    if (selectedPreset) {
      if (selectedPreset.id === presetId) {
        setSelectedPreset({
          ...selectedPreset,
          enabled: enableState,
        });
      } else if (enableState) {
        setSelectedPreset({
          ...selectedPreset,
          enabled: false,
        });
      }
    }

    try {
      const result = await togglePresetEnabled(presetId, enableState);
      if (result.success) {
        if (enableState) {
          const enabledCount = presets.filter(p => p.enabled !== false && p.id !== presetId).length;
          if (enabledCount > 0) {
            toast.success(t("preset.presetEnabledExclusiveSuccess"));
          } else {
            toast.success(t("preset.presetEnabledSuccess"));
          }
        } else {
          toast.success(t("preset.presetDisabledSuccess"));
        }
      } else {
        setPresets(prevPresets => 
          prevPresets.map(preset => {
            if (preset.id === presetId) {
              return {
                ...preset,
                enabled: !enableState,
              };
            } else if (enableState) {
              const originalPreset = presets.find(p => p.id === preset.id);
              return {
                ...preset,
                enabled: originalPreset?.enabled !== false,
              };
            }
            return preset;
          }),
        );
        
        if (selectedPreset) {
          if (selectedPreset.id === presetId) {
            setSelectedPreset({
              ...selectedPreset,
              enabled: !enableState,
            });
          } else if (enableState) {
            const originalSelectedPreset = presets.find(p => p.id === selectedPreset.id);
            setSelectedPreset({
              ...selectedPreset,
              enabled: originalSelectedPreset?.enabled !== false,
            });
          }
        }
        
        showErrorToast(t("preset.togglePresetFailed") || "Failed to toggle preset");
      }
    } catch (error) {
      setPresets(prevPresets => 
        prevPresets.map(preset => {
          if (preset.id === presetId) {
            return {
              ...preset,
              enabled: !enableState,
            };
          } else if (enableState) {
            const originalPreset = presets.find(p => p.id === preset.id);
            return {
              ...preset,
              enabled: originalPreset?.enabled !== false,
            };
          }
          return preset;
        }),
      );
      
      if (selectedPreset) {
        if (selectedPreset.id === presetId) {
          setSelectedPreset({
            ...selectedPreset,
            enabled: !enableState,
          });
        } else if (enableState) {
          const originalSelectedPreset = presets.find(p => p.id === selectedPreset.id);
          setSelectedPreset({
            ...selectedPreset,
            enabled: originalSelectedPreset?.enabled !== false,
          });
        }
      }
      
      console.error("Toggle preset failed:", error);
      showErrorToast(t("preset.togglePresetFailed") || "Failed to toggle preset");
    }
  };

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center breathing-bg">
        <div className="flex flex-col items-center">
          <div className="relative w-16 h-16">
            <div className="absolute inset-0 rounded-full border-2 border-t-[var(--accent)] border-r-[var(--accent-2)] border-b-[var(--accent-3)] border-l-transparent animate-spin"></div>
            <div className="absolute inset-2 rounded-full border-2 border-t-[var(--accent-3)] border-r-[var(--accent)] border-b-[var(--accent-2)] border-l-transparent animate-spin-slow"></div>
          </div>
          <p className="mt-4 text-[var(--text-soft)] magical-text">{t("preset.loading")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col breathing-bg text-[var(--text)]">
      <div className="p-2 sm:p-3 border-b border-[var(--border)] bg-[var(--surface-3)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-[var(--accent-soft)] to-transparent opacity-50"></div>
        <div className="relative z-10 flex justify-between items-center min-h-[2rem]">
          <div className="flex items-center space-x-2 sm:space-x-3 flex-1 min-w-0">
            <h2 className="text-base sm:text-lg font-medium text-[var(--text)] flex-shrink-0">
              <span className={`bg-clip-text text-transparent sl-grad-text ${serifFontClass}`}>
                {t("preset.title")}
              </span>
              {characterName && (
                <span className={`ml-1 sm:ml-2 text-xs sm:text-sm text-[var(--text-muted)] ${serifFontClass} inline-block truncate max-w-[100px] sm:max-w-[150px] align-bottom`} title={characterName}>- {characterName}</span>
              )}
            </h2>
            <div className={`hidden md:flex items-center space-x-2 text-xs text-[var(--text-muted)] ${serifFontClass} flex-shrink-0`}>
              <span className="whitespace-nowrap">{t("preset.total")}: {presets.length}</span>
              <span>•</span>
              <span className="text-[var(--accent-strong)] whitespace-nowrap">{t("preset.active_status")}: {presets.filter(p => p.totalPrompts > 0).length}</span>
              <span>•</span>
              <span className="text-[var(--danger)] whitespace-nowrap">{t("preset.empty_status")}: {presets.filter(p => p.totalPrompts === 0).length}</span>
              {filterBy !== "all" && (
                <>
                  <span>•</span>
                  <span className="text-[var(--accent-2-strong)] whitespace-nowrap">{t("preset.filtered")}: {filteredPresets.length}</span>
                </>
              )}
            </div>
            <div className={`md:hidden flex items-center space-x-1 text-[10px] sm:text-xs text-[var(--text-muted)] ${serifFontClass} flex-shrink-0`}>
              <span className="bg-[var(--surface-2)] px-1.5 sm:px-2 py-1 rounded border border-[var(--border)] whitespace-nowrap">
                {presets.length} / {presets.filter(p => p.totalPrompts > 0).length} / {presets.filter(p => p.totalPrompts === 0).length}
                {filterBy !== "all" && ` (${filteredPresets.length})`}
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-300 rounded-md hover:bg-[var(--surface-hover)] group flex-shrink-0 ml-2"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>
      
      <div className="p-2 sm:p-3 border-b border-[var(--border)] bg-[var(--surface-2)]">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 sm:gap-3">
          <div className="flex items-center space-x-1.5 sm:space-x-2 flex-wrap">
            <button
              onClick={handleCreatePreset}
              className="px-2 sm:px-3 py-1 sm:py-1.5 bg-[var(--accent-soft)] hover:bg-[var(--accent-2-soft)] text-[var(--accent-strong)] hover:text-[var(--accent-2-strong)] rounded-full transition-all duration-300 text-xs sm:text-sm font-medium shadow-lg hover:shadow-[var(--shadow)] group flex-shrink-0 border border-[var(--border-strong)]"
            >
              <span className={`flex items-center ${serifFontClass}`}>
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-1.5 transition-transform duration-300 group-hover:scale-110">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
                <span className="hidden sm:inline">{t("preset.createPreset")}</span>
                <span className="sm:hidden">{t("preset.create")}</span>
              </span>
            </button>
            
            <button
              onClick={() => setIsImportModalOpen(true)}
              className="px-2 sm:px-3 py-1 sm:py-1.5 bg-[var(--accent-2-soft)] hover:bg-[var(--accent-soft)] text-[var(--accent-2-strong)] hover:text-[var(--accent-strong)] rounded-full transition-all duration-300 text-xs sm:text-sm font-medium shadow-lg hover:shadow-[var(--shadow)] group flex-shrink-0 border border-[var(--border)]"
            >
              <span className={`flex items-center ${serifFontClass}`}>
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-1.5 transition-transform duration-300 group-hover:scale-110">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                  <polyline points="14 2 14 8 20 8"></polyline>
                  <line x1="16" y1="13" x2="8" y2="13"></line>
                  <line x1="16" y1="17" x2="8" y2="17"></line>
                  <polyline points="10 9 9 9 8 9"></polyline>
                </svg>
                <span className="hidden sm:inline">{t("preset.importPreset")}</span>
                <span className="sm:hidden">{t("preset.importPreset")}</span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-hidden">
        <div className="sticky top-0 z-20 bg-[var(--surface-2)] border-b border-[var(--border)] p-2 sm:p-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex items-center gap-1 sm:gap-2">
              <div className="flex items-center gap-1 sm:gap-1.5">
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--accent-strong)]">
                  <path d="M3 6h18M7 12h10m-7 6h4"></path>
                </svg>
                <label className={`text-[10px] sm:text-xs text-[var(--text-muted)] font-medium ${serifFontClass}`}>
                  {t("preset.sortBy")}
                </label>
              </div>
              
              <div className="relative">
                <select
                  value={sortBy}
                  onChange={(e) => handleSortByChange(e.target.value)}
                  className={`appearance-none bg-[var(--surface)] 
                    text-[var(--text)] px-2 sm:px-3 py-1 sm:py-1.5 pr-5 sm:pr-7 rounded-lg border border-[var(--border-strong)] 
                    focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] 
                    transition-all duration-300 hover:border-[var(--accent)] backdrop-blur-sm
                    shadow-[var(--shadow-inset)] text-[10px] sm:text-xs font-medium ${serifFontClass}
                    hover:shadow-lg hover:shadow-[var(--shadow-sm)]`}
                >
                  <option value="name" className="bg-[var(--surface-2)] text-[var(--text)]">{t("preset.name")}</option>
                  <option value="promptCount" className="bg-[var(--surface-2)] text-[var(--text)]">{t("preset.promptCount")}</option>
                  <option value="lastUpdated" className="bg-[var(--surface-2)] text-[var(--text)]">{t("preset.lastUpdated")}</option>
                </select>
                <div className="absolute inset-y-0 right-0 flex items-center pr-1.5 sm:pr-2 pointer-events-none">
                  <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--text-muted)]">
                    <path d="M6 9l6 6 6-6"></path>
                  </svg>
                </div>
              </div>
            </div>
            
            <div className="flex items-center gap-1 sm:gap-1.5">
              <span className={`text-[10px] sm:text-xs text-[var(--text-muted)] font-medium ${serifFontClass}`}>
                {t("preset.sortOrder")}:
              </span>
              <button
                onClick={handleSortOrderChange}
                className={`group relative flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-md 
                  bg-[var(--surface)] 
                  border border-[var(--border)] hover:border-[var(--accent)] 
                  text-[var(--text)] hover:text-[var(--accent-strong)] 
                  transition-all duration-300 backdrop-blur-sm
                  hover:shadow-lg hover:shadow-[var(--shadow)] 
                  focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] ${serifFontClass}`}
                title={sortOrder === "asc" ? t("preset.ascending") : t("preset.descending")}
              >
                <div className={`flex items-center justify-center w-3 h-3 sm:w-4 sm:h-4 rounded-full 
                  ${sortOrder === "asc" 
      ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]" 
      : "bg-[var(--accent-2-soft)] text-[var(--accent-2-strong)]"} 
                  transition-all duration-300 group-hover:scale-110`}>
                  <span className="text-[8px] sm:text-xs font-bold">
                    {sortOrder === "asc" ? "↑" : "↓"}
                  </span>
                </div>
                <span className="text-[10px] sm:text-xs font-medium">
                  {sortOrder === "asc" ? t("preset.asc") : t("preset.desc")}
                </span>
              </button>
            </div>
            
            <div className="flex items-center gap-1 sm:gap-2">
              <div className="flex items-center gap-1 sm:gap-1.5">
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--accent-2-strong)]">
                  <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
                </svg>
                <label className={`text-[10px] sm:text-xs text-[var(--text-muted)] font-medium ${serifFontClass}`}>
                  {t("preset.filterBy")}
                </label>
              </div>
              
              <div className="relative">
                <select
                  value={filterBy}
                  onChange={(e) => handleFilterByChange(e.target.value)}
                  className={`appearance-none bg-[var(--surface)] 
                    text-[var(--text)] px-2 sm:px-3 py-1 sm:py-1.5 pr-5 sm:pr-7 rounded-lg border border-[var(--border-strong)] 
                    focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] 
                    transition-all duration-300 hover:border-[var(--accent)] backdrop-blur-sm
                    shadow-[var(--shadow-inset)] text-[10px] sm:text-xs font-medium ${serifFontClass}
                    hover:shadow-lg hover:shadow-[var(--shadow-sm)]`}
                >
                  <option value="all" className="bg-[var(--surface-2)] text-[var(--text)]">{t("preset.all")}</option>
                  <option value="active" className="bg-[var(--surface-2)] text-[var(--text)]">{t("preset.active")}</option>
                  <option value="empty" className="bg-[var(--surface-2)] text-[var(--text)]">{t("preset.empty")}</option>
                </select>
                <div className="absolute inset-y-0 right-0 flex items-center pr-1.5 sm:pr-2 pointer-events-none">
                  <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--text-muted)]">
                    <path d="M6 9l6 6 6-6"></path>
                  </svg>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="h-full overflow-y-auto fantasy-scrollbar pb-15">

          <table className="w-full table-fixed">
            <thead className="sticky top-0 bg-[var(--surface-3)] border-b border-[var(--border)] z-10">
              <tr>
                <th className={`w-12 sm:w-16 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("preset.toggle")}</th>
                <th className={`w-24 sm:w-24 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("preset.status")}</th>
                <th className={`w-20 sm:w-24 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("preset.name")}</th>
                <th className={`w-20 sm:w-24 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("preset.prompts")}</th>
                <th className={`w-20 sm:w-20 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("preset.updated")}</th>
                <th className={`w-16 sm:w-20 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("preset.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {sortedPresets.map((preset, index) => (
                <React.Fragment key={preset.id}>
                  <tr 
                    className="border-b border-[var(--border)] hover:bg-[var(--surface-3)] transition-all duration-300 group"
                    style={{
                      opacity: animationComplete ? 1 : 0,
                      transform: animationComplete ? "translateY(0)" : "translateY(20px)",
                      transitionDelay: `${index * 50}ms`,
                    }}
                  >
                    <td className="p-1.5 sm:p-3">
                      <button
                        onClick={() => handleTogglePreset(preset.id, preset.enabled === false)}
                        className={`relative inline-flex h-5 w-9 sm:h-6 sm:w-11 items-center rounded-full transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-[var(--surface-2)] backdrop-blur-sm ${
                          preset.enabled !== false 
                            ? "bg-[var(--accent)] border border-[var(--accent-strong)] focus:ring-[var(--accent-soft)]" 
                            : "bg-[var(--border-strong)] border border-[var(--border)] focus:ring-[var(--border)]"
                        }`}
                        title={preset.enabled !== false ? t("preset.disablePreset") : t("preset.enablePreset")}
                      >
                        <span
                          className={`inline-block h-3 w-3 sm:h-4 sm:w-4 transform rounded-full shadow-lg transition-all duration-300 ${
                            preset.enabled !== false 
                              ? "translate-x-5 sm:translate-x-6 bg-[var(--surface)] shadow-[var(--shadow)]" 
                              : "translate-x-1 bg-[var(--surface)] shadow-[var(--shadow)]"
                          }`}
                        />
                      </button>
                    </td>
                    
                    <td className="p-1.5 sm:p-3">
                      <div className="flex items-center space-x-1 sm:space-x-2">
                        <span className={`inline-flex items-center px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-medium whitespace-nowrap transition-all duration-300 backdrop-blur-sm border ${
                          preset.enabled !== false 
                            ? preset.totalPrompts > 0
                              ? "bg-[var(--accent-soft)] text-[var(--accent-strong)] border-[var(--border-accent)]"
                              : "bg-[var(--accent-2-soft)] text-[var(--accent-2-strong)] border-[var(--border)]"
                            : "bg-[var(--surface-3)] text-[var(--text-muted)] border-[var(--border)]"
                        }`}>
                          <span className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full mr-1 sm:mr-2 ${
                            preset.enabled !== false 
                              ? preset.totalPrompts > 0 
                                ? "bg-[var(--accent-strong)]"
                                : "bg-[var(--accent-2-strong)]"
                              : "bg-[var(--text-soft)]"
                          }`}></span>
                          <span className="hidden sm:inline">
                            {preset.enabled !== false 
                              ? (preset.totalPrompts > 0 ? t("preset.active_status") : t("preset.empty_status"))
                              : t("preset.disabled")}
                          </span>
                          <span className="sm:hidden">
                            {preset.enabled !== false 
                              ? (preset.totalPrompts > 0 ? "Active" : "Empty")
                              : "Disabled"}
                          </span>
                        </span>
                        
                        <button
                          onClick={() => toggleRowExpansion(preset.id)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] ml-1 sm:ml-2"
                          title={expandedRows.has(preset.id) ? t("preset.collapseDetails") : t("preset.expandDetails")}
                        >
                          <svg 
                            xmlns="http://www.w3.org/2000/svg" 
                            width="10" 
                            height="10" 
                            viewBox="0 0 24 24" 
                            fill="none" 
                            stroke="currentColor" 
                            strokeWidth="2" 
                            strokeLinecap="round" 
                            strokeLinejoin="round"
                            className={`transition-transform duration-300 ${expandedRows.has(preset.id) ? "rotate-90" : ""}`}
                          >
                            <path d="M9 18l6-6-6-6"></path>
                          </svg>
                        </button>
                      </div>
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text)] max-w-xs">
                      <span className="block truncate" title={preset.name}>
                        {preset.name.length > 8 ? `${preset.name.substring(0, 8)}...` : preset.name}
                      </span>
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text-soft)]">
                      <span className="text-[var(--accent-strong)]">{preset.enabledPrompts}</span>
                      <span className="text-[var(--text-muted)]"> / {preset.totalPrompts}</span>
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text-soft)]">
                      <span className="hidden sm:inline">
                        {new Date(preset.lastUpdated).toLocaleDateString()}
                      </span>
                      <span className="sm:hidden">
                        {new Date(preset.lastUpdated).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                    </td>
                    <td className="p-1.5 sm:p-3">
                      <div className="flex items-center space-x-0.5 sm:space-x-1">
                        <button
                          onClick={() => handleEditPresetName(preset)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                          title={t("preset.editPresetName")}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                          </svg>
                        </button>
                        
                        <button
                          onClick={() => handleCopyPreset(preset)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--accent-2-strong)] hover:text-[var(--accent-2)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                          title={t("preset.copyPreset")}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                          </svg>
                        </button>
                       
                        <button
                          onClick={() => handleDeletePreset(preset.id)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--danger)] hover:text-[var(--accent-strong)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                          title={t("preset.deletePreset")}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2 2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>

                  {expandedRows.has(preset.id) && selectedPreset && selectedPreset.id === preset.id && (
                    <tr className="border-b border-[var(--border)] bg-[var(--surface-2)] transition-all duration-300 animate-fadeIn">
                      <td colSpan={6} className="p-2 sm:p-4">
                        <div className="space-y-2 sm:space-y-3">
                          <div className="flex justify-between items-center">
                            <h4 className="text-xs sm:text-sm font-medium text-[var(--text-muted)] flex items-center">
                              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1.5 sm:mr-2">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                <polyline points="14 2 14 8 20 8"></polyline>
                                <line x1="16" y1="13" x2="8" y2="13"></line>
                                <line x1="16" y1="17" x2="8" y2="17"></line>
                                <polyline points="10 9 9 9 8 9"></polyline>
                              </svg>
                              {t("preset.promptsTitle")} ({selectedPreset.prompts.length})
                              {selectedPreset.enabled === false && (
                                <span className="ml-1 sm:ml-2 inline-flex items-center px-1.5 sm:px-2 py-0.5 sm:py-1 rounded text-[10px] sm:text-xs font-medium bg-[var(--accent-soft)] text-[var(--danger)] border border-[var(--border)]">
                                  {t("preset.disabled")}
                                </span>
                              )}
                            </h4>
                            <button
                              type="button"
                              onClick={handleAddPrompt}
                              data-testid="preset-add-prompt"
                              title={t("preset.addPrompt") || "新增一条提示词"}
                              className="px-2 sm:px-3 py-1 sm:py-1.5 bg-[var(--accent-soft)] hover:bg-[var(--accent-2-soft)] text-[var(--accent-strong)] hover:text-[var(--accent-2-strong)] rounded-full transition-all duration-300 text-[10px] sm:text-xs font-medium shadow-lg hover:shadow-[var(--shadow)] group flex-shrink-0 border border-[var(--border-strong)]"
                            >
                              <span className={`flex items-center ${serifFontClass}`}>
                                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 transition-transform duration-300 group-hover:scale-110">
                                  <line x1="12" y1="5" x2="12" y2="19"></line>
                                  <line x1="5" y1="12" x2="19" y2="12"></line>
                                </svg>
                                {t("preset.addPrompt") || "新增一条"}
                              </span>
                            </button>
                          </div>
                          
                          {selectedPreset.prompts.length === 0 ? (
                            <div className="text-center text-[var(--text-muted)] py-4 sm:py-8">
                              <p className="text-xs sm:text-sm">{t("preset.noPromptsInPreset")}</p>
                            </div>
                          ) : (
                            <Reorder.Group
                              axis="y"
                              as="div"
                              values={selectedPreset.prompts.map((prompt: any) => prompt.identifier)}
                              onReorder={handleReorderPrompts}
                              className="space-y-1.5 sm:space-y-2"
                            >
                              {selectedPreset.prompts.map((prompt: any) => (
                                <PromptOrderRow key={prompt.identifier} value={prompt.identifier}>
                                  <div className="flex justify-between items-start mb-1.5 sm:mb-2">
                                    <div className="flex items-center space-x-1 sm:space-x-2 flex-wrap gap-y-1">
                                      <button
                                        onClick={() => handleTogglePrompt(selectedPreset.id, prompt.identifier, prompt.enabled === false)}
                                        className={`inline-flex items-center px-1.5 sm:px-2 py-0.5 sm:py-1 rounded text-[10px] sm:text-xs font-medium cursor-pointer transition-all duration-300 ${
                                          prompt.enabled !== false
                                            ? "bg-[var(--accent-soft)] text-[var(--accent-strong)] border border-[var(--border-accent)] hover:bg-[var(--accent-2-soft)]"
                                            : "bg-[var(--surface-3)] text-[var(--text-muted)] border border-[var(--border)] hover:bg-[var(--surface-hover)]"
                                        }`}
                                      >
                                        <div className="relative mr-1 sm:mr-2 w-6 sm:w-8 h-3 sm:h-4 rounded-full transition-all duration-300" 
                                          style={{ backgroundColor: prompt.enabled !== false ? "var(--accent-soft)" : "var(--surface-3)" }}
                                        >
                                          <div className={`absolute top-0.5 w-2 h-2 sm:w-3 sm:h-3 rounded-full transition-all duration-300 ${
                                            prompt.enabled !== false ? "left-3 sm:left-4 bg-[var(--accent-strong)]" : "left-0.5 bg-[var(--text-soft)]"
                                          }`}></div>
                                        </div>
                                        <span className="hidden sm:inline">
                                          {prompt.enabled !== false ? t("preset.enabled_prompt") : t("preset.disabled_prompt")}
                                        </span>
                                        <span className="sm:hidden">
                                          {prompt.enabled !== false ? "ON" : "OFF"}
                                        </span>
                                      </button>
                                      {prompt.system_prompt && (
                                        <span className="inline-flex items-center px-1.5 sm:px-2 py-0.5 sm:py-1 rounded text-[10px] sm:text-xs font-medium bg-[var(--accent-2-soft)] text-[var(--accent-2-strong)] border border-[var(--border)]">
                                          <span className="hidden sm:inline">{t("preset.system")}</span>
                                          <span className="sm:hidden">SYS</span>
                                        </span>
                                      )}
                                      {/* 顺序与角色：从 ST 导入后"为什么排在这里"是可以直接看出来的 */}
                                      <span
                                        className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono text-[var(--text-muted)] border border-[var(--border)] bg-[var(--surface-2)]"
                                        title={`position = ${typeof prompt.position === "number" ? prompt.position : "-"}`}
                                        data-testid="preset-prompt-position"
                                      >
                                        #{typeof prompt.position === "number" ? prompt.position : "-"}
                                      </span>
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono text-[var(--accent-2-strong)] border border-[var(--border)] bg-[var(--surface-2)]">
                                        {prompt.role || "system"}
                                      </span>
                                    </div>
                                    <div className="flex items-center space-x-1 sm:space-x-4">
                                      <button
                                        onClick={() => handleEditPrompt(prompt)}
                                        className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                                        title={t("preset.edit")}
                                      >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                                          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                        </svg>
                                      </button>
                                      <button
                                        onClick={() => handleDeletePrompt(selectedPreset.id, prompt.identifier)}
                                        className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--danger)] hover:text-[var(--accent-strong)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                                        title={t("preset.deletePrompt")}
                                      >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                                          <polyline points="3 6 5 6 21 6"></polyline>
                                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2 2h4a2 2 0 0 1 2 2v2"></path>
                                        </svg>
                                      </button>
                                    </div>
                                  </div>
                                  <h5 className="text-xs sm:text-sm font-medium text-[var(--text)] mb-1.5 sm:mb-2 truncate">{prompt.name}</h5>
                                  {prompt.content && (
                                    <div
                                      className="bg-[var(--surface-2)] border border-[var(--border)] rounded p-1.5 sm:p-2 text-[10px] sm:text-xs text-[var(--text-soft)] max-h-16 sm:max-h-20 overflow-y-auto cursor-pointer hover:bg-[var(--surface-2)] transition-colors duration-200"
                                      onClick={() => handleEditPrompt(prompt)}
                                    >
                                      {prompt.content.substring(0, 150)}
                                      {prompt.content.length > 150 && "..."}
                                    </div>
                                  )}
                                </PromptOrderRow>
                              ))}
                            </Reorder.Group>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          
          {presets.length === 0 && (
            <div className="flex flex-col items-center justify-center h-64 text-[var(--text-muted)]">
              <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" className="mb-4 opacity-50">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
              <p className={`text-lg mb-2 ${fontClass}`}>{t("preset.noPresetsFound")}</p>
              <p className={`text-sm opacity-70 ${fontClass}`}>{t("preset.createFirstPreset")}</p>
            </div>
          )}
        </div>
      </div>
      
      <ImportPresetModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImport={() => {
          setIsImportModalOpen(false);
          loadPresetData();
        }}
      />
      <CreatePresetModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSuccess={() => {
          setIsCreateModalOpen(false);
          loadPresetData();
        }}
      />
      <EditPresetNameModal
        isOpen={isEditNameModalOpen}
        onClose={handleCloseEditNameModal}
        onSuccess={handleSaveEditPresetName}
        presetId={currentEditingPreset?.id || ""}
        currentName={currentEditingPreset?.name || ""}
      />
      <CopyPresetModal
        isOpen={isCopyModalOpen}
        onClose={handleCloseCopyModal}
        onSuccess={handleSaveCopyPreset}
        sourcePresetId={currentCopyingPreset?.id || ""}
        sourcePresetName={currentCopyingPreset?.name || ""}
      />
      <EditPromptModal
        isOpen={isEditModalOpen}
        onClose={handleCloseEditModal}
        presetId={selectedPreset?.id || ""}
        prompt={currentEditingPrompt}
        onSave={handleSaveEditPrompt}
        mode={promptModalMode}
        suggestedPosition={selectedPreset ? nextPromptPosition(selectedPreset.prompts) : undefined}
      />
      
      <Toast
        isVisible={errorToast.isVisible}
        message={errorToast.message}
        onClose={hideErrorToast}
        type="error"
      />
    </div>
  );
} 
