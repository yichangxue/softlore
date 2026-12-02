"use client";

import { useState, useEffect } from "react";
import { toast } from "react-hot-toast";
import { getWorldBookEntries } from "@/function/worldbook/info";
import { deleteWorldBookEntry } from "@/function/worldbook/delete";
import { saveAdvancedWorldBookEntry } from "@/function/worldbook/edit";
import { bulkToggleWorldBookEntries } from "@/function/worldbook/bulk-operations";
import { getWorldBookSettings } from "@/function/worldbook/settings";
import { useLanguage } from "@/app/i18n";
import WorldBookEntryEditor from "@/components/WorldBookEntryEditor";
import ImportWorldBookModal from "@/components/ImportWorldBookModal";
import { buildWorldBookExport } from "@/function/worldbook/export";
import { downloadFile } from "@/function/data/export-import";
import { Toast } from "@/components/Toast";
import { getUnsupportedStFields, getWorldBookPositionLabel } from "@/lib/core/world-book";
import "@/app/styles/fantasy-ui.css";
import React from "react";
import { v4 as uuidv4 } from "uuid";

// Custom scrollbar styles for the comment section
const commentScrollbarStyles = `
  .comment-scroll::-webkit-scrollbar {
    height: 4px;
  }
  .comment-scroll::-webkit-scrollbar-track {
    background: var(--surface-2);
    border-radius: 2px;
  }
  .comment-scroll::-webkit-scrollbar-thumb {
    background: var(--accent-2);
    border-radius: 2px;
  }
  .comment-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--accent);
  }
`;

interface WorldBookEditorProps {
  onClose: () => void;
  characterName: string;
  characterId: string;
}

interface WorldBookEntryData {
  entry_id: string;
  id?: number;
  content: string;
  keys: string[];
  secondary_keys: string[];
  selective: boolean;
  constant: boolean;
  position: string | number;
  insertion_order: number;
  enabled: boolean;
  use_regex: boolean;
  depth: number;
  comment: string;
  tokens?: number;
  extensions?: any;
  /** SillyTavern 原样保留字段；用于在列表里标出"存下来了但本版本不参与匹配"的字段。 */
  stExtra?: Record<string, unknown>;
  primaryKey: string;
  keyCount: number;
  secondaryKeyCount: number;
  contentLength: number;
  isActive: boolean;
  lastUpdated: number;
  isImported: boolean;
  importedAt: number | null;
}

interface EditingEntry {
  entry_id: string;
  id?: number;
  comment: string;
  keys: string[];
  secondary_keys: string[];
  content: string;
  position: number;
  depth: number;
  enabled: boolean;
  use_regex: boolean;
  selective: boolean;
  constant: boolean;
  insertion_order: number;
  stExtra?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
}

/**
 * 缺键兜底：`getTranslation` 缺键返回 key 本身（用来暴露漏翻），所以要比一下再兜底。
 * 这里不新增 locale key —— `app/i18n/locales/*` 由另一个 agent 独占。
 */
function useFallbackLabel() {
  const { t } = useLanguage();
  return (key: string, fallback: string) => {
    const translated = t(key);
    return !translated || translated === key ? fallback : translated;
  };
}

export default function WorldBookEditor({ 
  onClose, 
  characterName, 
  characterId,
}: WorldBookEditorProps) {
  const { t, fontClass,serifFontClass } = useLanguage();
  const label = useFallbackLabel();
  const [entries, setEntries] = useState<WorldBookEntryData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<EditingEntry | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [animationComplete, setAnimationComplete] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [sortBy, setSortBy] = useState<string>("position");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [filterBy, setFilterBy] = useState<string>("all");
  const [settings, setSettings] = useState({
    enabled: true,
    contextWindow: 5,
  });
  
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

  const SORT_STORAGE_KEY = `worldbook_sort_${characterId}`;
  const FILTER_STORAGE_KEY = `worldbook_filter_${characterId}`;

  const loadSortPreferences = () => {
    try {
      const stored = localStorage.getItem(SORT_STORAGE_KEY);
      if (stored) {
        const { sortBy: storedSortBy, sortOrder: storedSortOrder } = JSON.parse(stored);
        if (storedSortBy) setSortBy(storedSortBy);
        if (storedSortOrder) setSortOrder(storedSortOrder);
      } else {
        setSortBy("position");
        setSortOrder("asc");
      }
    } catch (error) {
      console.error("Failed to load sort preferences:", error);
      showErrorToast("Failed to load sort preferences");
      setSortBy("position");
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
      showErrorToast("Failed to load filter preferences");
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
      try {
        cleanupOldSortPreferences();
        localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify({
          sortBy: newSortBy,
          sortOrder: newSortOrder,
          timestamp: Date.now(),
        }));
      } catch (retryError) {
        console.error("Failed to save sort preferences after cleanup:", retryError);
      }
    }
  };

  const cleanupOldSortPreferences = () => {
    try {
      const keysToRemove: string[] = [];
      const currentTime = Date.now();
      const maxAge = 30 * 24 * 60 * 60 * 1000;

      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("worldbook_sort_")) {
          try {
            const stored = localStorage.getItem(key);
            if (stored) {
              const data = JSON.parse(stored);
              if (data.timestamp && (currentTime - data.timestamp > maxAge)) {
                keysToRemove.push(key);
              }
            }
          } catch (parseError) {
            keysToRemove.push(key);
          }
        }
      }

      keysToRemove.forEach(key => localStorage.removeItem(key));
    } catch (error) {
      console.error("Failed to cleanup old sort preferences:", error);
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
    loadWorldBookData();
    loadSettings();
    loadSortPreferences();
    loadFilterPreferences();
    cleanupOldSortPreferences();
    
    const timer = setTimeout(() => setAnimationComplete(true), 100);
    return () => clearTimeout(timer);
  }, [characterId]);

  useEffect(() => {
    loadSortPreferences();
    loadFilterPreferences();
  }, [characterId]);

  const loadWorldBookData = async () => {
    try {
      setIsLoading(true);
      const result = await getWorldBookEntries(characterId);
      if (result.success) {
        setEntries(result.entries || []);
      }
    } catch (error) {
      console.error("Failed to load world book entries:", error);
      showErrorToast(t("worldBook.loadingFailed") || "Failed to load world book entries");
    } finally {
      setIsLoading(false);
    }
  };

  const loadSettings = async () => {
    try {
      const result = await getWorldBookSettings(characterId);
      if (result.success) {
        setSettings(result.settings);
      }
    } catch (error) {
      console.error("Failed to load settings:", error);
      showErrorToast("Failed to load settings");
    }
  };

  const filterEntries = (entries: WorldBookEntryData[], filterBy: string) => {
    if (filterBy === "all") return entries;
    
    return entries.filter(entry => {
      switch (filterBy) {
      case "enabled":
        return entry.isActive;
      case "disabled":
        return !entry.isActive;
      case "constant":
        return entry.constant;
      case "imported":
        return entry.isImported;
      default:
        return true;
      }
    });
  };

  const sortEntries = (entries: WorldBookEntryData[], sortBy: string, sortOrder: "asc" | "desc") => {
    const sorted = [...entries].sort((a, b) => {
      let comparison = 0;
      
      switch (sortBy) {
      case "position":
        const positionA = typeof a.position === "number" ? a.position : 4;
        const positionB = typeof b.position === "number" ? b.position : 4;
        comparison = positionA - positionB;
        break;
      case "priority":
        comparison = a.insertion_order - b.insertion_order;
        break;
      case "characterCount":
        comparison = a.contentLength - b.contentLength;
        break;
      case "keywords":
        comparison = a.keyCount - b.keyCount;
        break;
      case "comment":
        const commentA = a.comment || a.primaryKey || "";
        const commentB = b.comment || b.primaryKey || "";
        comparison = commentA.localeCompare(commentB);
        break;
      case "depth":
        comparison = a.depth - b.depth;
        break;
      case "lastUpdated":
        comparison = a.lastUpdated - b.lastUpdated;
        break;
      default:
        const defaultPosA = typeof a.position === "number" ? a.position : 4;
        const defaultPosB = typeof b.position === "number" ? b.position : 4;
        comparison = defaultPosA - defaultPosB;
      }

      if (sortOrder === "desc") {
        comparison = -comparison;
      }
      
      if (comparison === 0) {
        const orderComparison = a.insertion_order - b.insertion_order;
        if (orderComparison !== 0) {
          return orderComparison;
        }
        
        return a.entry_id.localeCompare(b.entry_id);
      }
      
      return comparison;
    });
    
    return sorted;
  };

  const filteredEntries = filterEntries(entries, filterBy);
  const sortedEntries = sortEntries(filteredEntries, sortBy, sortOrder);

  const handleExportWorldBook = async () => {
    try {
      const exported = await buildWorldBookExport(characterId, { name: characterName || undefined });
      const safeName = (characterName || "worldbook").replace(/[\\/:*?"<>|]/g, "_");
      downloadFile(
        new Blob([exported.json], { type: "application/json" }),
        `${safeName}-worldbook.json`,
      );
      toast.success(`${t("common.exportData")}: ${exported.entryCount}`);
    } catch (error) {
      console.error("Export world book failed:", error);
      showErrorToast(t("common.exportFailed") || "Export failed");
    }
  };

  const handleEditEntry = (entry?: WorldBookEntryData) => {
    if (entry) {
      setEditingEntry({
        entry_id: entry.entry_id,
        id: entry.id,
        comment: entry.comment || "",
        keys: entry.keys || [],
        secondary_keys: entry.secondary_keys || [],
        content: entry.content || "",
        position: typeof entry.position === "number" ? entry.position : 4,
        depth: entry.depth || 1,
        enabled: entry.enabled !== false,
        use_regex: entry.use_regex || false,
        selective: entry.selective || false,
        constant: entry.constant || false,
        insertion_order: entry.insertion_order || 0,
        stExtra: entry.stExtra || {},
        extensions: entry.extensions || {},
      });
    } else {
      setEditingEntry({
        entry_id: `entry_${uuidv4()}`,
        id: entries.length + 1,
        comment: "",
        keys: [""],
        secondary_keys: [],
        content: "",
        position: 4,
        depth: 1,
        enabled: true,
        use_regex: false,
        selective: false,
        constant: false,
        insertion_order: 0,
      });
    }
    setIsEditModalOpen(true);
  };

  const handleSaveEntry = async () => {
    if (!editingEntry) return;

    if (!editingEntry.content.trim()) {
      showErrorToast(t("worldBook.contentRequired") || "Content is required");
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveAdvancedWorldBookEntry(characterId, {
        entry_id: editingEntry.entry_id,
        content: editingEntry.content,
        keys: editingEntry.keys.filter(k => k.trim()),
        secondary_keys: editingEntry.secondary_keys.filter(k => k.trim()),
        comment: editingEntry.comment,
        position: editingEntry.position,
        depth: editingEntry.depth,
        enabled: editingEntry.enabled,
        use_regex: editingEntry.use_regex,
        selective: editingEntry.selective,
        constant: editingEntry.constant,
        insertion_order: editingEntry.insertion_order,
      });

      if (result.success) {
        toast.success(t("worldBook.saveSuccess"));
        
        const updatedEntry = {
          entry_id: editingEntry.entry_id,
          id: editingEntry.id,
          content: editingEntry.content,
          keys: editingEntry.keys.filter(k => k.trim()),
          secondary_keys: editingEntry.secondary_keys.filter(k => k.trim()),
          selective: editingEntry.selective,
          constant: editingEntry.constant,
          position: editingEntry.position,
          insertion_order: editingEntry.insertion_order,
          enabled: editingEntry.enabled,
          use_regex: editingEntry.use_regex,
          depth: editingEntry.depth,
          comment: editingEntry.comment,
          tokens: editingEntry.content.length,
          extensions: {},
          primaryKey: editingEntry.keys.filter(k => k.trim())[0] || "",
          keyCount: editingEntry.keys.filter(k => k.trim()).length,
          secondaryKeyCount: editingEntry.secondary_keys.filter(k => k.trim()).length,
          contentLength: editingEntry.content.length,
          isActive: editingEntry.enabled,
          lastUpdated: Date.now(),
          isImported: false,
          importedAt: null,
        };

        setEntries(prev => {
          const existingIndex = prev.findIndex(e => e.entry_id === editingEntry.entry_id);
          if (existingIndex >= 0) {
            const newEntries = [...prev];
            newEntries[existingIndex] = updatedEntry;
            return newEntries;
          } else {
            return [...prev, updatedEntry];
          }
        });
        
        setIsEditModalOpen(false);
        setEditingEntry(null);
      }
    } catch (error) {
      console.error("Save failed:", error);
      showErrorToast(t("worldBook.saveFailed") || "Failed to save entry");
    } finally {
      setIsSaving(false);
    }
  };

  const toggleRowExpansion = (entryId: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(entryId)) {
      newExpanded.delete(entryId);
    } else {
      newExpanded.add(entryId);
    }
    setExpandedRows(newExpanded);
  };

  /**
   * 位置文案 —— 取值语义照 SillyTavern 的 `world_info_position`，
   * 文案走 `getWorldBookPositionLabel` 的同一份口径，别在 UI 里另写一套。
   */
  const getPositionText = (position: string | number) => getWorldBookPositionLabel(position);

  const handleBulkToggleAll = async (enabled: boolean) => {
    if (filteredEntries.length === 0) {
      showErrorToast(t("worldBook.noEntries") || "No entries selected");
      return;
    }

    const entryIds = filteredEntries.map(entry => entry.entry_id);
    
    setEntries(prev =>
      prev.map(entry =>
        entryIds.includes(entry.entry_id)
          ? { ...entry, isActive: enabled, enabled: enabled }
          : entry,
      ),
    );

    try {
      const result = await bulkToggleWorldBookEntries(
        characterId,
        entryIds,
        enabled,
      );
      
      if (result.success) {
        const action = enabled ? t("worldBook.enabledAll") : t("worldBook.disabledAll");
        const filterText = filterBy !== "all" ? ` (${t("worldBook.filtered")})` : "";
        toast.success(`${action} ${filteredEntries.length} ${t("worldBook.items")}${filterText}`);
      } else {
        setEntries(prev =>
          prev.map(entry =>
            entryIds.includes(entry.entry_id)
              ? { ...entry, isActive: !enabled, enabled: !enabled }
              : entry,
          ),
        );
        showErrorToast(t("worldBook.bulkOperationFailed") || "Bulk operation failed");
      }
    } catch (error) {
      setEntries(prev =>
        prev.map(entry =>
          entryIds.includes(entry.entry_id)
            ? { ...entry, isActive: !enabled, enabled: !enabled }
            : entry,
        ),
      );
      console.error("Bulk toggle failed:", error);
      showErrorToast(t("worldBook.bulkOperationFailed") || "Bulk operation failed");
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    try {
      const result = await deleteWorldBookEntry(characterId, entryId);
      if (result.success) {
        toast.success(t("worldBook.deleteSuccess"));
        
        setEntries(prev => prev.filter(entry => entry.entry_id !== entryId));
        
        setExpandedRows(prev => {
          const newExpanded = new Set(prev);
          newExpanded.delete(entryId);
          return newExpanded;
        });
      }
    } catch (error) {
      console.error("Delete failed:", error);
      showErrorToast(t("worldBook.deleteFailed") || "Failed to delete entry");
    }
  };

  const handleToggleEntry = async (entryId: string, newEnabled: boolean) => {
    setEntries(prev =>
      prev.map(entry =>
        entry.entry_id === entryId 
          ? { ...entry, isActive: newEnabled, enabled: newEnabled }
          : entry,
      ),
    );

    try {
      const result = await bulkToggleWorldBookEntries(
        characterId,
        [entryId],
        newEnabled,
      );
      
      if (result.success) {
        const action = newEnabled ? t("worldBook.enabled") : t("worldBook.disabled");
        toast.success(`${action} 1 ${t("worldBook.item")}`);
      } else {
        setEntries(prev =>
          prev.map(entry =>
            entry.entry_id === entryId 
              ? { ...entry, isActive: !newEnabled, enabled: !newEnabled }
              : entry,
          ),
        );
        showErrorToast(t("worldBook.toggleFailed") || "Failed to toggle entry");
      }
    } catch (error) {
      setEntries(prev =>
        prev.map(entry =>
          entry.entry_id === entryId 
            ? { ...entry, isActive: !newEnabled, enabled: !newEnabled }
            : entry,
        ),
      );
      console.error("Toggle failed:", error);
      showErrorToast(t("worldBook.toggleFailed") || "Failed to toggle entry");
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
          <p className="mt-4 text-[var(--text-soft)] magical-text">{t("worldBook.loading")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col breathing-bg text-[var(--text)]">
      <style dangerouslySetInnerHTML={{ __html: commentScrollbarStyles }} />
      <div className="p-2 sm:p-3 border-b border-[var(--border)] bg-[var(--surface-3)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-[var(--accent-soft)] to-transparent opacity-50"></div>
        <div className="relative z-10 flex justify-between items-center min-h-[2rem]">
          <div className="flex items-center space-x-2 sm:space-x-3 flex-1 min-w-0">
            <h2 className="text-base sm:text-lg font-medium text-[var(--text)] flex-shrink-0">
              <span className={`bg-clip-text text-transparent sl-grad-text ${serifFontClass}`}>
                {t("worldBook.title")}
              </span>
              <span className={`ml-1 sm:ml-2 text-xs sm:text-sm text-[var(--text-muted)] ${serifFontClass} inline-block truncate max-w-[100px] sm:max-w-[150px] align-bottom`} title={characterName}>- {characterName}</span>
            </h2>
            <div className={`hidden md:flex items-center space-x-2 text-xs text-[var(--text-muted)] ${serifFontClass} flex-shrink-0`}>
              <span className="whitespace-nowrap">{t("worldBook.totalCount")} {entries.length}</span>
              <span>•</span>
              <span className="text-[var(--accent-strong)] whitespace-nowrap">{t("worldBook.enabledCount")} {entries.filter(e => e.isActive).length}</span>
              <span>•</span>
              <span className="text-[var(--danger)] whitespace-nowrap">{t("worldBook.disabledCount")} {entries.filter(e => !e.isActive).length}</span>
              {filterBy !== "all" && (
                <>
                  <span>•</span>
                  <span className="text-[var(--accent-2-strong)] whitespace-nowrap">{t("worldBook.filteredCount")} {filteredEntries.length}</span>
                </>
              )}
            </div>
            <div className={`md:hidden flex items-center space-x-1 text-[10px] sm:text-xs text-[var(--text-muted)] ${serifFontClass} flex-shrink-0`}>
              <span className="bg-[var(--surface-2)] px-1.5 sm:px-2 py-1 rounded border border-[var(--border)] whitespace-nowrap">
                {entries.length} / {entries.filter(e => e.isActive).length} / {entries.filter(e => !e.isActive).length}
                {filterBy !== "all" && ` (${filteredEntries.length})`}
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
              onClick={() => handleEditEntry()}
              className="px-2 sm:px-3 py-1 sm:py-1.5 bg-[var(--accent-soft)] hover:bg-[var(--accent-2-soft)] text-[var(--accent-strong)] hover:text-[var(--accent-2-strong)] rounded-full transition-all duration-300 text-xs sm:text-sm font-medium shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow)] group flex-shrink-0 border border-[var(--border-accent)]"
            >
              <span className={`flex items-center ${serifFontClass}`}>
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-1.5 transition-transform duration-300 group-hover:scale-110">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
                <span className="hidden sm:inline">{t("worldBook.createEntry")}</span>
                <span className="sm:hidden">{t("worldBook.createEntry")}</span>
              </span>
            </button>
            
            <button
              onClick={() => setIsImportModalOpen(true)}
              className="px-2 sm:px-3 py-1 sm:py-1.5 bg-[var(--accent-2-soft)] hover:bg-[var(--accent-soft)] text-[var(--accent-2-strong)] hover:text-[var(--accent-strong)] rounded-full transition-all duration-300 text-xs sm:text-sm font-medium shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow)] group flex-shrink-0 border border-[var(--border)]"
            >
              <span className={`flex items-center ${serifFontClass}`}>
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-1.5 transition-transform duration-300 group-hover:scale-110">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                  <polyline points="14 2 14 8 20 8"></polyline>
                  <line x1="16" y1="13" x2="8" y2="13"></line>
                  <line x1="16" y1="17" x2="8" y2="17"></line>
                  <polyline points="10 9 9 9 8 9"></polyline>
                </svg>
                <span className="hidden sm:inline">{t("worldBook.importWorldBook")}</span>
                <span className="sm:hidden">{t("worldBook.importWorldBook")}</span>
              </span>
            </button>

            {/*
              导出成 SillyTavern 的世界书文件（entries 字典 + key/keysecondary/order/disable）。
              按钮文案复用 common.exportData —— 中英都有现成翻译，不必再动语言包。
            */}
            <button
              onClick={handleExportWorldBook}
              className="px-2 sm:px-3 py-1 sm:py-1.5 bg-[var(--accent-2-soft)] hover:bg-[var(--accent-soft)] text-[var(--accent-2-strong)] hover:text-[var(--accent-strong)] rounded-full transition-all duration-300 text-xs sm:text-sm font-medium shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow)] group flex-shrink-0 border border-[var(--border)]"
            >
              <span className={`flex items-center ${serifFontClass}`}>
                <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-1.5 transition-transform duration-300 group-hover:scale-110">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="7 10 12 15 17 10"></polyline>
                  <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
                <span className="hidden sm:inline">{t("common.exportData")}</span>
                <span className="sm:hidden">{t("common.exportData")}</span>
              </span>
            </button>
          </div>
          
          <div className="flex items-center space-x-2 text-[10px] sm:text-xs text-[var(--text-muted)] bg-[var(--surface-3)] px-1.5 sm:px-2 py-1 rounded border border-[var(--border)] flex-shrink-0">
            <span className="whitespace-nowrap">{t("worldBook.contextWindow")} {settings.contextWindow}</span>
          </div>
        </div>
      </div>
      {/* Sort and Filter Controls - Sticky Position */}
      <div className="sticky top-0 z-20 bg-[var(--surface-2)] border-b border-[var(--border)] p-2 sm:p-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex items-center gap-1 sm:gap-2">
            <div className="flex items-center gap-1 sm:gap-1.5">
              <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--accent-strong)]">
                <path d="M3 6h18M7 12h10m-7 6h4"></path>
              </svg>
              <label className={`text-[10px] sm:text-xs text-[var(--text-muted)] font-medium ${serifFontClass}`}>
                {t("worldBook.sortBy")}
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
                <option value="position" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.position")}</option>
                <option value="priority" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.priority")}</option>
                <option value="characterCount" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.characterCount")}</option>
                <option value="keywords" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.keywords")}</option>
                <option value="comment" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.comment")}</option>
                <option value="depth" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.depth")}</option>
                <option value="lastUpdated" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.lastUpdated")}</option>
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
              {t("worldBook.sortOrder")}:
            </span>
            <button
              onClick={handleSortOrderChange}
              className={`group relative flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg 
                    bg-[var(--surface)] 
                    border border-[var(--border-strong)] hover:border-[var(--accent)] 
                    text-[var(--text)] hover:text-[var(--accent-strong)] 
                    transition-all duration-300 backdrop-blur-sm
                    hover:shadow-lg hover:shadow-[var(--shadow)] 
                    focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] ${serifFontClass}`}
              title={sortOrder === "asc" ? t("worldBook.ascending") : t("worldBook.descending")}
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
                {sortOrder === "asc" ? t("worldBook.asc") : t("worldBook.desc")}
              </span>
              <div className="absolute inset-0 rounded-md bg-gradient-to-r from-transparent via-[var(--accent-soft)] to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
            </button>
          </div>
              
          <div className="flex items-center gap-1 sm:gap-2">
            <div className="flex items-center gap-1 sm:gap-1.5">
              <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--accent-2-strong)]">
                <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
              </svg>
              <label className={`text-[10px] sm:text-xs text-[var(--text-muted)] font-medium ${serifFontClass}`}>
                {t("worldBook.filterBy")}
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
                <option value="all" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.filterAll")}</option>
                <option value="enabled" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.filterEnabled")}</option>
                <option value="disabled" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.filterDisabled")}</option>
                <option value="constant" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.filterConstant")}</option>
                <option value="imported" className="bg-[var(--surface-2)] text-[var(--text)]">{t("worldBook.filterImported")}</option>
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
      
      <div className="flex-1 overflow-hidden">
        <div className="h-full overflow-y-auto fantasy-scrollbar pb-15">
          {/* 预期与现实：列表里那个 ⚠ 徽标是什么意思，说清楚 */}
          <div className="px-2 sm:px-3 pt-2 flex items-center gap-1.5 text-[10px] sm:text-[11px] text-[var(--text-muted)]" data-testid="worldbook-inactive-legend">
            <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-amber-400 flex-shrink-0">
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            </svg>
            <span>
              {label(
                "worldBook.inactiveLegend",
                "带 ⚠ 徽标的条目用了本版本不参与匹配的 SillyTavern 字段（徽标数字是字段个数，悬停可看字段名）。",
              )}
            </span>
          </div>
          <table className="w-full table-fixed">
            <thead className="sticky top-0 bg-[var(--surface-3)] border-b border-[var(--border)] z-10">
              <tr>
                <th className={`w-12 sm:w-16 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.toggle")}</th>
                <th className={`w-24 sm:w-32 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.status")}</th>
                <th className={`w-24 sm:w-32 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.comment")}</th>
                <th className={`w-24 sm:w-32 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.keywords")}</th>
                <th className={`w-20 sm:w-28 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.position")}</th>
                <th className={`w-12 sm:w-16 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.depth")}</th>
                <th className={`w-16 sm:w-20 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.characterCount")}</th>
                <th className={`w-16 sm:w-20 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.priority")}</th>
                <th className={`w-16 sm:w-20 p-1.5 sm:p-3 text-left text-[10px] sm:text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap ${fontClass}`}>{t("worldBook.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {sortedEntries.map((entry, index) => (
                <React.Fragment key={entry.entry_id}>
                  <tr 
                    className="border-b border-[var(--border)] hover:bg-[var(--surface-hover)] transition-all duration-300 group"
                    style={{
                      opacity: animationComplete ? 1 : 0,
                      transform: animationComplete ? "translateY(0)" : "translateY(20px)",
                      transitionDelay: `${index * 50}ms`,
                    }}
                  >
                    <td className="p-1.5 sm:p-3">
                      <button
                        onClick={() => handleToggleEntry(entry.entry_id, !entry.isActive)}
                        className={`relative inline-flex h-5 w-9 sm:h-6 sm:w-11 items-center rounded-full transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-[var(--surface-2)] backdrop-blur-sm ${
                          entry.isActive 
                            ? "bg-[var(--accent)] border border-[var(--accent-strong)] focus:ring-[var(--accent-soft)]" 
                            : "bg-[var(--border-strong)] border border-[var(--border)] focus:ring-[var(--border)]"
                        }`}
                        title={entry.isActive ? t("worldBook.disableEntry") : t("worldBook.enableEntry")}
                      >
                        <span
                          className={`inline-block h-3 w-3 sm:h-4 sm:w-4 transform rounded-full shadow-lg transition-all duration-300 ${
                            entry.isActive 
                              ? "translate-x-5 sm:translate-x-6 bg-[var(--surface)] shadow-[var(--shadow)]" 
                              : "translate-x-1 bg-[var(--surface)] shadow-[var(--shadow)]"
                          }`}
                        />
                      </button>
                    </td>
                    <td className="p-1.5 sm:p-3">
                      <div className="flex items-center space-x-1 sm:space-x-2">
                        <div className="flex items-center flex-wrap gap-1 sm:gap-1.5">
                          <div className="flex items-center space-x-1 sm:space-x-1.5">
                            <span className={`inline-flex items-center px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-medium whitespace-nowrap transition-all duration-300 backdrop-blur-sm border ${
                              entry.isActive 
                                ? "bg-[var(--accent-soft)] text-[var(--accent-strong)] border-[var(--border-accent)] hover:bg-[var(--accent-2-soft)] hover:border-[var(--accent-2)]" 
                                : "bg-[var(--surface-3)] text-[var(--text-muted)] border-[var(--border)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                            }`}>
                              <span className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full mr-1 sm:mr-2 ${
                                entry.isActive ? "bg-[var(--accent-strong)]" : "bg-[var(--text-soft)]"
                              }`}></span>
                              <span className="hidden sm:inline">{entry.isActive ? t("worldBook.enabled") : t("worldBook.disabled")}</span>
                              <span className="sm:hidden">{entry.isActive ? "ON" : "OFF"}</span>
                            </span>
                          </div>
                          {entry.constant && (
                            <span className="inline-flex items-center px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-medium transition-all duration-300 backdrop-blur-sm border bg-[var(--surface-3)] text-[var(--text-muted)] border-[var(--border)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]">
                              <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-[var(--text-soft)] rounded-full mr-1 sm:mr-2"></span>
                              <span className="hidden sm:inline">{t("worldBook.constant")}</span>
                              <span className="sm:hidden">C</span>
                            </span>
                          )}
                          {entry.isImported && (
                            <span className="inline-flex items-center px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-medium transition-all duration-300 backdrop-blur-sm border bg-[var(--accent-2-soft)] text-[var(--accent-2-strong)] border-[var(--border)] hover:border-[var(--accent-2)]">
                              <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-[var(--accent-2-strong)] rounded-full mr-1 sm:mr-2"></span>
                              <span className="hidden sm:inline">{t("worldBook.imported")}</span>
                              <span className="sm:hidden">I</span>
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => toggleRowExpansion(entry.entry_id)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] ml-1 sm:ml-2"
                          title={expandedRows.has(entry.entry_id) ? "收起详情" : "展开详情"}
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
                            className={`transition-transform duration-300 ${expandedRows.has(entry.entry_id) ? "rotate-90" : ""}`}
                          >
                            <path d="M9 18l6-6-6-6"></path>
                          </svg>
                        </button>
                      </div>
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text)] max-w-xs">
                      <div 
                        className="comment-scroll relative overflow-x-auto max-w-[120px] sm:max-w-[150px]"
                        style={{ 
                          scrollbarWidth: "thin",
                          scrollbarColor: "var(--accent-2) var(--surface-2)",
                        }}
                      >
                        <span 
                          className="block whitespace-nowrap py-1 px-2 rounded-md bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--border-strong)] transition-all duration-200 cursor-text select-text"
                          title={entry.comment || entry.primaryKey || t("worldBook.noComment")}
                        >
                          {entry.comment || entry.primaryKey || t("worldBook.noComment")}
                        </span>
                      </div>
                      {(() => {
                        const inactiveFields = getUnsupportedStFields(entry);
                        if (inactiveFields.length === 0) return null;
                        return (
                          <span
                            data-testid="worldbook-inactive-badge"
                            className="mt-1 inline-flex items-center gap-1 whitespace-nowrap text-[9px] sm:text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 cursor-help"
                            title={`${label("worldBook.inactiveFieldsTooltip", "这些字段从 SillyTavern 导入后已存下，但本版本不参与匹配：")}${inactiveFields.join("、")}`}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 9v4" />
                              <path d="M12 17h.01" />
                              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                            </svg>
                            {inactiveFields.length} {label("worldBook.inactiveFieldsShort", "个字段未生效")}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="p-1.5 sm:p-3">
                      <div className="flex flex-wrap gap-1 sm:gap-1.5">
                        {entry.keys.slice(0, 1).map((key, i) => (
                          <span 
                            key={i} 
                            className="inline-flex items-center text-[10px] sm:text-xs bg-[var(--accent-soft)] backdrop-blur-sm border border-[var(--border-accent)] text-[var(--accent-strong)] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-medium hover:bg-[var(--accent-2-soft)] hover:border-[var(--accent-2)] hover:text-[var(--accent-strong)] transition-all duration-200 cursor-default"
                            title={key}
                          >
                            <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-[var(--accent-strong)] rounded-full mr-1 sm:mr-2"></span>
                            <span className="truncate max-w-[40px] sm:max-w-[80px]">{key}</span>
                          </span>
                        ))}
                        {entry.keys.length > 1 && (
                          <span 
                            className="inline-flex items-center text-[10px] sm:text-xs bg-[var(--surface-3)] backdrop-blur-sm border border-[var(--border)] text-[var(--text-muted)] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-medium cursor-default hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-all duration-200"
                            title={`还有 ${entry.keys.length - 1} 个关键词: ${entry.keys.slice(1).join(", ")}`}
                          >
                            <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-[var(--text-soft)] rounded-full mr-1 sm:mr-2"></span>
                            +{entry.keys.length - 1}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text-soft)] whitespace-nowrap overflow-hidden">
                      <span className="block truncate text-[10px] sm:text-sm" title={getPositionText(entry.position)}>
                        {getPositionText(entry.position)}
                      </span>
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text-soft)]">
                      {entry.depth}
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text-soft)]">
                      {entry.contentLength}
                    </td>
                    <td className="p-1.5 sm:p-3 text-xs sm:text-sm text-[var(--text-soft)]">
                      {entry.insertion_order}
                    </td>
                    <td className="p-1.5 sm:p-3">
                      <div className="flex items-center space-x-0.5 sm:space-x-1">
                        <button
                          onClick={() => handleEditEntry(entry)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                          title={t("worldBook.edit")}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                          </svg>
                        </button>
                        <button
                          onClick={() => handleDeleteEntry(entry.entry_id)}
                          className="w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center text-[var(--danger)] hover:text-[var(--accent-strong)] transition-colors duration-300 rounded hover:bg-[var(--surface-hover)] group"
                          title={t("worldBook.delete")}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:scale-110">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2 2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>

                  {expandedRows.has(entry.entry_id) && (
                    <tr className="border-b border-[var(--border)] bg-[var(--surface-2)] transition-all duration-300 animate-fadeIn">
                      <td colSpan={9} className="p-2 sm:p-4">
                        <div 
                          className="space-y-2 sm:space-y-3 relative overflow-hidden rounded-md group/expanded cursor-pointer transition-all duration-300 hover:shadow-md hover:shadow-[var(--shadow)]"
                          onClick={() => handleEditEntry(entry)}
                        >
                          <div className="absolute bottom-0 left-0 h-[1px] bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent w-0 group-hover/expanded:w-full transition-all duration-500"></div>
                          <div className="absolute inset-0 bg-gradient-to-br from-[var(--accent-soft)] via-transparent to-transparent opacity-0 group-hover/expanded:opacity-100 transition-opacity duration-300"></div>
                          <div className="relative z-10">
                            <div>
                              <h4 className="text-xs sm:text-sm font-medium text-[var(--text-muted)] mb-1 sm:mb-2 group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300 flex items-center justify-between">
                                <div className="flex items-center">
                                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-2 group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                    <polyline points="14 2 14 8 20 8"></polyline>
                                    <line x1="16" y1="13" x2="8" y2="13"></line>
                                    <line x1="16" y1="17" x2="8" y2="17"></line>
                                    <polyline points="10 9 9 9 8 9"></polyline>
                                  </svg>
                                  {t("worldBook.contentPreview")}
                                </div>
                                <span className="px-1.5 sm:px-2 py-0.5 sm:py-1 bg-[var(--accent-soft)] hover:bg-[var(--accent-2-soft)] text-[var(--accent-strong)] hover:text-[var(--accent-2-strong)] rounded-md transition-all duration-300 text-[10px] sm:text-xs font-medium shadow-lg hover:shadow-[var(--shadow)] border border-[var(--border-strong)] inline-flex items-center opacity-0 group-hover/expanded:opacity-100">
                                  <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-0.5 sm:mr-1">
                                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                  </svg>
                                  {t("worldBook.edit")}
                                </span>
                              </h4>
                              <div className="bg-[var(--surface-3)] border border-[var(--border)] rounded-md p-2 sm:p-3 text-xs sm:text-sm text-[var(--text)] max-h-24 sm:max-h-32 overflow-y-auto fantasy-scrollbar group-hover/expanded:border-[var(--accent)] transition-all duration-300 group-hover/expanded:shadow-inner whitespace-pre-wrap">
                                {entry.content ? entry.content.split("\n").map((line, i) => (
                                  <React.Fragment key={i}>
                                    {line}
                                    {i < entry.content.split("\n").length - 1 && <br />}
                                  </React.Fragment>
                                )) : t("worldBook.noContent")}
                              </div>
                            </div>
                            
                            {entry.secondary_keys.length > 0 && (
                              <div>
                                <h4 className="text-xs sm:text-sm font-medium text-[var(--text-muted)] mb-1 sm:mb-2 mt-2 sm:mt-3 group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300 flex items-center">
                                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 sm:mr-2 group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">
                                    <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
                                    <line x1="7" y1="7" x2="7.01" y2="7"></line>
                                  </svg>
                                  {t("worldBook.secondaryKeywords")}
                                </h4>
                                <div className="flex flex-wrap gap-1 sm:gap-1.5">
                                  {entry.secondary_keys.map((key, i) => (
                                    <span 
                                      key={i} 
                                      className="inline-flex items-center text-[10px] sm:text-xs bg-[var(--accent-2-soft)] backdrop-blur-sm border border-[var(--border)] text-[var(--accent-2-strong)] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-medium hover:bg-[var(--accent-soft)] hover:border-[var(--accent)] transition-all duration-200"
                                      title={key}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-[var(--accent-2-strong)] rounded-full mr-1 sm:mr-2"></span>
                                      <span className="truncate max-w-[60px] sm:max-w-[100px]">{key}</span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                            
                            <div className="grid grid-cols-2 gap-2 sm:gap-4 text-[10px] sm:text-xs mt-2 sm:mt-3 bg-[var(--surface-2)] p-2 sm:p-3 rounded-md border border-[var(--border)] group-hover/expanded:border-[var(--border)] transition-all duration-300">
                              <div>
                                <span className="text-[var(--text-muted)] group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">{t("worldBook.selectiveMatching")}</span>
                                <span className="ml-1 sm:ml-2 text-[var(--text)]">{entry.selective ? t("worldBook.yes") : t("worldBook.no")}</span>
                              </div>
                              <div>
                                <span className="text-[var(--text-muted)] group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">{t("worldBook.tokenCount")}</span>
                                <span className="ml-1 sm:ml-2 text-[var(--text)]">{entry.tokens || t("worldBook.notCalculated")}</span>
                              </div>
                              <div>
                                <span className="text-[var(--text-muted)] group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">{t("worldBook.lastUpdated")}</span>
                                <span className="ml-1 sm:ml-2 text-[var(--text)]">
                                  {new Date(entry.lastUpdated).toLocaleDateString()}
                                </span>
                              </div>
                              <div>
                                <span className="text-[var(--text-muted)] group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">{t("worldBook.totalKeywords")}</span>
                                <span className="ml-1 sm:ml-2 text-[var(--text)]">{entry.keyCount + entry.secondaryKeyCount}</span>
                              </div>
                              {entry.isImported && entry.importedAt && (
                                <div className="col-span-2">
                                  <span className="text-[var(--text-muted)] group-hover/expanded:text-[var(--accent-strong)] transition-colors duration-300">{t("worldBook.importedAt")}</span>
                                  <span className="ml-1 sm:ml-2 text-[var(--text)]">
                                    {new Date(entry.importedAt).toLocaleDateString()}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          
          {entries.length === 0 && (
            <div className="flex flex-col items-center justify-center h-64 text-[var(--text-muted)]">
              <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" className="mb-4 opacity-50">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
              <p className={`text-lg mb-2 ${fontClass}`}>{t("worldBook.noEntries")}</p>
              <p className={`text-sm opacity-70 ${fontClass}`}>{t("worldBook.noEntriesDescription")}</p>
            </div>
          )}
        </div>
      </div>
      
      <WorldBookEntryEditor
        isOpen={isEditModalOpen}
        editingEntry={editingEntry}
        isSaving={isSaving}
        onClose={() => {
          setIsEditModalOpen(false);
          setEditingEntry(null);
        }}
        onSave={handleSaveEntry}
        onEntryChange={setEditingEntry}
      />
      
      <ImportWorldBookModal
        isOpen={isImportModalOpen}
        characterId={characterId}
        onClose={() => setIsImportModalOpen(false)}
        onImportSuccess={() => {
          setIsImportModalOpen(false);
          loadWorldBookData();
        }}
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
