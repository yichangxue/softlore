import { PresetPrompt } from "@/lib/models/preset-model";
import { adaptText } from "@/lib/adapter/tagReplacer";
import { PromptLibrary, PromptKey } from "@/lib/prompts/preset-prompts";

/**
 * 内置的装配顺序 —— **只做缺省回落**。
 *
 * 一份预设里的提示词顺序以 `prompt.position` 为准（从 SillyTavern 导入时它就是
 * `prompt_order` 里的下标，等于 ST 界面上看到的顺序）；只有当整份预设没有任何
 * 一条带 `position` 时，才退回这两张表。以前它们是唯一的顺序来源，于是
 * "导入 ST 预设" 永远只能得到 Softlore 自己的排法。
 */
export const BUILTIN_SYSTEM_SLOT_IDENTIFIERS = [
  "main",
  "worldInfoBefore",
  "charDescription",
  "charPersonality",
  "scenario",
  "worldInfoAfter",
] as const;

export const BUILTIN_USER_SLOT_IDENTIFIERS = [
  "dialogueExamples",
  "enhanceDefinitions",
  "jailbreak",
  "chatHistory",
  "userInput",
] as const;

const SYSTEM_SLOT_SET = new Set<string>(BUILTIN_SYSTEM_SLOT_IDENTIFIERS);
const USER_SLOT_SET = new Set<string>(BUILTIN_USER_SLOT_IDENTIFIERS);

/** 缺省顺序下每个槽位的序号（system 在前、user 在后，和 ST 的近似排布一致）。 */
const BUILTIN_SLOT_INDEX = new Map<string, number>(
  [...BUILTIN_SYSTEM_SLOT_IDENTIFIERS, ...BUILTIN_USER_SLOT_IDENTIFIERS].map(
    (identifier, index): [string, number] => [identifier, index],
  ),
);

/** 认不出来的条目在没有 `position` 时排到最后（跟随上一条已知槽位的做法见 `orderPromptsForAssembly`）。 */
const UNKNOWN_SLOT_FALLBACK_KEY = 1000;

/**
 * 自定义条目的 identifier 前缀。
 *
 * 为什么带前缀：`PresetAssembler` 判断"这是内置槽位还是自定义条目"靠的就是
 * identifier 在不在 `SYSTEM_SLOT_SET` / `USER_SLOT_SET` 里。带前缀就能从命名上
 * 保证永不可能撞进内置槽位 —— 撞进去的后果不是排序错，而是把 `{{chatHistory}}`
 * 这类占位符顶掉。
 */
export const CUSTOM_PROMPT_IDENTIFIER_PREFIX = "custom_";

/**
 * 新条目的 role 缺省值。
 *
 * 选 `user` 而不是 `system`：新条目是"追加到末尾"，而正常预设的最后一段通常在
 * user 侧（`jailbreak` / `chatHistory` / `userInput`）。`role: "system"` 会让它
 * 悄悄跳回 system 侧、落进最后一个 system 槽位（往往是 `<worldInfoAfter>`），
 * 拖拽列表里排最后、实际位置却在前面 —— 用户一定会骂人。`user` 的落点与列表
 * 所见一致。
 */
export const DEFAULT_CUSTOM_PROMPT_ROLE = "user";

/**
 * 生成一个没被占用的自定义条目 identifier（`custom_1`、`custom_2`…）。
 *
 * 刻意不用 uuid：这个值是用户能在界面上看见、也可能手工改的东西，`custom_3`
 * 比 `d3f8a1c2-…` 好读，也方便在报错里指认。顺序确定 → 可测。
 */
export function generateCustomPromptIdentifier(existingIdentifiers: readonly string[]): string {
  const taken = new Set(existingIdentifiers);
  let index = 1;
  while (taken.has(`${CUSTOM_PROMPT_IDENTIFIER_PREFIX}${index}`)) index++;
  return `${CUSTOM_PROMPT_IDENTIFIER_PREFIX}${index}`;
}

/**
 * 新条目该用的 `position`（"追加到末尾"）。
 *
 * 返回 `undefined` 表示**不要写 position**：这份预设里一条带 `position` 的都没有
 * （纯手搓 / 老数据），给它写个 0 会让 `hasExplicitOrder()` 突然变成 true，
 * 于是其它所有条目的顺序都被重排 —— 新条目反而跑到最前面。
 */
export function nextPromptPosition(prompts: readonly PresetPrompt[]): number | undefined {
  let max = Number.NEGATIVE_INFINITY;
  for (const prompt of prompts) {
    if (typeof prompt.position === "number" && Number.isFinite(prompt.position) && prompt.position > max) {
      max = prompt.position;
    }
  }
  return Number.isFinite(max) ? max + 1 : undefined;
}

function hasExplicitOrder(prompts: PresetPrompt[]): boolean {
  return prompts.some(prompt => typeof prompt.position === "number" && Number.isFinite(prompt.position));
}

/**
 * 按 `prompt.position` 排序，缺省回落到内置顺序。
 *
 * 规则：
 * - 有数字 `position` → 用它（这就是 ST `prompt_order` 的下标）；
 * - 没有 `position` 但认得出标识符 → 用内置序号；
 * - 两者都没有（自定义条目）→ 沿用上一条的键，于是它稳定地跟在"上一段"后面，
 *   和改动前"追加到当前 section"的直觉一致。
 */
export function orderPromptsForAssembly(prompts: PresetPrompt[]): PresetPrompt[] {
  const useExplicit = hasExplicitOrder(prompts);
  let previousKey = UNKNOWN_SLOT_FALLBACK_KEY;

  const keyed = prompts.map((prompt, index) => {
    let key: number;

    if (useExplicit && typeof prompt.position === "number" && Number.isFinite(prompt.position)) {
      key = prompt.position;
    } else if (useExplicit) {
      key = previousKey;
    } else if (BUILTIN_SLOT_INDEX.has(prompt.identifier)) {
      key = BUILTIN_SLOT_INDEX.get(prompt.identifier)!;
    } else {
      key = previousKey;
    }

    previousKey = key;
    return { prompt, key, index };
  });

  return keyed
    .sort((a, b) => (a.key !== b.key ? a.key - b.key : a.index - b.index))
    .map(item => item.prompt);
}

export class PresetAssembler {
  static assemblePrompts(
    prompts: PresetPrompt[],
    language: "zh" | "en" = "zh",
    fastModel: boolean,
    contextData: { username?: string; charName?: string; number?: number } = {},
    systemPresetType: PromptKey = "mirror_realm",
  ): { systemMessage: string; userMessage: string } {
    if (prompts.length === 0 || fastModel) {
      return PresetAssembler._getDefaultFramework(language, contextData, systemPresetType);
    }

    const orderedPrompts = orderPromptsForAssembly(prompts);
    const deriveSectionOrder = hasExplicitOrder(prompts);

    const systemSectionOrder: string[] = [];
    const userSectionOrder: string[] = [];
    const systemSectionContents: Record<string, string[]> = {};
    const userSectionContents: Record<string, string[]> = {};

    const ensureSection = (side: "system" | "user", identifier: string) => {
      const order = side === "system" ? systemSectionOrder : userSectionOrder;
      const contents = side === "system" ? systemSectionContents : userSectionContents;
      if (!order.includes(identifier)) order.push(identifier);
      if (!contents[identifier]) contents[identifier] = [];
    };

    let currentSide: "system" | "user" | null = null;
    let lastSystemSection: string | null = null;
    let lastUserSection: string | null = null;

    for (const prompt of orderedPrompts) {
      if (prompt.enabled === false) continue;

      const isSystemSection = SYSTEM_SLOT_SET.has(prompt.identifier);
      const isUserSection = USER_SLOT_SET.has(prompt.identifier);
      const formattedContent = PresetAssembler._formatPromptContent(prompt, language, contextData);

      if (isSystemSection) {
        ensureSection("system", prompt.identifier);
        currentSide = "system";
        lastSystemSection = prompt.identifier;
        if (formattedContent) systemSectionContents[prompt.identifier].push(formattedContent);
        continue;
      }

      if (isUserSection) {
        ensureSection("user", prompt.identifier);
        currentSide = "user";
        lastUserSection = prompt.identifier;
        if (formattedContent) userSectionContents[prompt.identifier].push(formattedContent);
        continue;
      }

      // 自定义条目：
      // - 显式 role=user → user 侧（这是 role 在本版本唯一的作用）；
      // - 显式 role=system/assistant → system 侧；
      // - 没写 role → 跟随上一条真实槽位的侧别（保持改动前的行为）。
      const side: "system" | "user" =
        prompt.role === "user"
          ? "user"
          : prompt.role === "system" || prompt.role === "assistant"
            ? "system"
            : currentSide ?? "system";

      const targetSection = side === "system"
        ? (lastSystemSection ?? "main")
        : (lastUserSection ?? "dialogueExamples");

      ensureSection(side, targetSection);
      if (formattedContent) {
        if (side === "system") {
          systemSectionContents[targetSection].push(formattedContent);
        } else {
          userSectionContents[targetSection].push(formattedContent);
        }
      }
    }

    // 缺省顺序：完全退回内置表（行为与改动前一致）。
    // 有显式顺序时：显式顺序优先，但一个都不能少 —— 少了 `{{worldInfoBefore}}`
    // 或 `{{chatHistory}}` 这类占位符，世界书/历史就再也注不进去了。
    const finalSystemOrder = deriveSectionOrder
      ? appendMissing(systemSectionOrder, BUILTIN_SYSTEM_SLOT_IDENTIFIERS)
      : [...BUILTIN_SYSTEM_SLOT_IDENTIFIERS];
    const finalUserOrder = deriveSectionOrder
      ? appendMissing(userSectionOrder, BUILTIN_USER_SLOT_IDENTIFIERS)
      : [...BUILTIN_USER_SLOT_IDENTIFIERS];

    for (const id of finalSystemOrder) {
      if (!systemSectionContents[id]) systemSectionContents[id] = [];
    }
    for (const id of finalUserOrder) {
      if (!userSectionContents[id]) userSectionContents[id] = [];
    }

    const finalSystemMessageParts: string[] = [];
    for (const id of finalSystemOrder) {
      const sectionContent = systemSectionContents[id].filter(Boolean).join("\n\n");

      finalSystemMessageParts.push(`<${id}>`);

      if (sectionContent) {
        finalSystemMessageParts.push(sectionContent);
      } else if (id === "worldInfoBefore" || id === "worldInfoAfter") {
        finalSystemMessageParts.push(`{{${id}}}`);
      }
      finalSystemMessageParts.push(`</${id}>`);
    }

    const finalUserMessageParts: string[] = [];
    let hasUserInputSection = false;

    for (const id of finalUserOrder) {
      const sectionContent = userSectionContents[id].filter(Boolean).join("\n\n");

      finalUserMessageParts.push(`<${id}>`);

      if (sectionContent) {
        finalUserMessageParts.push(sectionContent);
        if (id === "userInput") {
          hasUserInputSection = true;
        }
      } else if (id === "chatHistory") {
        finalUserMessageParts.push(`{{${id}}}`);
      } else if (id === "userInput") {
        finalUserMessageParts.push(`{{${id}}}`);
        hasUserInputSection = true;
      }
      finalUserMessageParts.push(`</${id}>`);
    }

    if (!hasUserInputSection) {
      finalUserMessageParts.push("<userInput>");
      finalUserMessageParts.push("{{userInput}}");
      finalUserMessageParts.push("</userInput>");
    }

    // Add memory section after userInput
    finalUserMessageParts.push("");
    finalUserMessageParts.push("<memory>");
    finalUserMessageParts.push("{{memory}}");
    finalUserMessageParts.push("</memory>");

    finalUserMessageParts.push(PromptLibrary.get(systemPresetType, language, "structure"));
    finalUserMessageParts.push("");
    finalUserMessageParts.push("<outputFormat>");
    if (language === "zh") {
      finalUserMessageParts.push("【输出格式要求】");
      finalUserMessageParts.push(`请严格按照以下格式输出回复，输出${contextData.number}个字符的回复内容，并使用中文输出。`);
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<output>");
      finalUserMessageParts.push("在这里输出你的主要回应内容，包括角色的对话、行动、心理描述等。");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<next_prompts>");
      finalUserMessageParts.push("- [根据玩家当前状态做出重大决断，引发主线推进或支线开启，第三方人称叙事，不超过15字]");
      finalUserMessageParts.push("- [引导进入未知或新领域，引发关键物品/人物/真相出现，第三方人称叙事，不超过15字]");
      finalUserMessageParts.push("- [表达重要情感抉择或人际关系变化，影响未来走向，第三方人称叙事，不超过15字]");
      finalUserMessageParts.push("</next_prompts>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<events>");
      finalUserMessageParts.push("[核心事件1，简洁陈述] ——> [核心事件2，简洁陈述] ——> [核心事件3，简洁陈述] ——> [核心事件4，简洁陈述] ——> [...]");
      finalUserMessageParts.push("</events>");
      finalUserMessageParts.push("</output>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("注意：必须严格遵循上述XML标签格式，所有内容都必须包含在output标签内。");
    } else {
      finalUserMessageParts.push("【Output Format Requirements】");
      finalUserMessageParts.push(`Please strictly follow the format below for your response, and output a response of ${contextData.number} characters, and output in English.`);
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<output>");
      finalUserMessageParts.push("Output your main response content here, including character dialogue, actions, psychological descriptions, etc.");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<next_prompts>");
      finalUserMessageParts.push("- [Make a major decision based on the player\'s current state, triggering main plot advancement or side-quest initiation, third-person narrative, within 15 words]");
      finalUserMessageParts.push("- [Guide into unknown or new areas, triggering the appearance of key items/characters/truths, third-person narrative, within 15 words]");
      finalUserMessageParts.push("- [Express important emotional choices or changes in interpersonal relationships, influencing future direction, third-person narrative, within 15 words]");
      finalUserMessageParts.push("</next_prompts>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<events>");
      finalUserMessageParts.push("[Core Event 1, concise statement] --> [Core Event 2, concise statement] --> [Core Event 3, concise statement] --> [Core Event 4, concise statement] --> [...]");
      finalUserMessageParts.push("</events>");
      finalUserMessageParts.push("</output>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("Note: You must strictly adhere to the XML tag format above. All content must be contained within the output tag.");
    }
    finalUserMessageParts.push("</outputFormat>");

    return {
      systemMessage: finalSystemMessageParts.filter(Boolean).join("\n\n"),
      userMessage: finalUserMessageParts.filter(Boolean).join("\n\n"),
    };
  }

  private static _getDefaultFramework(language: "zh" | "en" = "zh", contextData: { username?: string; charName?: string; number?: number }, systemPresetType: PromptKey = "mirror_realm"): { systemMessage: string; userMessage: string } {
    const orderedSystemIdentifiers = BUILTIN_SYSTEM_SLOT_IDENTIFIERS;
    const orderedUserIdentifiers = BUILTIN_USER_SLOT_IDENTIFIERS;

    const finalSystemMessageParts: string[] = [];
    for (const id of orderedSystemIdentifiers) {
      finalSystemMessageParts.push(`<${id}>`);

      if (id === "main") {
        finalSystemMessageParts.push(PromptLibrary.get(systemPresetType, language, "prompt"));
      } else if (id === "worldInfoBefore" || id === "worldInfoAfter") {
        finalSystemMessageParts.push(`{{${id}}}`);
      }

      finalSystemMessageParts.push(`</${id}>`);
    }

    const finalUserMessageParts: string[] = [];
    let hasUserInputSection = false;

    for (const id of orderedUserIdentifiers) {
      finalUserMessageParts.push(`<${id}>`);

      if (id === "enhanceDefinitions") {
        finalUserMessageParts.push(PromptLibrary.get(systemPresetType, language, "cot"));
        finalUserMessageParts.push("\n\n");
        finalUserMessageParts.push(PromptLibrary.get(systemPresetType, language, "structure"));
      } else if (id === "chatHistory" || id === "userInput") {
        finalUserMessageParts.push(`{{${id}}}`);
        if (id === "userInput") {
          hasUserInputSection = true;
        }
      }

      finalUserMessageParts.push(`</${id}>`);
    }
    if (!hasUserInputSection) {
      finalUserMessageParts.push("<userInput>");
      finalUserMessageParts.push("{{userInput}}");
      finalUserMessageParts.push("</userInput>");
    }

    // Add memory section after userInput
    finalUserMessageParts.push("");
    finalUserMessageParts.push("<memory>");
    finalUserMessageParts.push("{{memory}}");
    finalUserMessageParts.push("</memory>");

    finalUserMessageParts.push("");
    finalUserMessageParts.push("<outputFormat>");
    if (language === "zh") {
      finalUserMessageParts.push("【输出格式要求】");
      finalUserMessageParts.push(`请严格按照以下格式输出回复，输出${contextData.number}个字符的回复内容`);
      finalUserMessageParts.push("");
      finalUserMessageParts.push("【输出语言要求】");
      finalUserMessageParts.push("使用中文输出，文本内容、状态栏内容都使用中文输出,如果先前使用英文输出，也依然使用中文输出。");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<output>");
      finalUserMessageParts.push("在这里输出你的主要回应内容，包括角色的对话、行动、心理描述等。");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<next_prompts>");
      finalUserMessageParts.push("- [根据玩家当前状态做出重大决断，引发主线推进或支线开启，第三方人称叙事，不超过15字]");
      finalUserMessageParts.push("- [引导进入未知或新领域，引发关键物品/人物/真相出现，第三方人称叙事，不超过15字]");
      finalUserMessageParts.push("- [表达重要情感抉择或人际关系变化，影响未来走向，第三方人称叙事，不超过15字]");
      finalUserMessageParts.push("</next_prompts>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<events>");
      finalUserMessageParts.push("[核心事件1，简洁陈述] ——> [核心事件2，简洁陈述] ——> [核心事件3，简洁陈述] ——> [核心事件4，简洁陈述] ——> [...]");
      finalUserMessageParts.push("</events>");
      finalUserMessageParts.push("</output>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("注意：必须严格遵循上述XML标签格式，所有内容都必须包含在output标签内。");
    } else {
      finalUserMessageParts.push("【Output Format Requirements】");
      finalUserMessageParts.push(`Please strictly follow the format below for your response, and output a response of ${contextData.number} characters`);
      finalUserMessageParts.push("");
      finalUserMessageParts.push("【Output Language Requirements】");
      finalUserMessageParts.push("Output in English, text content, status bar content, and previous English output should still be output in English.");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<output>");
      finalUserMessageParts.push("Output your main response content here, including character dialogue, actions, psychological descriptions, etc.");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<next_prompts>");
      finalUserMessageParts.push("- [Make a major decision based on the player\'s current state, triggering main plot advancement or side-quest initiation, third-person narrative, within 15 words]");
      finalUserMessageParts.push("- [Guide into unknown or new areas, triggering the appearance of key items/characters/truths, third-person narrative, within 15 words]");
      finalUserMessageParts.push("- [Express important emotional choices or changes in interpersonal relationships, influencing future direction, third-person narrative, within 15 words]");
      finalUserMessageParts.push("</next_prompts>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("<events>");
      finalUserMessageParts.push("[Core Event 1, concise statement] --> [Core Event 2, concise statement] --> [Core Event 3, concise statement] --> [Core Event 4, concise statement] --> [...]");
      finalUserMessageParts.push("</events>");
      finalUserMessageParts.push("</output>");
      finalUserMessageParts.push("");
      finalUserMessageParts.push("Note: You must strictly adhere to the XML tag format above. All content must be contained within the output tag.");
    }
    finalUserMessageParts.push("</outputFormat>");
    return {
      systemMessage: finalSystemMessageParts.filter(Boolean).join("\n\n"),
      userMessage: finalUserMessageParts.filter(Boolean).join("\n\n"),
    };
  }

  private static _formatPromptContent(
    prompt: PresetPrompt,
    language: "zh" | "en",
    contextData: { username?: string; charName?: string; number?: number },
  ): string {
    let contentToAppend = "";

    const isAlwaysMarked = (prompt.identifier === "worldInfoBefore" || prompt.identifier === "worldInfoAfter" || prompt.identifier === "chatHistory" || prompt.identifier === "userInput" || prompt.identifier === "memory");

    if (isAlwaysMarked) {
      contentToAppend += `{{${prompt.identifier}}}`;
    }

    if (prompt.content) {
      let adaptedPromptContent = adaptText(
        prompt.content,
        language,
        contextData.username,
        contextData.charName,
      );
      if (prompt.name) {
        adaptedPromptContent = `【${prompt.name}】\n${adaptedPromptContent}`;
      }

      if (contentToAppend) {
        contentToAppend += `\n\n${adaptedPromptContent}`;
      } else {
        contentToAppend = adaptedPromptContent;
      }
    }
    return contentToAppend;
  }
}

/** 把内置表里还没出现的槽位补在后面 —— 占位符一个都不能少。 */
function appendMissing(derived: string[], builtin: readonly string[]): string[] {
  const result = [...derived];
  for (const identifier of builtin) {
    if (!result.includes(identifier)) result.push(identifier);
  }
  return result;
}
