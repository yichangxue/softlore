import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { WorldBookOperations } from "@/lib/data/roleplay/world-book-operation";
import { RegexScriptOperations } from "@/lib/data/roleplay/regex-script-operation";
import { getBlob } from "@/lib/data/local-storage";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import { RegexScript } from "@/lib/models/regex-script-model";
import {
  buildCharacterCard,
  normalizeStoredCard,
  toCharacterData,
  CharacterCardVersion,
} from "@/utils/sillytavern/card";
import { toCardBook } from "@/utils/sillytavern/worldbook";
import { toStRegexJson } from "@/utils/sillytavern/regex";
import { writeCharacterToPng } from "@/utils/character-parser";

/**
 * 导出角色卡 —— 目标是「SillyTavern 能直接吃」。
 *
 * 导入时世界书和正则被拆进了两个独立的存储（一份随角色保存，一份随正则保存），
 * 导出要把它们重新装回卡里：
 * - 世界书 → `data.character_book`
 * - 正则   → `data.extensions.regex_scripts`
 *
 * 这样用户在 ST 里打开这张卡，世界书和正则脚本都还在。
 */

export interface ExportCharacterCardOptions {
  /** 导出版本，默认 v3（SillyTavern 自己导出的也是 v3）。 */
  version?: "v3" | "v2";
}

export interface ExportedCharacterCard {
  characterId: string;
  cardVersion: CharacterCardVersion;
  /** 卡片 JSON 文本（可直接存成 .json）。 */
  cardJson: string;
  card: Record<string, unknown>;
  worldBookEntryCount: number;
  regexScriptCount: number;
  alternateGreetingCount: number;
}

export async function buildCharacterCardExport(
  characterId: string,
  options: ExportCharacterCardOptions = {},
): Promise<ExportedCharacterCard> {
  const record = await LocalCharacterRecordOperations.getCharacterById(characterId);
  if (!record) {
    throw new Error(`找不到角色：${characterId}`);
  }

  const stored = record.data as Record<string, any>;
  const card = normalizeStoredCard(stored);
  const data: Record<string, any> = { ...card.data };

  // 世界书回填到 character_book
  const worldBook = await WorldBookOperations.getWorldBook(characterId) || {};
  const worldBookEntries = Object.values(worldBook) as WorldBookEntry[];
  if (worldBookEntries.length > 0) {
    data.character_book = {
      ...(card.data.character_book?.name ? { name: card.data.character_book.name } : {}),
      ...toCardBook(worldBookEntries),
      // 卡里原来的名字优先（toCardBook 没传 name 时不会覆盖）
    };
  }

  // 正则回填到 extensions.regex_scripts（ST 读的就是这个键）
  const regexScripts = await RegexScriptOperations.getRegexScripts(characterId) || {};
  const scripts = Object.values(regexScripts) as RegexScript[];
  data.extensions = {
    ...card.data.extensions,
    ...(scripts.length > 0 ? { regex_scripts: toStRegexJson(scripts) } : {}),
  };

  const version = options.version ?? "v3";
  const exported = buildCharacterCard(data, { version, topLevel: card.topLevel });

  const view = toCharacterData(card);
  return {
    characterId,
    cardVersion: card.version,
    cardJson: JSON.stringify(exported),
    card: exported,
    worldBookEntryCount: worldBookEntries.length,
    regexScriptCount: scripts.length,
    alternateGreetingCount: view.alternate_greetings.length,
  };
}

/** 组装成带元数据的 PNG（沿用原立绘，重写 tEXt chunk）。拿不到原图时返回 null。 */
export async function buildCharacterCardPng(
  characterId: string,
  options: ExportCharacterCardOptions = {},
): Promise<Blob | null> {
  const record = await LocalCharacterRecordOperations.getCharacterById(characterId);
  if (!record) {
    throw new Error(`找不到角色：${characterId}`);
  }

  const image = await getBlob(record.imagePath);
  if (!image) return null;

  const { card } = await buildCharacterCardExport(characterId, options);
  return writeCharacterToPng(image, JSON.stringify(card));
}
