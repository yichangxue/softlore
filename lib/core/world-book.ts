import { WorldBookEntry } from "@/lib/models/world-book-model";
import { DialogueMessage } from "@/lib/models/character-dialogue-model";

/**
 * 世界书激活语义 —— 对齐 SillyTavern 1.19.1。
 *
 * 参考实现：`<SillyTavern>/public/scripts/world-info.js`
 * - 位置枚举 `world_info_position`（world-info.js:855）
 * - 选择逻辑枚举 `world_info_logic`（world-info.js:33）
 * - 关键词匹配 `WorldInfoBuffer#matchKeys` / `#transformString`（world-info.js:268 / 337）
 * - 次键判定 `matchSecondaryKeys()`（world-info.js:4943）
 * - 概率 `verifyProbability()`（world-info.js:5028）
 * - 排序 `sortFn`（world-info.js:88）+ 落盘时的 `unshift`（world-info.js:5203）
 * - 定时效果 `TimedEffects`（world-info.js:495-800）：sticky / cooldown / delay
 * - 深度插入 `atDepth`（world-info.js:5230-5245 + script.js:4668 + openai.js:810）
 *
 * 只认 Softlore 的类型化字段（keys / secondary_keys / enabled / insertion_order / …），
 * ST 独有的开关（selectiveLogic / probability / useProbability / caseSensitive /
 * matchWholeWords / role / sticky / …）从条目的 `stExtra` 与 `extensions` 里读
 * —— 导入时它们就是被放在那儿的，不丢也不挪。
 */

/** ST 的插入位置。数值本身就是 ST 的取值，导入后不变。 */
export const ST_WI_POSITION = {
  /** 角色定义之前 */
  before: 0,
  /** 角色定义之后 */
  after: 1,
  /** 作者注释之前 */
  ANTop: 2,
  /** 作者注释之后 */
  ANBottom: 3,
  /** 按聊天深度插入 */
  atDepth: 4,
  /** 示例对话之前 */
  EMTop: 5,
  /** 示例对话之后 */
  EMBottom: 6,
  /** 命名出口 */
  outlet: 7,
} as const;

/** ST 的次键逻辑。 */
export const ST_WI_LOGIC = {
  /** 主键命中 + 任一 次键命中 */
  AND_ANY: 0,
  /** 主键命中 + 全部次键命中 */
  AND_ALL: 1,
  /** 主键命中 + 至少一个次键不命中 */
  NOT_ALL: 2,
  /** 主键命中 + 没有任何次键命中 */
  NOT_ANY: 3,
} as const;

/** `position = atDepth` 且条目没写 `depth` 时用的值 —— 照搬 ST 的 `DEFAULT_DEPTH`。 */
export const ST_WI_DEFAULT_DEPTH = 4;

/**
 * 会话消息条数。
 *
 * 定义：**已经发生**的消息条数（一条用户输入算 1，一条角色回复算 1）；
 * 还没发出的这条用户输入不算。它既是 `delay` 的判据，也是 sticky/cooldown
 * 窗口的坐标系 —— 和 ST 的 `chat.length` 是同一个位置。
 *
 * 用它而不是"第几轮"：一回合会追加两条消息（问 + 答），拿轮数当单位会让
 * `sticky: 1` 实际上什么都不做（ST 那边就有这个坑）。
 */
export interface WorldBookSessionState {
  /**
   * 条目键 → 粘性窗口。窗口内不看关键词、也不重掷概率，直接注入。
   * 键的生成见 `getWorldBookEntryKey`。
   */
  sticky: Record<string, WorldBookTimedEffectWindow>;
  /** 条目键 → 冷却窗口。窗口内不再注入（sticky 同时生效时以 sticky 为准）。 */
  cooldown: Record<string, WorldBookTimedEffectWindow>;
}

/** 半开区间：`start < messageCount <= end` 时效果存在。 */
export interface WorldBookTimedEffectWindow {
  /** 效果起点（激活那一轮的消息数） */
  start: number;
  /** 效果终点（含） */
  end: number;
}

/** 一次扫描要看的会话视图：消息条数 + 已累积的定时效果。 */
export interface WorldBookSessionClock {
  /** 已经发生的消息条数（当前待发的用户输入不算） */
  messageCount: number;
  state: WorldBookSessionState;
}

export function createEmptySessionState(): WorldBookSessionState {
  return { sticky: {}, cooldown: {} };
}

export type WorldBookMatchOptions = {
  /** 参与扫描的最近消息条数 */
  contextWindow?: number;
  /**
   * 随机源。概率判定用的就是它 —— 测试传固定值即可测边界，
   * 生产环境缺省 `Math.random`。
   */
  random?: () => number;
  /** 全局默认：区分大小写（ST 是设置项，条目 `caseSensitive: null` 时才用它） */
  caseSensitive?: boolean;
  /** 全局默认：全词匹配（同上，条目 `matchWholeWords: null` 时才用它） */
  matchWholeWords?: boolean;
  /**
   * 会话级定时效果（sticky / cooldown / delay）。
   *
   * 不传就等于"这个版本没有会话状态"：三个字段全部不生效，
   * 行为与上一轮完全一致。传了就是纯函数式输入 —— 同样的历史 + 同样的状态
   * 一定得到同样的结果（不含任何隐藏的可变状态）。
   */
  session?: WorldBookSessionClock;
};

const DEFAULT_CONTEXT_WINDOW = 5;

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 从条目上读一个 ST 字段。
 *
 * 两个来源都要看：ST 世界书文件把陪跑字段放在条目根上（导入后进 `stExtra`），
 * 角色卡的 `character_book` 则习惯放在 `extensions` 里（且用 snake_case）。
 */
function readStValue(entry: WorldBookEntry, ...names: string[]): unknown {
  for (const name of names) {
    if (isPlainObject(entry.stExtra) && name in entry.stExtra) {
      return entry.stExtra[name];
    }
    if (isPlainObject(entry.extensions) && name in entry.extensions) {
      return entry.extensions[name];
    }
  }
  return undefined;
}

function readStNumber(entry: WorldBookEntry, ...names: string[]): number | undefined {
  const value = readStValue(entry, ...names);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readStBoolean(entry: WorldBookEntry, ...names: string[]): boolean | undefined {
  const value = readStValue(entry, ...names);
  return typeof value === "boolean" ? value : undefined;
}

/** 读一个"条数"字段：负数/小数/非数字一律当没设。 */
function readStTurnCount(entry: WorldBookEntry, ...names: string[]): number {
  const value = readStNumber(entry, ...names);
  if (value === undefined || value <= 0) return 0;
  return Math.floor(value);
}

/* ------------------------------------------------------------------ *
 * 会话级定时效果：sticky / cooldown / delay
 * ------------------------------------------------------------------ */

/** 条目在会话状态里的稳定键。 */
export function getWorldBookEntryKey(entry: WorldBookEntry): string {
  if (typeof entry.uid === "number") return `uid:${entry.uid}`;
  if (typeof entry.id === "number") return `id:${entry.id}`;
  if (typeof entry.entry_id === "string" && entry.entry_id.trim() !== "") return `entry:${entry.entry_id}`;
  // 都没有（手搓的世界书）时退到内容指纹 —— 内容一改键就变，旧窗口自然失效，
  // 这比"改完内容还沿用旧 sticky"更接近直觉。
  return `hash:${contentHash(`${(entry.keys ?? []).join("\u0000")}\u0001${entry.content ?? ""}`)}`;
}

/** FNV-1a 32 位，够做键，不追求抗碰撞。 */
function contentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** `sticky`：激活后持续注入的消息条数。 */
export function getStickyTurns(entry: WorldBookEntry): number {
  return readStTurnCount(entry, "sticky");
}

/** `cooldown`：注入后停止注入的消息条数。 */
export function getCooldownTurns(entry: WorldBookEntry): number {
  return readStTurnCount(entry, "cooldown");
}

/** `delay`：开头多少条消息内不注入。只看消息数，不需要存状态。 */
export function getDelayTurns(entry: WorldBookEntry): number {
  return readStTurnCount(entry, "delay");
}

/** `position = atDepth` 条目的深度；缺省照 ST 用 4，负数归零。 */
export function getWorldBookEntryDepth(entry: WorldBookEntry): number {
  const raw = typeof entry.depth === "number" && Number.isFinite(entry.depth)
    ? entry.depth
    : readStNumber(entry, "depth");
  if (raw === undefined || !Number.isFinite(raw)) return ST_WI_DEFAULT_DEPTH;
  return Math.max(0, Math.floor(raw));
}

/** 窗口在当前消息数下是否生效（`start < messageCount <= end`）。 */
export function isTimedEffectWindowActive(
  window: WorldBookTimedEffectWindow | undefined,
  messageCount: number,
): boolean {
  if (!window) return false;
  return messageCount > window.start && messageCount <= window.end;
}

/** 条目此刻是否处在某类定时效果里。 */
export function isTimedEffectActive(
  kind: "sticky" | "cooldown",
  entry: WorldBookEntry,
  session: WorldBookSessionClock,
): boolean {
  const window = session.state[kind][getWorldBookEntryKey(entry)];
  return isTimedEffectWindowActive(window, session.messageCount);
}

/** 条目此刻是否被 `delay` 压着（开头 N 条消息内不注入）。 */
export function isDelayed(entry: WorldBookEntry, messageCount: number): boolean {
  const delay = getDelayTurns(entry);
  return delay > 0 && messageCount < delay;
}

/**
 * 这一轮结束后，把"刚被激活"的条目并进会话状态。
 *
 * 纯函数：不改入参，返回新状态。语义（与 ST 的 `TimedEffects` 同构，单位换成
 * 消息条数并去掉它那几个 `protected` / `chat.length <= start` 的怪癖）：
 * - 激活发生在 `messageCount = N₀`；
 * - `sticky: S` → 窗口 `(N₀, N₀+S]`：接下来 S 条消息内继续注入；
 * - `cooldown: C` → 窗口 `(N₀, N₀+C]`：接下来 C 条消息内不再注入；
 * - 已经有窗口的条目不重开（ST 的 `if (!chat_metadata.timedWorldInfo[type][key])`），
 *   否则 sticky 每轮都会自我续期、永不结束。
 */
export function advanceTimedEffectState(
  state: WorldBookSessionState,
  activatedEntries: WorldBookEntry[],
  messageCount: number,
): WorldBookSessionState {
  const next: WorldBookSessionState = { sticky: {}, cooldown: {} };

  // 先剪掉已经过期的窗口，状态不会无限长大
  for (const kind of ["sticky", "cooldown"] as const) {
    for (const [key, window] of Object.entries(state[kind])) {
      if (window && messageCount <= window.end) next[kind][key] = { ...window };
    }
  }

  for (const entry of activatedEntries) {
    const key = getWorldBookEntryKey(entry);
    const sticky = getStickyTurns(entry);
    if (sticky > 0 && !next.sticky[key]) {
      next.sticky[key] = { start: messageCount, end: messageCount + sticky };
    }
    const cooldown = getCooldownTurns(entry);
    if (cooldown > 0 && !next.cooldown[key]) {
      next.cooldown[key] = { start: messageCount, end: messageCount + cooldown };
    }
  }

  return next;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * `/pattern/flags` 形式的键当正则用（SillyTavern 的 `parseRegexFromString`）。
 * 与服务端/正则模块保持一致：这是 ST 的既有写法，用户写 `/龙|dragon/i` 就是想要正则。
 */
export function parseDelimitedRegex(key: string): RegExp | null {
  const match = key.match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
  if (!match) return null;
  const [, pattern, flags] = match;
  // 未转义的分隔符意味着这不是一个能拿到别的引擎里跑的正则
  if (/(^|[^\\])\//.test(pattern)) return null;
  try {
    return new RegExp(pattern.replace("\\/", "/"), flags);
  } catch {
    return null;
  }
}

/** 关键词是否命中扫描文本（ST 的 `matchKeys`）。 */
export function matchWorldBookKey(
  scanText: string,
  key: string,
  entry: WorldBookEntry,
  options: WorldBookMatchOptions = {},
): boolean {
  const needle = key.trim();
  if (!needle) return false;

  // 正则键优先，且覆盖大小写/全词两个开关（ST 的注释就是 "override all the other options"）
  const asRegex = entry.use_regex === true ? compileLooseRegex(needle) : parseDelimitedRegex(needle);
  if (asRegex) {
    return safeTest(asRegex, scanText);
  }

  const caseSensitive = readStBoolean(entry, "caseSensitive", "case_sensitive") ?? options.caseSensitive ?? false;
  const haystack = caseSensitive ? scanText : scanText.toLowerCase();
  const transformed = caseSensitive ? needle : needle.toLowerCase();

  const matchWholeWords = readStBoolean(entry, "matchWholeWords", "match_whole_words") ?? options.matchWholeWords ?? false;
  if (!matchWholeWords) {
    return haystack.includes(transformed);
  }

  // 多词短语按整串找；单词才套边界（边界用 \W，连标点一起算，别用 JS 的 \b）
  if (transformed.split(/\s+/).length > 1) {
    return haystack.includes(transformed);
  }
  const boundary = new RegExp(`(?:^|\\W)(${escapeRegex(transformed)})(?:$|\\W)`);
  return boundary.test(haystack);
}

function compileLooseRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

function safeTest(regex: RegExp, text: string): boolean {
  // 带 g 的正则有 lastIndex 记忆，连续 test 会漏
  regex.lastIndex = 0;
  return regex.test(text);
}

/** 次键是否满足（ST 的 `matchSecondaryKeys`）。 */
export function matchSecondaryKeys(
  entry: WorldBookEntry,
  scanText: string,
  options: WorldBookMatchOptions = {},
): boolean {
  const secondary = (entry.secondary_keys ?? []).filter(key => typeof key === "string" && key.trim() !== "");
  if (secondary.length === 0) return true;

  const logic = readStNumber(entry, "selectiveLogic", "selective_logic") ?? ST_WI_LOGIC.AND_ANY;
  let hasAnyMatch = false;
  let hasAllMatch = true;

  for (const key of secondary) {
    const hit = matchWorldBookKey(scanText, key, entry, options);
    if (hit) hasAnyMatch = true;
    if (!hit) hasAllMatch = false;
    if (logic === ST_WI_LOGIC.AND_ANY && hit) return true;
    if (logic === ST_WI_LOGIC.NOT_ALL && !hit) return true;
  }

  if (logic === ST_WI_LOGIC.NOT_ANY && !hasAnyMatch) return true;
  if (logic === ST_WI_LOGIC.AND_ALL && hasAllMatch) return true;
  return false;
}

/** 概率判定（ST 的 `verifyProbability`）。 */
export function passProbabilityCheck(
  entry: WorldBookEntry,
  random: () => number,
): boolean {
  const useProbability = readStBoolean(entry, "useProbability", "use_probability") ?? true;
  const probability = readStNumber(entry, "probability") ?? 100;
  if (!useProbability || probability >= 100) return true;
  if (probability <= 0) return false;
  return random() * 100 <= probability;
}

/**
 * 单条条目在这次扫描里是否被激活。
 *
 * 顺序照搬 ST（world-info.js:4845-4905）：先过定时效果，再 constant，再主键，
 * 再次键，最后概率。
 */
export function isWorldBookEntryActivated(
  entry: WorldBookEntry,
  scanText: string,
  options: WorldBookMatchOptions = {},
): boolean {
  // disable / enabled：完全不参与
  if (entry.enabled === false) return false;

  const session = options.session;
  if (session) {
    // delay：开头 N 条消息内不注入
    if (isDelayed(entry, session.messageCount)) return false;

    const isSticky = isTimedEffectActive("sticky", entry, session);
    const isCooldown = isTimedEffectActive("cooldown", entry, session);

    // cooldown 压着的时候不注入，但 sticky 优先（ST 的 `isCooldown && !isSticky`）
    if (isCooldown && !isSticky) return false;

    // sticky：不看关键词、也不重掷概率（ST: "does not need to re-roll probability"）
    if (isSticky) return true;
  }

  // constant：永远激活，不看关键词（但概率仍然会拦，ST 也是这样）
  if (entry.constant) {
    return passProbabilityCheck(entry, options.random ?? Math.random);
  }

  const keys = (entry.keys ?? []).filter(key => typeof key === "string" && key.trim() !== "");
  if (keys.length === 0) return false;

  const primaryMatched = keys.some(key => matchWorldBookKey(scanText, key, entry, options));
  if (!primaryMatched) return false;

  // selective === false 是旧卡片语义：不启用次键
  const usesSecondary = entry.selective !== false && (entry.secondary_keys ?? []).some(
    key => typeof key === "string" && key.trim() !== "",
  );
  if (usesSecondary && !matchSecondaryKeys(entry, scanText, options)) {
    return false;
  }

  return passProbabilityCheck(entry, options.random ?? Math.random);
}

/** 按 `insertion_order` 升序排 —— 这就是 ST 落进 prompt 后的实际顺序（见文件头注释）。 */
export function sortEntriesByInsertionOrder(entries: WorldBookEntry[]): WorldBookEntry[] {
  return [...entries]
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const orderA = typeof a.entry.insertion_order === "number" ? a.entry.insertion_order : 0;
      const orderB = typeof b.entry.insertion_order === "number" ? b.entry.insertion_order : 0;
      if (orderA !== orderB) return orderA - orderB;
      // 同序时保持文件顺序（ST 的 sort 是稳定排序，这里显式保稳）
      return a.index - b.index;
    })
    .map(item => item.entry);
}

export class WorldBookManager {
  static getMatchingEntries(
    worldBook: WorldBookEntry[] | Record<string, WorldBookEntry> | undefined,
    message: string,
    chatHistory: DialogueMessage[],
    options: WorldBookMatchOptions = {},
  ): WorldBookEntry[] {
    if (!worldBook) return [];

    const { contextWindow = DEFAULT_CONTEXT_WINDOW } = options;

    const recentMessages = chatHistory
      .slice(-contextWindow)
      .map(m => m.content)
      .join(" ");

    // 注意：不在这里统一转小写 —— 大小写由每条条目自己的 caseSensitive 决定
    const scanText = `${recentMessages} ${message}`.trim();

    const entries = Array.isArray(worldBook)
      ? worldBook
      : Object.values(worldBook);

    const activated = entries.filter(entry => isWorldBookEntryActivated(entry, scanText, options));

    return sortEntriesByInsertionOrder(activated);
  }

  static normalizeWorldBookEntries(worldBook: any): WorldBookEntry[] {
    if (!worldBook) return [];

    if (Array.isArray(worldBook)) {
      return worldBook;
    }

    if (worldBook.entries) {
      if (Array.isArray(worldBook.entries)) {
        return worldBook.entries;
      } else {
        return Object.values(worldBook.entries);
      }
    }

    return Object.values(worldBook);
  }

  /**
   * 按插入位置分组，组内按 `insertion_order` 升序。
   *
   * 组内顺序就是 ST 拼进 prompt 后的文本顺序：ST 先按 order 降序遍历再 `unshift`，
   * 结果等价于升序排列（world-info.js:5203）。
   */
  static organizeEntriesByPosition(
    entries: WorldBookEntry[],
  ): Record<number, WorldBookEntry[]> {
    const positionGroups: Record<number, WorldBookEntry[]> = {
      [ST_WI_POSITION.before]: [],
      [ST_WI_POSITION.after]: [],
      [ST_WI_POSITION.ANTop]: [],
      [ST_WI_POSITION.ANBottom]: [],
      [ST_WI_POSITION.atDepth]: [],
      [ST_WI_POSITION.EMTop]: [],
      [ST_WI_POSITION.EMBottom]: [],
      [ST_WI_POSITION.outlet]: [],
    };

    for (const entry of entries) {
      const position = typeof entry.position === "number" ? entry.position : ST_WI_POSITION.before;
      const bucket = positionGroups[position];
      if (bucket) {
        bucket.push(entry);
      } else {
        // 不认识的取值（手改过的 JSON）当"角色定义之前"处理，别默默丢掉
        positionGroups[ST_WI_POSITION.before].push(entry);
      }
    }

    for (const key of Object.keys(positionGroups)) {
      positionGroups[Number(key)] = sortEntriesByInsertionOrder(positionGroups[Number(key)]);
    }

    return positionGroups;
  }

  /**
   * 把 `position = atDepth` 的条目按 `depth` 分桶，深度小的在前。
   *
   * 同一个 depth 的条目合成一个桶 —— ST 也是这么干的（`WIDepthEntries.findIndex`），
   * 桶内仍按 `insertion_order` 升序，桶与桶之间是"深度"的大小序。
   */
  static groupAtDepthEntriesByDepth(
    entries: WorldBookEntry[],
  ): { depth: number; entries: WorldBookEntry[] }[] {
    const buckets = new Map<number, WorldBookEntry[]>();

    for (const entry of entries) {
      const depth = getWorldBookEntryDepth(entry);
      const bucket = buckets.get(depth);
      if (bucket) {
        bucket.push(entry);
      } else {
        buckets.set(depth, [entry]);
      }
    }

    return [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([depth, bucketEntries]) => ({
        depth,
        entries: sortEntriesByInsertionOrder(bucketEntries),
      }));
  }
}

/**
 * SillyTavern 字段里，**本版本不参与匹配**的那些。
 *
 * 用途只有一个：编辑器里把这些字段明明白白标出来，别让用户以为设了有用
 * （见 docs/reviews/design-audit.md 的 T8 第一步"不静默"）。
 * 这份清单要和 README / 汇报口径保持一致 —— 实现了哪个就从这里删掉。
 */
const UNSUPPORTED_ST_FIELDS = [
  "group",
  "groupWeight",
  "groupOverride",
  "useGroupScoring",
  "scanDepth",
  "matchPersonaDescription",
  "matchCharacterDescription",
  "matchCharacterPersonality",
  "matchCharacterDepthPrompt",
  "matchScenario",
  "matchCreatorNotes",
  "delayUntilRecursion",
  "excludeRecursion",
  "preventRecursion",
  "ignoreBudget",
  "outletName",
  "vectorized",
  "automationId",
  "characterFilterNames",
  "characterFilterTags",
  "characterFilterExclude",
  "triggers",
  "addMemo",
  "role",
] as const;

/** 字段是否"被用户真的设过"：默认值/空值不算，避免每条都挂一排灰字。 */
function hasMeaningfulValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) && value !== 0;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (isPlainObject(value)) return Object.keys(value).length > 0;
  return false;
}

/** ST 的 snake_case 别名（角色卡 `extensions` 里那套）。 */
const ST_FIELD_ALIASES: Record<string, string[]> = {
  groupWeight: ["group_weight"],
  groupOverride: ["group_override"],
  useGroupScoring: ["use_group_scoring"],
  scanDepth: ["scan_depth"],
  matchCharacterDepthPrompt: ["match_character_depth_prompt"],
  ignoreBudget: ["ignore_budget"],
  outletName: ["outlet_name"],
  automationId: ["automation_id"],
  characterFilterNames: ["character_filter_names"],
  characterFilterTags: ["character_filter_tags"],
  characterFilterExclude: ["character_filter_exclude"],
  matchPersonaDescription: ["match_persona_description"],
  matchCharacterDescription: ["match_character_description"],
  matchCharacterPersonality: ["match_character_personality"],
  matchScenario: ["match_scenario"],
  matchCreatorNotes: ["match_creator_notes"],
  delayUntilRecursion: ["delay_until_recursion"],
  excludeRecursion: ["exclude_recursion"],
  preventRecursion: ["prevent_recursion"],
};

/**
 * 列出这条条目身上"存下来了、但本版本不参与匹配"的 ST 字段。
 *
 * `depth` / `sticky` / `cooldown` / `delay` 已经实现了，所以不在这份清单里
 * （上一轮它们在这儿，现在从清单里删掉 —— 清单要和实际行为一致）。
 */
export function getUnsupportedStFields(entry: WorldBookEntry): string[] {
  const found: string[] = [];

  for (const field of UNSUPPORTED_ST_FIELDS) {
    const names = [field, ...(ST_FIELD_ALIASES[field] ?? [])];
    const value = readStValue(entry, ...names);
    if (hasMeaningfulValue(value)) found.push(field);
  }

  return found;
}

/** 位置的中文名，UI 与测试共用一份口径。 */
export const WORLD_BOOK_POSITION_LABELS: Record<number, string> = {
  [ST_WI_POSITION.before]: "角色定义之前",
  [ST_WI_POSITION.after]: "角色定义之后",
  [ST_WI_POSITION.ANTop]: "作者注释之前",
  [ST_WI_POSITION.ANBottom]: "作者注释之后",
  [ST_WI_POSITION.atDepth]: "按深度插入聊天（depth=0 紧贴最后一条消息）",
  [ST_WI_POSITION.EMTop]: "示例对话之前",
  [ST_WI_POSITION.EMBottom]: "示例对话之后",
  [ST_WI_POSITION.outlet]: "命名出口（本版按“紧贴输入”处理）",
};

export function getWorldBookPositionLabel(position: string | number | undefined): string {
  const numeric = typeof position === "number" ? position : Number(position);
  return WORLD_BOOK_POSITION_LABELS[numeric] ?? WORLD_BOOK_POSITION_LABELS[ST_WI_POSITION.before];
}
