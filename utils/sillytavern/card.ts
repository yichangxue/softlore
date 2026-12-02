import { CharacterData } from "@/lib/models/character-model";

/**
 * SillyTavern 角色卡（Character Card）v1 / v2 / v3 的形状适配。
 *
 * 参考实现：
 * - `src/character-card-parser.js` —— PNG chunk 读写，v2 用 `chara`、v3 用 `ccv3`，
 *   **读的时候 ccv3 优先**；写的时候把 payload 的 spec 改成 v3 后两个 chunk 都写。
 * - `public/scripts/char-data.js` —— `v2CharData` 字段表。
 * - `spec`：`{"spec":"chara_card_v2","spec_version":"2.0","data":{...}}`；
 *   v3 同形状，`spec_version` 落在 3.x；更老的是裸对象（没有 spec/data 包装）。
 *
 * 三种都要能吃进来，且**不丢 Softlore 用不到的字段**：`data` 里原样保留、
 * 顶层（v1 的全部字段、v3 的 legacy 副本、`avatar`/`chat`/`create_date` 之类）也原样保留。
 * 存储形状统一成"v3 卡 + 顶层镜像"，这样 `lib/core/character.ts`、
 * `function/character/list.ts` 这些按 `record.data.data?.x || record.data.x` 读的地方不用改。
 */

export type CharacterCardVersion = "v3" | "v2" | "v1";

export const CARD_SPEC_V3 = "chara_card_v3";
export const CARD_SPEC_V2 = "chara_card_v2";
export const CARD_SPEC_VERSION_V3 = "3.0";
export const CARD_SPEC_VERSION_V2 = "2.0";

/** 字符串型字段（缺省补空串）。 */
const STRING_FIELDS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
  "post_history_instructions",
  "creator",
  "character_version",
  "nickname",
  "source",
] as const;

/**
 * 数值型字段。
 *
 * `creation_date` / `modification_date` 在卡规范里是 unix 毫秒数，**不能**当字符串处理
 * （被 `String()` 一转，ST 那边读到的就是 "1700000000000"）。类型不认识的一律原样留着。
 */
const NUMBER_FIELDS = ["creation_date", "modification_date"] as const;

/** 数组型字段（缺省补空数组）。 */
const ARRAY_FIELDS = ["alternate_greetings", "tags", "group_only_greetings"] as const;

/** 交给上层读取的字段名，顺序即 `readCharacterCardFields` 的返回顺序。 */
export const CARD_DATA_FIELDS = [
  ...STRING_FIELDS,
  ...ARRAY_FIELDS,
  "extensions",
  "character_book",
  "assets",
] as const;

/**
 * 顶层镜像字段：写入 `record.data` 时同时铺一份到顶层。
 *
 * 不是为了好看 —— `lib/core/character.ts:24-31` 和 `function/character/list.ts:11-23`
 * 是 `data.data?.x || data.x` 两路兜底的，镜像能保证任何一路都能读到。
 */
const TOP_LEVEL_MIRRORS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "tags",
  "avatar",
] as const;

export interface NormalizedCharacterCard {
  version: CharacterCardVersion;
  /** 解析后的规范 spec（v1 会被提升成 v2 语义）。 */
  spec: typeof CARD_SPEC_V2 | typeof CARD_SPEC_V3;
  spec_version: string;
  /** v2/v3 的 `data`，未知字段原样保留。 */
  data: Record<string, any>;
  /** 除 `data` 之外的顶层字段（v1 的全部内容、v3 的 legacy 副本、avatar/chat 等）。 */
  topLevel: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  // 有些卡把 alternate_greetings 写成 | 分隔的字符串
  if (typeof value === "string" && value.trim() !== "") {
    return value.split("|").map(item => item.trim()).filter(Boolean);
  }
  return [];
}

/**
 * 判断卡是 v3 / v2 / v1。
 *
 * 判定顺序和 SillyTavern 一致：先看 `spec`，再看 `spec_version` 主版本号，
 * 都没有 `data` 包装就是 v1（裸对象）。
 */
export function detectCharacterCardVersion(raw: unknown): CharacterCardVersion {
  if (!isPlainObject(raw)) return "v1";

  if (raw.spec === CARD_SPEC_V3) return "v3";
  if (raw.spec === CARD_SPEC_V2) return "v2";

  const major = Number.parseInt(String(raw.spec_version ?? ""), 10);
  if (Number.isFinite(major)) {
    if (major >= 3) return "v3";
    if (major === 2) return "v2";
  }

  // spec 没写但形状是 v2/v3 的卡（第三方工具常见）
  if (isPlainObject(raw.data)) return "v2";

  return "v1";
}

/**
 * 把任意版本的卡规整成统一形状。
 *
 * 不抛错：缺字段补默认值，多余的字段一律留着。
 */
export function normalizeCharacterCard(raw: unknown): NormalizedCharacterCard {
  if (!isPlainObject(raw)) {
    throw new Error("角色卡内容不是一个 JSON 对象");
  }

  const version = detectCharacterCardVersion(raw);
  const hasDataWrapper = isPlainObject(raw.data);

  // v1 裸对象：整个对象就是 data 的内容
  const sourceData: Record<string, any> = hasDataWrapper ? { ...raw.data } : { ...raw };
  // v1 没有 data 包装，顶层字段已经进了 data，就不再重复算作 topLevel 里的"遗留字段"
  const topLevel: Record<string, unknown> = { ...raw };
  delete topLevel.data;
  if (version === "v1") {
    // 裸对象就是 v1 卡的全部内容；镜像会在下面的 fill 里补齐
    delete topLevel.spec;
    delete topLevel.spec_version;
  }

  const data = normalizeCardData(sourceData);

  return {
    version,
    spec: version === "v3" ? CARD_SPEC_V3 : CARD_SPEC_V2,
    spec_version: version === "v3" ? CARD_SPEC_VERSION_V3 : CARD_SPEC_VERSION_V2,
    data,
    topLevel,
  };
}

/** 补齐知道的字段，其它键原样保留。 */
function normalizeCardData(source: Record<string, any>): Record<string, any> {
  const data: Record<string, any> = { ...source };

  for (const field of STRING_FIELDS) {
    data[field] = toStringValue(data[field]);
  }
  for (const field of ARRAY_FIELDS) {
    data[field] = toStringArray(data[field]);
  }
  for (const field of NUMBER_FIELDS) {
    // 数值字段：认识的数字留着，缺省就不写（不凭空造一个时间戳）
    const raw = data[field];
    if (raw === undefined || raw === null) continue;
    const parsed = typeof raw === "number" ? raw : Number(raw);
    data[field] = Number.isFinite(parsed) ? parsed : raw;
  }

  if (!isPlainObject(data.extensions)) data.extensions = {};
  if (data.character_book != null && !isPlainObject(data.character_book)) {
    // 有的卡把 character_book 写成数组，包一层让它符合规范
    data.character_book = { entries: data.character_book };
  }
  if (Array.isArray(data.assets)) {
    data.assets = data.assets.filter(isPlainObject);
  }

  return data;
}

/**
 * 规整后的卡 → 需要落库的对象。
 *
 * 形状：`{ ...顶层遗留字段, spec, spec_version, data, 顶层镜像 }`。
 * 选这个形状而不是只存 `data`：老记录与新记录共用同一套读取逻辑，
 * 谁都不用为了 v3 卡改读取路径（读取本来就是 `data.data?.x || data.x`）。
 */
export function toStoredCharacterCard(card: NormalizedCharacterCard): Record<string, unknown> {
  const stored: Record<string, unknown> = { ...card.topLevel };
  stored.spec = card.spec;
  stored.spec_version = card.spec_version;
  stored.data = card.data;

  for (const field of TOP_LEVEL_MIRRORS) {
    const current = stored[field];
    if (current === undefined || current === null || current === "") {
      if (field === "avatar") continue;
      stored[field] = card.data[field];
    }
  }
  // v1 卡的创作者备注在顶层叫 creatorcomment，v2/v3 在 data.creator_notes
  if (stored.creatorcomment === undefined || stored.creatorcomment === null || stored.creatorcomment === "") {
    const fromTopLevel = typeof card.topLevel.creatorcomment === "string" ? card.topLevel.creatorcomment : "";
    stored.creatorcomment = fromTopLevel || card.data.creator_notes;
  }
  if (typeof stored.avatar !== "string") stored.avatar = "";

  return stored;
}

/** 规整后的卡 → Softlore 的 `CharacterData`（界面/提示词直接用的那一层）。 */
export function toCharacterData(card: NormalizedCharacterCard): CharacterData {
  const data = card.data;
  const creatorcomment =
    (typeof card.topLevel.creatorcomment === "string" ? card.topLevel.creatorcomment : "") ||
    toStringValue(data.creator_notes);

  return {
    name: toStringValue(data.name) || "Unknown Character",
    description: toStringValue(data.description),
    personality: toStringValue(data.personality),
    first_mes: toStringValue(data.first_mes),
    scenario: toStringValue(data.scenario),
    mes_example: toStringValue(data.mes_example),
    creatorcomment,
    avatar: toStringValue(card.topLevel.avatar),
    creator_notes: toStringValue(data.creator_notes),
    alternate_greetings: toStringArray(data.alternate_greetings),
    tags: toStringArray(data.tags),
    creator: toStringValue(data.creator),
    character_version: toStringValue(data.character_version),
    system_prompt: toStringValue(data.system_prompt),
    post_history_instructions: toStringValue(data.post_history_instructions),
  };
}

/** 从已落库的记录里取出规整形状（导出、迁移时用）。 */
export function normalizeStoredCard(stored: Record<string, any>): NormalizedCharacterCard {
  return normalizeCharacterCard(stored);
}

export interface BuildCardOptions {
  /** 导出版本，默认 v3（SillyTavern 自己导出的就是 v3）。 */
  version?: "v3" | "v2";
  /** 顶层遗留字段（avatar/chat/create_date…），会原样带上。 */
  topLevel?: Record<string, unknown>;
}

/**
 * 组装一张可以写进 PNG 的角色卡。
 *
 * 和 SillyTavern `write()` 的做法一致：把 payload 的 `spec` 改成目标版本的
 * `chara_card_v3` / `chara_card_v2`，`data` 原样带走 —— 于是"我们自己写的卡"
 * 再被 ST 读进来不会因为 spec 与形状不一致而错乱。
 */
export function buildCharacterCard(
  data: Record<string, any>,
  options: BuildCardOptions = {},
): Record<string, unknown> {
  const version = options.version ?? "v3";
  const cardData: Record<string, any> = { ...data };

  if (version === "v3") {
    if (cardData.group_only_greetings === undefined) cardData.group_only_greetings = [];
  } else {
    delete cardData.group_only_greetings;
    delete cardData.nickname;
  }

  return {
    ...(options.topLevel ?? {}),
    spec: version === "v3" ? CARD_SPEC_V3 : CARD_SPEC_V2,
    spec_version: version === "v3" ? CARD_SPEC_VERSION_V3 : CARD_SPEC_VERSION_V2,
    data: cardData,
  };
}

