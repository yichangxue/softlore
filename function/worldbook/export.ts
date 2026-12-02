import { WorldBookOperations } from "@/lib/data/roleplay/world-book-operation";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import { toStWorldBookJson } from "@/utils/sillytavern/worldbook";

/**
 * 世界书导出 —— 输出 SillyTavern 的世界书文件形状。
 *
 * ST 的 `importWorldInfo` 只认 `entries`（world-info.js:5850），键是 uid 的字符串，
 * 条目字段名就是 `newWorldInfoEntryDefinition` 里的名字。所以这里：
 * `keys → key`、`secondary_keys → keysecondary`、`insertion_order → order`、
 * `enabled → !disable`，ST 独有字段从 `stExtra` 原样铺回。
 */

export interface ExportWorldBookResult {
  characterId: string;
  json: string;
  data: Record<string, unknown>;
  entryCount: number;
}

export async function buildWorldBookExport(
  characterId: string,
  options: { name?: string } = {},
): Promise<ExportWorldBookResult> {
  const worldBook = await WorldBookOperations.getWorldBook(characterId) || {};
  const entries = Object.values(worldBook) as WorldBookEntry[];

  // 导入时记下的文件级信息（世界书名字、顶层额外键）原样还回去
  const settings = await WorldBookOperations.getWorldBookSettings(characterId);
  const stMeta = (settings.metadata?.sillyTavern ?? {}) as Record<string, any>;

  const data = toStWorldBookJson(entries, {
    name: options.name ?? stMeta.name,
    extra: stMeta.extra,
  });

  return {
    characterId,
    json: JSON.stringify(data, null, 2),
    data,
    entryCount: entries.length,
  };
}
