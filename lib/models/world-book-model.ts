/**
 * 世界书条目。
 *
 * 这个模型是「Softlore 自己的形状」，同时也是 SillyTavern 世界书的落点：
 * ST 用 `key / keysecondary / order / disable`，Softlore 用
 * `keys / secondary_keys / insertion_order / enabled`，导入时统一成后者
 * （上层代码、编辑器、排序都只认一套名字）。
 *
 * ST 独有、Softlore 语义上用不到的字段（probability / group / role / scanDepth /
 * sticky / cooldown / matchWholeWords / …）**不丢弃**，整块塞进 `stExtra`，
 * 导出时原样铺回去。之所以不铺在条目根上：那样这些键会和 Softlore 自己的字段混在
 * 一起，删改某个字段时很难判断"这个键到底是谁的"，而且导出时还得反推哪些要剥掉。
 */

interface WorldBookEntryExtensions {
  position?: number;
  depth?: number;
  [key: string]: any;
}

export interface WorldBookEntry {
  entry_id?: string;
  /** 角色卡 character_book 里的序号（v2 卡规范字段）。 */
  id?: number;
  /** SillyTavern 世界书文件的稳定序号，导出时回写。 */
  uid?: number;
  content: string;
  keys: string[];
  secondary_keys?: string[];
  selective: boolean;
  constant: boolean;
  position: string | number;
  insertion_order?: number;
  enabled?: boolean;
  /** 角色卡规范里的正则匹配开关，ST 世界书文件没有这个字段。 */
  use_regex?: boolean;
  depth?: number;
  comment?: string;
  /** 历史字段，实际存的是字符数，导出时不写。 */
  tokens?: number;
  extensions?: WorldBookEntryExtensions;
  /** SillyTavern 原样保留字段（含 Softlore 不认识的键）。 */
  stExtra?: Record<string, unknown>;
}

/** 世界书文件的顶层形状，导入时要能分辨并给出清晰报错。 */
export type WorldBookSourceShape =
  | "sillytavern-entries"   // { entries: { "0": {...} } }
  | "entries-array"         // { entries: [ {...} ] }
  | "bare-array"            // [ {...} ]  老格式
  | "world-book-array"      // { worldBook: [ {...} ] }
  | "uid-map";              // { "0": {...}, "1": {...} }
