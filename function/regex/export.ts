import { RegexScriptOperations } from "@/lib/data/roleplay/regex-script-operation";
import { RegexScript } from "@/lib/models/regex-script-model";
import { toStRegexJson } from "@/utils/sillytavern/regex";

/**
 * 正则脚本导出 —— 输出 SillyTavern「正则扩展」能直接导入的 JSON。
 *
 * ST 的 bulk export 就是一个脚本数组（regex/index.js:1907），导入时只要求
 * `scriptName` 存在（:1501）。这里把 Softlore 的执行顺序（`placement[0]`）写成
 * 自定义字段 `softlorePriority`：ST 会忽略它，我们再导回来时能还原顺序。
 */

export interface ExportRegexScriptsResult {
  characterId: string;
  json: string;
  data: Record<string, unknown>[];
  scriptCount: number;
}

export async function buildRegexScriptExport(
  characterId: string,
): Promise<ExportRegexScriptsResult> {
  const store = await RegexScriptOperations.getRegexScripts(characterId) || {};
  const scripts = Object.values(store) as RegexScript[];

  const data = toStRegexJson(scripts);

  return {
    characterId,
    json: JSON.stringify(data, null, 2),
    data,
    scriptCount: scripts.length,
  };
}
