import {
  RegexScript,
  SOFTLORE_DEFAULT_PRIORITY,
  ST_REGEX_PLACEMENT,
} from "@/lib/models/regex-script-model";
/**
 * SillyTavern 正则扩展的数据形状适配。
 *
 * 参考实现：`public/scripts/extensions/regex/index.js` 与 `engine.js`（v1.19.1）
 * - 字段：`RegexScriptData`（char-data.js:88）
 * - placement 取值：`regex_placement`（engine.js:281）
 * - 导出格式：数组（index.js:1907 的 bulk export 直接 `JSON.stringify(scripts)`）
 * - 导入校验：只要 `scriptName` 存在就收（index.js:1501）
 */

/** ST 脚本字段名 —— 这些由类型化字段承载，不重复塞进 `stExtra`。 */
const ST_OWN_FIELDS = new Set([
  "id",
  "scriptName",
  "findRegex",
  "replaceString",
  "trimStrings",
  "placement",
  "disabled",
  "markdownOnly",
  "promptOnly",
  "runOnEdit",
  "substituteRegex",
  "minDepth",
  "maxDepth",
]);

/** 导出时写给 ST 的字段顺序（和 ST 自己导出的一致，diff 好看一点）。 */
const ST_EXPORT_FIELD_ORDER = [
  "id",
  "scriptName",
  "findRegex",
  "replaceString",
  "trimStrings",
  "placement",
  "disabled",
  "markdownOnly",
  "promptOnly",
  "runOnEdit",
  "substituteRegex",
] as const;

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksLikeRegexScript(value: unknown): value is Record<string, any> {
  return isPlainObject(value) && typeof value.findRegex === "string";
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}

function toNumberArray(value: unknown): number[] | undefined {
  const raw = Array.isArray(value) ? value : value == null ? [] : [value];
  const numbers = raw
    .map(item => (typeof item === "number" ? item : Number(item)))
    .filter(item => Number.isFinite(item));
  return numbers.length > 0 ? numbers : undefined;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * 拆开一份正则 JSON。
 *
 * 认的形状：
 * - `[ {...} ]`            ST 的 bulk export
 * - `{ scriptName, ... }`  单个脚本（ST 也接受）
 * - `{ scripts: [...] }` / `{ regexScripts: [...] }`   第三方/历史导出
 * - `{ regex_scripts: [...] }`                         角色卡 extensions 里的键名
 */
export function normalizeRegexScriptJson(json: unknown): Record<string, any>[] {
  if (Array.isArray(json)) {
    return json.filter(looksLikeRegexScript);
  }

  if (isPlainObject(json) && looksLikeRegexScript(json)) {
    return [json];
  }

  if (isPlainObject(json)) {
    for (const key of ["scripts", "regexScripts", "regex_scripts"] as const) {
      const value = json[key];
      if (Array.isArray(value)) return value.filter(looksLikeRegexScript);
      // 角色卡的 regex_scripts 有时是 { "<uuid>": {...} } 的字典
      if (isPlainObject(value)) {
        return Object.values(value).filter(looksLikeRegexScript);
      }
    }
  }

  throw new Error("无法识别的正则脚本格式：既不是脚本数组，也不是单个脚本对象");
}

export interface ToRegexScriptOptions {
  /** 存储键。不传则用 ST 的 id，再退化成下标。 */
  scriptKey: string;
  /** 导入时间戳，写进 extensions。 */
  importedAt?: number;
}

/**
 * 一条原始脚本 → Softlore `RegexScript`。
 *
 * `placement` 的语义冲突处理见 `lib/models/regex-script-model.ts` 顶部注释：
 * ST 的作用阶段进 `stPlacement`，Softlore 的执行顺序留在 `placement`。
 * 回读自己导出的文件时，用 `softlorePriority` 把执行顺序原样捡回来。
 */
export function toRegexScript(
  raw: Record<string, any>,
  options: ToRegexScriptOptions,
): RegexScript {
  const stPlacement = toNumberArray(raw.placement);
  const ownPriority = toNumber(raw.softlorePriority);

  const script: RegexScript = {
    scriptKey: options.scriptKey,
    scriptName: typeof raw.scriptName === "string" && raw.scriptName.trim() !== ""
      ? raw.scriptName
      : typeof raw.id === "string" && raw.id !== ""
        ? raw.id
        : "Imported Script",
    findRegex: typeof raw.findRegex === "string" ? raw.findRegex : "",
    replaceString: typeof raw.replaceString === "string" ? raw.replaceString : "",
    trimStrings: toStringArray(raw.trimStrings),
    placement: [ownPriority ?? SOFTLORE_DEFAULT_PRIORITY],
    disabled: raw.disabled === true,
  };

  if (typeof raw.id === "string" && raw.id !== "") script.id = raw.id;
  if (stPlacement && stPlacement.length > 0) script.stPlacement = stPlacement;
  if (typeof raw.markdownOnly === "boolean") script.markdownOnly = raw.markdownOnly;
  if (typeof raw.promptOnly === "boolean") script.promptOnly = raw.promptOnly;
  if (typeof raw.runOnEdit === "boolean") script.runOnEdit = raw.runOnEdit;
  if (typeof raw.substituteRegex === "number") script.substituteRegex = raw.substituteRegex;
  if (typeof raw.minDepth === "number") script.minDepth = raw.minDepth;
  if (typeof raw.maxDepth === "number") script.maxDepth = raw.maxDepth;

  const stExtra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (ST_OWN_FIELDS.has(key)) continue;
    if (key === "softlorePriority") continue;
    stExtra[key] = value;
  }
  if (Object.keys(stExtra).length > 0) script.stExtra = stExtra;

  if (options.importedAt) {
    script.extensions = { imported: true, importedAt: options.importedAt };
  }

  return script;
}

/**
 * Softlore `RegexScript` → SillyTavern 正则脚本。
 *
 * - `id` 缺失时补一个 UUID（ST 的导入会自己重发 id，但补上更利于人工比对）
 * - `placement` 用 ST 语义：优先 `stPlacement`，没有就按 Softlore「作用于回复」的默认给 `[AI_OUTPUT]`
 * - `softlorePriority` 是本项目自己的扩展字段，ST 会原样忽略，回读时用来恢复执行顺序
 */
export function toStRegexScript(script: RegexScript): Record<string, unknown> {
  const stMapping: Record<string, unknown> = {
    id: script.id ?? script.scriptKey,
    scriptName: script.scriptName || "Unnamed Script",
    findRegex: script.findRegex ?? "",
    replaceString: script.replaceString ?? "",
    trimStrings: script.trimStrings ?? [],
    placement: script.stPlacement && script.stPlacement.length > 0
      ? script.stPlacement
      : [ST_REGEX_PLACEMENT.AI_OUTPUT],
    disabled: script.disabled === true,
    markdownOnly: script.markdownOnly === true,
    promptOnly: script.promptOnly === true,
    runOnEdit: script.runOnEdit === true,
    substituteRegex: script.substituteRegex ?? 0,
  };

  const ordered: Record<string, unknown> = {};
  for (const key of ST_EXPORT_FIELD_ORDER) {
    ordered[key] = stMapping[key];
  }
  if (typeof script.minDepth === "number") ordered.minDepth = script.minDepth;
  if (typeof script.maxDepth === "number") ordered.maxDepth = script.maxDepth;

  const extras = isPlainObject(script.stExtra) ? script.stExtra : {};
  const priority = script.placement?.[0];
  return {
    ...extras,
    ...ordered,
    ...(typeof priority === "number" ? { softlorePriority: priority } : {}),
  };
}

/** 打包成 ST 正则扩展能直接导入的 JSON（数组）。 */
export function toStRegexJson(scripts: RegexScript[]): Record<string, unknown>[] {
  return scripts.map(toStRegexScript);
}
