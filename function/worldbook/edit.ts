import { WorldBookOperations } from "@/lib/data/roleplay/world-book-operation";
import { WorldBookEntry } from "@/lib/models/world-book-model";

/**
 * 保存一条世界书条目。
 *
 * 关键点：**在已有条目上合并，而不是从界面字段重建**。
 *
 * 之前的实现是拿编辑器的十几个字段拼出一个新条目整条覆盖 —— 从 SillyTavern 导进来的
 * `probability / group / role / scanDepth / sticky / cooldown / matchWholeWords / …`
 * 以及 `extensions` 里的自定义键，用户只是在界面上改了一个关键词，就全没了，
 * 而且没有任何提示。改成"读现有 → 覆盖用户改过的字段"，没碰的字段原样留着。
 */
export async function saveAdvancedWorldBookEntry(
  characterId: string,
  entry: Partial<WorldBookEntry> & {
    entry_id: string;
    keys: string[];
    content: string;
  },
) {
  if (!characterId) {
    throw new Error("Character ID is required");
  }

  try {
    const now = Date.now();
    const entryId = entry.entry_id;

    const worldBook = await WorldBookOperations.getWorldBook(characterId) || {};
    const existing = (worldBook[entryId] ?? {}) as WorldBookEntry;

    const filterKeys = (value: string[] | undefined) => (value ?? []).filter(key => key.trim() !== "");

    const position = entry.position ?? existing.position ?? 4;
    const depth = entry.depth ?? existing.depth ?? 1;

    const updatedEntry: WorldBookEntry = {
      ...existing,
      content: entry.content.trim(),
      keys: filterKeys(entry.keys),
      secondary_keys: filterKeys(entry.secondary_keys ?? existing.secondary_keys),
      selective: entry.selective ?? existing.selective ?? false,
      constant: entry.constant ?? existing.constant ?? false,
      position,
      insertion_order: entry.insertion_order ?? existing.insertion_order ?? 0,
      enabled: entry.enabled ?? existing.enabled ?? true,
      use_regex: entry.use_regex ?? existing.use_regex ?? false,
      depth,
      comment: entry.comment?.trim() ?? existing.comment ?? "",
      tokens: entry.tokens ?? existing.tokens,
      extensions: {
        ...existing.extensions,
        ...entry.extensions,
        position: typeof position === "number" ? position : 4,
        depth,
        updatedAt: now,
        createdAt: existing.extensions?.createdAt ?? entry.extensions?.createdAt ?? now,
      },
    };

    worldBook[entryId] = updatedEntry;

    const result = await WorldBookOperations.updateWorldBook(characterId, worldBook);

    return {
      success: result,
      entryId,
      entry: updatedEntry,
    };
  } catch (error: any) {
    console.error("Failed to save advanced world book entry:", error);
    throw new Error(`Failed to save advanced world book entry: ${error.message}`);
  }
}
