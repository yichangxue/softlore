/**
 * 正则脚本（SillyTavern「正则扩展」的落点）。
 *
 * 这里有个必须写清楚的语义冲突：**`placement` 在两个项目里不是一回事**。
 *
 * - SillyTavern：`placement` 是"作用阶段"数组，取值见 `ST_REGEX_PLACEMENT`
 *   （1=用户输入、2=AI 输出、5=世界书……），一个脚本可以同时作用于多个阶段。
 * - Softlore：`placement[0]` 被当作**执行顺序/优先级**在用
 *   （`lib/core/regex-processor.ts` 按它升序排序，编辑器里显示成"优先级"，默认 999）。
 *
 * 直接把 ST 的 `[1,2]` 塞进 Softlore 的 `placement`，会让两个脚本的优先级都变成 1、
 * 排序退化成"谁先存谁先跑"，而界面上还会显示"优先级: 1"骗人。所以两者分开存：
 * Softlore 的执行顺序继续用 `placement`，ST 的作用阶段放 `stPlacement`，
 * 导出时各归各位。
 */

export interface RegexScript {
  /** Softlore 的存储键（`RegexScriptOperations` 用它做 map key）。 */
  scriptKey: string;
  /** SillyTavern 的脚本 UUID。 */
  id?: string;
  scriptName: string;
  findRegex: string;
  replaceString?: string | null;
  trimStrings: string[];
  /** Softlore 语义：执行顺序（升序），`placement[0]` 参与排序，默认 999。 */
  placement: number[];
  /** SillyTavern 语义：作用阶段，见 `ST_REGEX_PLACEMENT`。导入保留、导出回写。 */
  stPlacement?: number[];
  disabled?: boolean;
  /** 只作用于显示（不经模型）。 */
  markdownOnly?: boolean;
  /** 只作用于发给模型的提示词。 */
  promptOnly?: boolean;
  /** 用户在聊天里编辑消息时也执行。 */
  runOnEdit?: boolean;
  /** 0=不替换 1=原始 2=转义（ST 的 `substitute_find_regex`）。 */
  substituteRegex?: number;
  /** ST 的深度范围（对齐聊天深度生效）。 */
  minDepth?: number;
  maxDepth?: number;
  extensions?: {
    imported?: boolean;
    importedAt?: number;
    globalSource?: boolean;
    globalSourceId?: string;
    globalSourceName?: string;
    [key: string]: unknown;
  };
  /** SillyTavern 原样保留字段（含 Softlore 不认识的键）。 */
  stExtra?: Record<string, unknown>;
}

/** SillyTavern `regex_placement` 的取值（`public/scripts/extensions/regex/engine.js:281`）。 */
export const ST_REGEX_PLACEMENT = {
  MD_DISPLAY: 0,
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6,
} as const;

/** Softlore 新建脚本的默认执行顺序。 */
export const SOFTLORE_DEFAULT_PRIORITY = 999;

export enum RegexScriptOwnerType {
  CHARACTER = "character",
  GLOBAL = "global",
  CONVERSATION = "conversation"
}

export interface RegexReplacementResult {
  originalText: string;
  replacedText: string;
  appliedScripts: string[];
  success: boolean;
}

export interface RegexScriptSettings {
  enabled: boolean;
  applyToPrompt: boolean;
  applyToResponse: boolean;
  metadata?: any;
}
