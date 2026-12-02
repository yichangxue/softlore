import {
  WorldBookEntry,
  WorldBookSourceShape,
} from "@/lib/models/world-book-model";

/**
 * SillyTavern 世界书（World Info）的数据形状适配。
 *
 * 参考实现：`public/scripts/world-info.js`（v1.19.1）
 * - 字段与默认值：`newWorldInfoEntryDefinition`（world-info.js:4082）
 * - 新旧格式：`{ entries: { "0": {...} } }` 与 `{ entries: [...] }` / 裸数组
 * - 导出：ST 的 import 只认 `entries`，值里的字段名即 entry 定义里的名字
 *
 * 设计原则：**认识的字段映射成 Softlore 的名字，不认识的字段原样带走**。
 * 后者全部进 `stExtra`，导出时先铺 `stExtra` 再覆盖映射字段，
 * 这样「导入 → 编辑 → 导出」不会掉任何 ST 字段。
 */

/** ST 世界书条目的默认值，与 `newWorldInfoEntryDefinition` 逐项对齐。 */
export const ST_WORLD_INFO_DEFAULTS = {
  key: [] as string[],
  keysecondary: [] as string[],
  comment: "",
  content: "",
  constant: false,
  vectorized: false,
  selective: true,
  selectiveLogic: 0,
  addMemo: false,
  order: 100,
  position: 0,
  disable: false,
  ignoreBudget: false,
  excludeRecursion: false,
  preventRecursion: false,
  matchPersonaDescription: false,
  matchCharacterDescription: false,
  matchCharacterPersonality: false,
  matchCharacterDepthPrompt: false,
  matchScenario: false,
  matchCreatorNotes: false,
  delayUntilRecursion: 0,
  probability: 100,
  useProbability: true,
  depth: 4,
  outletName: "",
  group: "",
  groupOverride: false,
  groupWeight: 100,
  scanDepth: null,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: "",
  role: 0,
  sticky: null,
  cooldown: null,
  delay: null,
  characterFilterNames: [] as string[],
  characterFilterTags: [] as string[],
  characterFilterExclude: false,
  triggers: [] as string[],
} as const;

/**
 * ST 的 `newWorldInfoEntryTemplate` 会排除带 `excludeFromTemplate` 的字段，
 * 它们只在 --character-filter 之类的高级开关打开时才出现，属于"有则保留、无则不写"。
 * 导出时不给默认值，避免凭空给用户的每条世界书都加上一堆过滤器字段。
 */
const ST_EXCLUDED_FROM_TEMPLATE = new Set([
  "characterFilterNames",
  "characterFilterTags",
  "characterFilterExclude",
  "triggers",
]);

const ST_EXPORT_DEFAULTS: Record<string, unknown> = Object.fromEntries(
  Object.entries(ST_WORLD_INFO_DEFAULTS).filter(([key]) => !ST_EXCLUDED_FROM_TEMPLATE.has(key)),
);

/** SillyTavern 侧使用、需要改名映射到 Softlore 的字段。 */
const ST_ALIASED_FIELDS = new Set(["key", "keysecondary", "order", "disable"]);

/** Softlore 自己的字段名（已由类型化字段承载，不进 `stExtra`）。 */
const SOFTLORE_OWN_FIELDS = new Set([
  "entry_id",
  "id",
  "uid",
  "content",
  "keys",
  "secondary_keys",
  "selective",
  "constant",
  "position",
  "insertion_order",
  "enabled",
  "use_regex",
  "depth",
  "comment",
  "tokens",
  "extensions",
  "stExtra",
]);

export interface NormalizedWorldBook {
  shape: WorldBookSourceShape;
  /** 未做映射的原始条目，顺序保持文件里的顺序。 */
  entries: Record<string, any>[];
  /** 世界书名字（有的导出文件带 `name`）。 */
  name?: string;
  /** 顶层其余字段，导出时原样带回。 */
  extra: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 看起来像不像一条世界书条目：有内容或有触发词。 */
function looksLikeEntry(value: unknown): value is Record<string, any> {
  if (!isPlainObject(value)) return false;
  return (
    "content" in value ||
    "key" in value ||
    "keys" in value ||
    "comment" in value
  );
}

/**
 * 识别并拆开世界书 JSON 的各种形状。
 *
 * 支持：
 * - `{ entries: { "0": {...} } }`      SillyTavern 新格式（也是它导出的格式）
 * - `{ entries: [...] }`               角色卡 character_book、部分第三方导出
 * - `[...]`                            老格式裸数组
 * - `{ worldBook: [...] }`             Softlore 历史格式
 * - `{ "0": {...} }`                   以 uid 为键的裸 map
 */
export function normalizeWorldBookJson(json: unknown): NormalizedWorldBook {
  if (Array.isArray(json)) {
    return { shape: "bare-array", entries: json.filter(looksLikeEntry), extra: {} };
  }

  if (!isPlainObject(json)) {
    throw new Error("世界书 JSON 的根节点必须是对象或数组");
  }

  const { entries, ...rest } = json;

  if (Array.isArray(entries)) {
    return {
      shape: "entries-array",
      entries: entries.filter(looksLikeEntry),
      name: typeof rest.name === "string" ? rest.name : undefined,
      extra: omitKeys(rest, ["name"]),
    };
  }

  if (isPlainObject(entries)) {
    return {
      shape: "sillytavern-entries",
      entries: Object.keys(entries)
        .sort(compareUidKeys)
        .map(key => entries[key])
        .filter(looksLikeEntry),
      name: typeof rest.name === "string" ? rest.name : undefined,
      extra: omitKeys(rest, ["name"]),
    };
  }

  if (Array.isArray(json.worldBook)) {
    return {
      shape: "world-book-array",
      entries: (json.worldBook as unknown[]).filter(looksLikeEntry),
      name: typeof rest.name === "string" ? rest.name : undefined,
      extra: omitKeys(rest, ["name", "worldBook"]),
    };
  }

  const uidKeys = Object.keys(json).filter(key => /^\d+$/.test(key));
  if (uidKeys.length > 0 && uidKeys.every(key => looksLikeEntry(json[key]))) {
    return {
      shape: "uid-map",
      entries: uidKeys.sort(compareUidKeys).map(key => json[key]),
      extra: {},
    };
  }

  throw new Error("无法识别的世界书格式：既没有 entries，也不是条目数组");
}

/** uid 当字符串排会得到 "10" < "9"，这里按数值排，保持文件顺序。 */
function compareUidKeys(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.localeCompare(b);
}

function omitKeys<T extends Record<string, any>>(source: T, keys: string[]): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!keys.includes(key)) result[key] = value;
  }
  return result;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  if (typeof value === "string") {
    return value.split(",").map(item => item.trim()).filter(Boolean);
  }
  return [];
}

/**
 * 把一条原始条目（SillyTavern 世界书 / 角色卡 character_book / Softlore 老数据）
 * 统一成 Softlore 的 `WorldBookEntry`。
 */
export function toWorldBookEntry(raw: Record<string, any>): WorldBookEntry {
  // keys：优先角色卡规范的 keys，其次 ST 的 key
  const keys = "keys" in raw ? toStringArray(raw.keys) : toStringArray(raw.key);
  const secondaryKeys =
    "secondary_keys" in raw ? toStringArray(raw.secondary_keys) : toStringArray(raw.keysecondary);

  const extensions = isPlainObject(raw.extensions) ? { ...raw.extensions } : undefined;

  // position / depth：条目本体优先，角色的 character_book 把这两个塞在 extensions 里
  const position = toNumber(raw.position) ?? toNumber(extensions?.position) ?? 0;
  const depth = toNumber(raw.depth) ?? toNumber(extensions?.depth) ?? ST_WORLD_INFO_DEFAULTS.depth;

  const order =
    toNumber(raw.insertion_order) ?? toNumber(raw.order) ?? ST_WORLD_INFO_DEFAULTS.order;

  // enabled / disable 两个方向都要认，缺省视为启用
  let enabled = true;
  if (typeof raw.enabled === "boolean") enabled = raw.enabled;
  else if (typeof raw.disable === "boolean") enabled = !raw.disable;

  const id = toNumber(raw.id);
  const uid = toNumber(raw.uid);

  const entry: WorldBookEntry = {
    entry_id: typeof raw.entry_id === "string" ? raw.entry_id : undefined,
    id,
    uid,
    content: typeof raw.content === "string" ? raw.content : raw.content == null ? "" : String(raw.content),
    keys,
    secondary_keys: secondaryKeys,
    selective: typeof raw.selective === "boolean" ? raw.selective : true,
    constant: typeof raw.constant === "boolean" ? raw.constant : false,
    position,
    insertion_order: order,
    enabled,
    depth,
    comment: typeof raw.comment === "string" ? raw.comment : "",
    extensions,
  };

  if (typeof raw.use_regex === "boolean") entry.use_regex = raw.use_regex;
  if (typeof raw.tokens === "number") entry.tokens = raw.tokens;

  const stExtra = collectStExtra(raw);
  if (Object.keys(stExtra).length > 0) entry.stExtra = stExtra;

  return entry;
}

/** 收走「既不是 ST 别名、也不是 Softlore 自有字段」的键。 */
function collectStExtra(raw: Record<string, any>): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  const existing = isPlainObject(raw.stExtra) ? raw.stExtra : undefined;

  for (const [key, value] of Object.entries(raw)) {
    if (SOFTLORE_OWN_FIELDS.has(key)) continue;
    if (ST_ALIASED_FIELDS.has(key)) continue;
    // 角色卡的 extensions 归 extensions，不算"不认识的字段"
    extra[key] = value;
  }

  if (existing) Object.assign(extra, existing);
  return extra;
}

/**
 * 导出成 SillyTavern 世界书条目。
 *
 * 顺序：ST 默认值 → 被保留的原样字段 → Softlore 的映射字段。
 * 最后一步覆盖前两步，保证"用户刚编辑过的值"一定生效。
 */
export function toStWorldInfoEntry(entry: WorldBookEntry, index: number): Record<string, unknown> {
  const preserved = isPlainObject(entry.stExtra) ? entry.stExtra : {};
  const extensions = isPlainObject(entry.extensions) ? entry.extensions : {};

  const position = toNumber(entry.position) ?? toNumber(extensions.position) ?? ST_WORLD_INFO_DEFAULTS.position;
  const depth = toNumber(entry.depth) ?? toNumber(extensions.depth) ?? ST_WORLD_INFO_DEFAULTS.depth;
  const order = toNumber(entry.insertion_order) ?? ST_WORLD_INFO_DEFAULTS.order;

  return {
    ...ST_EXPORT_DEFAULTS,
    ...preserved,
    uid: typeof entry.uid === "number" ? entry.uid : index,
    key: (entry.keys ?? []).filter(key => typeof key === "string" && key.trim() !== ""),
    keysecondary: (entry.secondary_keys ?? []).filter(
      key => typeof key === "string" && key.trim() !== "",
    ),
    comment: entry.comment ?? "",
    content: entry.content ?? "",
    constant: Boolean(entry.constant),
    selective: Boolean(entry.selective),
    order,
    position,
    disable: entry.enabled === false,
    depth,
    // ST 世界书没有 use_regex，只有角色卡 character_book 有；有就带上，没有就不写
    ...(typeof entry.use_regex === "boolean" ? { use_regex: entry.use_regex } : {}),
  };
}

/**
 * 导出成角色卡 `character_book` 里的条目（v2/v3 卡规范里的字段名）。
 *
 * 和世界书文件不同，这里用 `keys / secondary_keys / insertion_order / enabled`，
 * position/depth 放在 `extensions` 里 —— 这是角色卡规范的做法。
 */
export function toCardBookEntry(entry: WorldBookEntry, index: number): Record<string, unknown> {
  const extensions = isPlainObject(entry.extensions) ? entry.extensions : {};

  const position = toNumber(entry.position) ?? toNumber(extensions.position) ?? 0;
  const depth = toNumber(entry.depth) ?? toNumber(extensions.depth) ?? ST_WORLD_INFO_DEFAULTS.depth;

  return {
    id: typeof entry.id === "number" ? entry.id : index,
    keys: (entry.keys ?? []).filter(key => typeof key === "string" && key.trim() !== ""),
    secondary_keys: (entry.secondary_keys ?? []).filter(
      key => typeof key === "string" && key.trim() !== "",
    ),
    comment: entry.comment ?? "",
    content: entry.content ?? "",
    constant: Boolean(entry.constant),
    selective: Boolean(entry.selective),
    insertion_order: toNumber(entry.insertion_order) ?? 0,
    enabled: entry.enabled !== false,
    position,
    ...(typeof entry.use_regex === "boolean" ? { use_regex: entry.use_regex } : {}),
    extensions: {
      ...extensions,
      position,
      depth,
    },
  };
}

/** 把一堆 Softlore 条目打包成 ST 世界书文件（`{ entries: { "<uid>": {...} } }`）。 */
export function toStWorldBookJson(
  entries: WorldBookEntry[],
  options: { name?: string; extra?: Record<string, unknown> } = {},
): Record<string, unknown> {
  const mapped = entries.map((entry, index) => toStWorldInfoEntry(entry, index));

  // uid 去重：同一份世界书里 uid 撞了，ST 会直接覆盖条目
  const usedUids = new Set<number>();
  const dict: Record<string, unknown> = {};
  for (const entry of mapped) {
    let uid = entry.uid as number;
    while (usedUids.has(uid)) uid += 1;
    usedUids.add(uid);
    dict[String(uid)] = { ...entry, uid };
  }

  return {
    ...(options.extra ?? {}),
    ...(options.name ? { name: options.name } : {}),
    entries: dict,
  };
}

/** 把 Softlore 条目打包成角色卡里的 `character_book`。 */
export function toCardBook(entries: WorldBookEntry[], name?: string): Record<string, unknown> {
  return {
    ...(name ? { name } : {}),
    entries: entries.map((entry, index) => toCardBookEntry(entry, index)),
  };
}
