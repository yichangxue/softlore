import { WorldBookOperations } from "@/lib/data/roleplay/world-book-operation";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import { v4 as uuidv4 } from "uuid";
import { saveAsGlobalWorldBook } from "./global";
import { normalizeWorldBookJson, toWorldBookEntry } from "@/utils/sillytavern/worldbook";

export interface ImportWorldBookResult {
  success: boolean;
  message: string;
  importedCount: number;
  skippedCount: number;
  errors: string[];
  globalId?: string;
  /** 识别到的文件形状，用来在界面上说人话。 */
  sourceShape?: string;
  /** 带过来的 SillyTavern 独有字段数量（让用户知道没丢东西）。 */
  preservedFieldCount?: number;
}

export async function importWorldBookFromJson(
  characterId: string,
  jsonData: any,
  options?: {
    saveAsGlobal?: boolean;
    globalName?: string;
    globalDescription?: string;
    sourceCharacterName?: string;
  },
): Promise<ImportWorldBookResult> {
  if (!characterId) {
    throw new Error("Character ID is required");
  }

  const result: ImportWorldBookResult = {
    success: false,
    message: "",
    importedCount: 0,
    skippedCount: 0,
    errors: [],
  };

  try {
    const validation = validateWorldBookJson(jsonData);
    if (!validation.valid) {
      result.errors = validation.errors;
      result.message = "Invalid JSON format";
      return result;
    }

    const normalized = normalizeWorldBookJson(jsonData);
    result.sourceShape = normalized.shape;

    const worldBook = await WorldBookOperations.getWorldBook(characterId) || {};
    const now = Date.now();
    let preservedFieldCount = 0;

    for (const rawEntry of normalized.entries) {
      try {
        // 映射只做「改名」，ST 独有字段全部进 stExtra，一个都不丢
        const entry = toWorldBookEntry(rawEntry);

        if (!entry.content.trim() && entry.keys.length === 0) {
          result.skippedCount++;
          continue;
        }

        const entryId = `entry_${uuidv4()}`;
        preservedFieldCount += Object.keys(entry.stExtra ?? {}).length;

        const worldBookEntry: WorldBookEntry = {
          ...entry,
          content: entry.content.trim(),
          comment: (entry.comment ?? "").trim(),
          tokens: undefined,
          extensions: {
            ...entry.extensions,
            position: typeof entry.position === "number" ? entry.position : 0,
            depth: entry.depth ?? 4,
            createdAt: entry.extensions?.createdAt ?? now,
            updatedAt: now,
            imported: true,
            importedAt: now,
          },
        };

        worldBook[entryId] = worldBookEntry;
        result.importedCount++;
      } catch (error: any) {
        result.errors.push(`Failed to import entry: ${error.message}`);
        result.skippedCount++;
      }
    }

    result.preservedFieldCount = preservedFieldCount;

    // 文件级的 name / 其余顶层键也留着，导出时能原样还原（ST 只用 name 做书签）
    if (normalized.name || Object.keys(normalized.extra).length > 0) {
      const current = await WorldBookOperations.getWorldBookSettings(characterId);
      const stMeta = (current.metadata?.sillyTavern ?? {}) as Record<string, any>;
      await WorldBookOperations.updateWorldBookSettings(characterId, {
        metadata: {
          ...current.metadata,
          sillyTavern: {
            ...stMeta,
            ...(normalized.name ? { name: normalized.name } : {}),
            ...(Object.keys(normalized.extra).length > 0
              ? { extra: { ...(stMeta.extra ?? {}), ...normalized.extra } }
              : {}),
          },
        },
      });
    }

    if (result.importedCount > 0) {
      const updateResult = await WorldBookOperations.updateWorldBook(characterId, worldBook);
      if (updateResult) {
        result.success = true;
        result.message = `Successfully imported ${result.importedCount} entries`;

        if (options?.saveAsGlobal && options.globalName) {
          try {
            const globalResult = await saveAsGlobalWorldBook(
              characterId,
              options.globalName,
              options.globalDescription,
              options.sourceCharacterName,
            );
            if (globalResult.success && globalResult.globalId) {
              result.globalId = globalResult.globalId;
              result.message += ` and saved as global world book "${options.globalName}"`;
            }
          } catch (globalError: any) {
            result.errors.push(`Failed to save as global: ${globalError.message}`);
          }
        }
      } else {
        result.success = false;
        result.message = "Failed to save imported entries";
      }
    } else {
      result.success = false;
      result.message = "No valid entries found to import";
    }

    return result;
  } catch (error: any) {
    console.error("Failed to import world book:", error);
    result.errors.push(error.message);
    result.message = `Import failed: ${error.message}`;
    return result;
  }
}

export function validateWorldBookJson(jsonData: any): { valid: boolean; errors: string[] } {
  if (!jsonData || typeof jsonData !== "object") {
    return { valid: false, errors: ["Invalid JSON: Root must be an object"] };
  }

  try {
    const { entries } = normalizeWorldBookJson(jsonData);
    if (entries.length === 0) {
      return { valid: false, errors: ["No entries found in the provided data"] };
    }

    const hasContent = entries.some(entry => {
      const content = typeof entry.content === "string" ? entry.content : "";
      const keys = Array.isArray(entry.key)
        ? entry.key
        : Array.isArray(entry.keys)
          ? entry.keys
          : [];
      return content.trim() !== "" || keys.length > 0;
    });

    if (!hasContent) {
      return { valid: false, errors: ["No valid entries found with content or keys"] };
    }

    return { valid: true, errors: [] };
  } catch (error: any) {
    return { valid: false, errors: [error.message] };
  }
}
