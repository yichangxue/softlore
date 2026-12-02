import { RegexReplacementResult } from "@/lib/models/regex-script-model";
import { RegexScriptOperations } from "@/lib/data/roleplay/regex-script-operation";

export interface RegexProcessorOptions {
  ownerId: string;
}

export class RegexProcessor {
  /**
   * 把用户写的正则字段编译成 `RegExp`。
   *
   * 语义与 SillyTavern 一致：字段内容就是 JS 正则源码，支持 `/…/flags` 写法，
   * **不做任何转义**。非法正则按「去掉结尾反斜杠 → 转成字面量」的顺序降级，
   * 都失败才返回 null（调用方跳过这一条并记日志）。
   *
   * 抽成纯函数是为了能被单元测试直接覆盖：以前这段逻辑埋在流程里，
   * 改了只能靠肉眼看，双重转义那个 bug 就是这么漏出去的。
   */
  static compileFindRegex(findRegex: string): RegExp | null {
    if (typeof findRegex !== "string" || findRegex.length === 0) return null;

    const formatted = findRegex.match(/^\/(.*)\/(g|i|m|gi|gm|im|gim)?$/);
    const source = formatted ? formatted[1] : findRegex;
    const flags = formatted?.[2] || "g";

    const tryBuild = (pattern: string): RegExp | null => {
      try {
        return new RegExp(pattern, flags);
      } catch {
        return null;
      }
    };

    const direct = tryBuild(source);
    if (direct) return direct;

    // 降级 1：去掉结尾多打的反斜杠
    const trimmed = source.replace(/\\+$/, "");
    const repaired = tryBuild(trimmed);
    if (repaired) return repaired;

    // 降级 2：整体当字面量，至少不炸
    return tryBuild(trimmed.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"));
  }

  static async processFullContext(
    fullContext: string,
    options: RegexProcessorOptions,
  ): Promise<RegexReplacementResult> {
    const {
      ownerId,
    } = options;

    const allScripts = await RegexScriptOperations.getAllScriptsForProcessing(ownerId);
    
    const result: RegexReplacementResult = {
      originalText: fullContext,
      replacedText: fullContext,
      appliedScripts: [],
      success: false,
    };
    
    const settings = await RegexScriptOperations.getRegexScriptSettings(ownerId);
    if (!settings.enabled) {
      return result;
    }

    const enabledScripts = allScripts
      .filter(script => {
        const isDefaultDisabled = script.findRegex === "/[\\s\\S]*/gm" && script.replaceString === "";
        return !script.disabled && !isDefaultDisabled;
      })
      .sort((a, b) => {
        const aPos = a.placement && a.placement.length > 0 ? a.placement[0] : 999;
        const bPos = b.placement && b.placement.length > 0 ? b.placement[0] : 999;
        return aPos - bPos;
      });
    
    let processedText = fullContext;
    
    for (const script of enabledScripts) {
      try {
        let regexPattern = script.findRegex;
        
        if (regexPattern) {
          /*
           * 直接按 SillyTavern 的语义编译：字段内容就是 JS 正则源码，不做转义。
           *
           * 原实现对整串转义一次、取出内层 pattern 后又转义一次，`\n` 被改成匹配
           * 字面量「反斜杠 n」，带换行的正则永远不命中且不报错。转义本身就错了，整段去掉。
           */
          const regex = RegexProcessor.compileFindRegex(regexPattern);

          if (regex) {
            const prevText = processedText;
            processedText = processedText.replace(regex, script.replaceString as string);

            if (prevText !== processedText) {
              result.appliedScripts.push(script.scriptKey);
              result.success = true;
            }
          } else {
            console.warn(`[RegexScript] 正则无法编译，已跳过: '${regexPattern}'`);
          }
        }
      } catch (error: unknown) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        console.warn(`Error applying regex script ${script.id || "unknown"}: ${errorMsg}`, {
          pattern: script.findRegex,
          replace: script.replaceString,
        });
      }
    }
    
    result.replacedText = processedText;
    
    if (result.appliedScripts.length > 0) {
      console.log(`[RegexProcessor] 已应用的脚本ID: ${result.appliedScripts.join(", ")}`);
    }
    
    return result;
  }
}
