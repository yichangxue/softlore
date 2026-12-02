import { parseCharacterCard } from "@/utils/character-parser";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { setBlob } from "@/lib/data/local-storage";
import { WorldBookOperations } from "@/lib/data/roleplay/world-book-operation";
import { RegexScriptOperations } from "@/lib/data/roleplay/regex-script-operation";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import {
  normalizeCharacterCard,
  toStoredCharacterCard,
  toCharacterData,
  CharacterCardVersion,
} from "@/utils/sillytavern/card";
import { toWorldBookEntry } from "@/utils/sillytavern/worldbook";
import { toRegexScript } from "@/utils/sillytavern/regex";
import { v4 as uuidv4 } from "uuid";

export interface CharacterUploadResult {
  success: boolean;
  characterId: string;
  characterData: Record<string, any>;
  imagePath: string;
  hasWorldBook: boolean;
  hasRegexScripts: boolean;
  /** 识别到的卡版本（v3 / v2 / v1），便于界面给出提示、也方便排查"为什么字段没读到"。 */
  cardVersion: CharacterCardVersion;
  /** 实际导入的世界书条目数。 */
  worldBookEntryCount: number;
  /** 实际导入的正则脚本数。 */
  regexScriptCount: number;
  alternateGreetingCount: number;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 角色卡的 `character_book` 可能有两种形态：
 * - `entries` 是字典（SillyTavern 自己写出来的卡就是这样，键是 uid）
 * - `entries` 是数组（v2 卡规范，也是不少第三方工具的输出）
 */
function extractCardBookEntries(cardData: Record<string, any>): Record<string, any>[] {
  const book = cardData.character_book;
  if (!isPlainObject(book)) return [];

  const entries = book.entries;
  if (Array.isArray(entries)) return entries.filter(isPlainObject);
  if (isPlainObject(entries)) {
    return Object.keys(entries)
      .sort((a, b) => Number(a) - Number(b))
      .map(key => entries[key])
      .filter(isPlainObject);
  }
  return [];
}

/**
 * 卡里的正则脚本一般挂在 `data.extensions.regex_scripts`；
 * v1 裸对象卡则挂在顶层 `extensions.regex_scripts`。数组和字典两种写法都认。
 */
function extractCardRegexScripts(cardData: Record<string, any>, topLevel: Record<string, any>): Record<string, any>[] {
  const candidates = [cardData.extensions?.regex_scripts, topLevel.extensions?.regex_scripts];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter(isPlainObject);
    if (isPlainObject(candidate)) {
      return Object.values(candidate).filter(isPlainObject);
    }
  }
  return [];
}

export async function handleCharacterUpload(file: File): Promise<CharacterUploadResult> {
  if (!file || !file.name.toLowerCase().endsWith(".png")) {
    throw new Error("Unsupported or missing file.");
  }

  try {
    const characterData = await parseCharacterCard(file);
    const rawCard = JSON.parse(characterData);

    // 三类卡统一规整：v3 优先（由 ccv3 chunk 决定），其次 v2，最后裸对象
    const card = normalizeCharacterCard(rawCard);
    const characterJson = toStoredCharacterCard(card);

    // 同一个毫秒导入两张卡时，纯时间戳会撞 id 并互相覆盖
    const characterId = `char_${Date.now()}_${uuidv4().slice(0, 8)}`;
    const imagePath = `${characterId}.png`;

    const bookEntries = extractCardBookEntries(card.data);
    if (bookEntries.length > 0) {
      const worldBook: Record<string, WorldBookEntry> = {};
      bookEntries.forEach((rawEntry, index) => {
        worldBook[`entry_${index}`] = toWorldBookEntry(rawEntry);
      });
      await WorldBookOperations.updateWorldBook(characterId, worldBook);
    }

    const regexScripts = extractCardRegexScripts(card.data, card.topLevel as Record<string, any>);
    const now = Date.now();
    if (regexScripts.length > 0) {
      const mapped = regexScripts.map((script, index) =>
        toRegexScript(script, {
          scriptKey: `script_${index}_${uuidv4().slice(0, 8)}`,
          importedAt: now,
        }));
      await RegexScriptOperations.updateRegexScripts(characterId, mapped);
    }

    await LocalCharacterRecordOperations.createCharacter(
      characterId,
      characterJson as any,
      imagePath,
    );

    await setBlob(imagePath, file);

    const characterViewModel = toCharacterData(card);

    return {
      success: true,
      characterId,
      characterData: characterJson,
      imagePath,
      hasWorldBook: bookEntries.length > 0,
      hasRegexScripts: regexScripts.length > 0,
      cardVersion: card.version,
      worldBookEntryCount: bookEntries.length,
      regexScriptCount: regexScripts.length,
      alternateGreetingCount: characterViewModel.alternate_greetings.length,
    };
  } catch (error: any) {
    console.error("Failed to parse character data:", error);
    throw new Error(`Failed to parse character data: ${error.message}`);
  }
}
