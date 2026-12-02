import { describe, expect, it } from "vitest";
import { PresetPrompt } from "@/lib/models/preset-model";
import { PresetAssembler, orderPromptsForAssembly } from "@/lib/core/preset-assembler";

/**
 * 预设注入顺序。
 *
 * 验收里那条硬要求是"导入一份 SillyTavern 预设后，注入顺序要与 ST 里看到的一致"。
 * 这里的 fixture 照 ST `default/content/presets/openai/Default.json` 的
 * `prompt_order`（group 100001）简化而来：下标就是 ST 界面上看到的顺序，
 * 导入时 `PresetOperations.importPreset` 会把它写进 `prompt.position`。
 *
 * 改动前的问题不是"排序写错了"，而是顺序压根不看 `position`：装配器照着两张写死
 * 的标识符数组渲染，于是 `jailbreak` 永远排在 `chatHistory` 前面 —— 与 ST 相反
 * （ST 的 jailbreak 是 post-history instructions）。
 */

function prompt(partial: Partial<PresetPrompt> & { identifier: string }): PresetPrompt {
  return { name: partial.identifier, enabled: true, ...partial };
}

/** ST Default.json（character 100001 那一组）的 prompt_order 下标。 */
const ST_DEFAULT_POSITIONS: Record<string, number> = {
  main: 0,
  worldInfoBefore: 1,
  personaDescription: 2,
  charDescription: 3,
  charPersonality: 4,
  scenario: 5,
  enhanceDefinitions: 6,
  nsfw: 7,
  worldInfoAfter: 8,
  dialogueExamples: 9,
  chatHistory: 10,
  jailbreak: 11,
};

/** 造一份与 ST 结构一致的预设：内容里带唯一标记，方便断言顺序。 */
function buildStStylePreset(): PresetPrompt[] {
  return [
    prompt({ identifier: "main", content: "主提示词", position: ST_DEFAULT_POSITIONS.main }),
    prompt({ identifier: "worldInfoBefore", position: ST_DEFAULT_POSITIONS.worldInfoBefore }),
    prompt({ identifier: "personaDescription", content: "玩家设定", position: ST_DEFAULT_POSITIONS.personaDescription }),
    prompt({ identifier: "charDescription", position: ST_DEFAULT_POSITIONS.charDescription }),
    prompt({ identifier: "charPersonality", position: ST_DEFAULT_POSITIONS.charPersonality }),
    prompt({ identifier: "scenario", position: ST_DEFAULT_POSITIONS.scenario }),
    prompt({ identifier: "enhanceDefinitions", content: "增强定义", enabled: false, position: ST_DEFAULT_POSITIONS.enhanceDefinitions }),
    prompt({ identifier: "nsfw", content: "NSFW 补充", position: ST_DEFAULT_POSITIONS.nsfw }),
    prompt({ identifier: "worldInfoAfter", position: ST_DEFAULT_POSITIONS.worldInfoAfter }),
    prompt({ identifier: "dialogueExamples", position: ST_DEFAULT_POSITIONS.dialogueExamples }),
    prompt({ identifier: "chatHistory", position: ST_DEFAULT_POSITIONS.chatHistory }),
    prompt({ identifier: "jailbreak", content: "后置指令", position: ST_DEFAULT_POSITIONS.jailbreak }),
  ];
}

/** 取某个 `<tag>` 在文本里的位置，找不到返回 -1。 */
function indexOfTag(text: string, tag: string, closing = false): number {
  return text.indexOf(closing ? `</${tag}>` : `<${tag}>`);
}

describe("响应 ST 的 prompt_order 顺序", () => {
  const preset = buildStStylePreset();
  const assembled = PresetAssembler.assemblePrompts(preset, "zh", false, { username: "旅人", charName: "艾拉", number: 400 });

  it("system 侧：main → worldInfoBefore → charDescription → charPersonality → scenario → worldInfoAfter", () => {
    const order = ["main", "worldInfoBefore", "charDescription", "charPersonality", "scenario", "worldInfoAfter"];
    const indices = order.map(tag => indexOfTag(assembled.systemMessage, tag));
    expect(indices.every(index => index >= 0)).toBe(true);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it("user 侧：dialogueExamples → chatHistory → jailbreak（ST 把 jailbreak 放在历史之后）", () => {
    const examples = indexOfTag(assembled.userMessage, "dialogueExamples");
    const chatHistory = indexOfTag(assembled.userMessage, "chatHistory");
    const jailbreak = indexOfTag(assembled.userMessage, "jailbreak");

    expect(examples).toBeGreaterThanOrEqual(0);
    expect(chatHistory).toBeGreaterThan(examples);
    expect(jailbreak).toBeGreaterThan(chatHistory);
  });

  it("自定义条目跟在自己那一格后面（personaDescription 落在 worldInfoBefore 段里，nsfw 落在 scenario 段里）", () => {
    const worldInfoBeforeStart = indexOfTag(assembled.systemMessage, "worldInfoBefore");
    const worldInfoBeforeEnd = indexOfTag(assembled.systemMessage, "worldInfoBefore", true);
    const personaAt = assembled.systemMessage.indexOf("玩家设定");
    expect(personaAt).toBeGreaterThan(worldInfoBeforeStart);
    expect(personaAt).toBeLessThan(worldInfoBeforeEnd);

    const scenarioStart = indexOfTag(assembled.systemMessage, "scenario");
    const scenarioEnd = indexOfTag(assembled.systemMessage, "scenario", true);
    const nsfwAt = assembled.systemMessage.indexOf("NSFW 补充");
    expect(nsfwAt).toBeGreaterThan(scenarioStart);
    expect(nsfwAt).toBeLessThan(scenarioEnd);
  });

  it("被禁用的条目不带内容进来", () => {
    expect(assembled.userMessage).not.toContain("增强定义");
    expect(assembled.systemMessage).not.toContain("增强定义");
  });

  it("骨架占位符一个都不少（少了世界书/历史就注不进去了）", () => {
    for (const placeholder of ["{{worldInfoBefore}}", "{{worldInfoAfter}}", "{{chatHistory}}", "{{userInput}}"]) {
      const where = placeholder.includes("worldInfo") ? assembled.systemMessage : assembled.userMessage;
      expect(where).toContain(placeholder);
    }
  });
});

describe("顺序真的可调（position 是唯一依据）", () => {
  it("把 scenario 挪到 charDescription 前面 → 输出跟着变", () => {
    const preset = [
      prompt({ identifier: "main", content: "主提示词", position: 0 }),
      prompt({ identifier: "charDescription", content: "角色描述", position: 3 }),
      prompt({ identifier: "scenario", content: "场景", position: 1 }),
    ];
    const { systemMessage } = PresetAssembler.assemblePrompts(preset, "zh", false, {});

    expect(indexOfTag(systemMessage, "scenario")).toBeLessThan(indexOfTag(systemMessage, "charDescription"));
    expect(systemMessage.indexOf("场景")).toBeLessThan(systemMessage.indexOf("角色描述"));
  });

  it("调转 dialogueExamples 与 chatHistory → user 侧顺序跟着调转", () => {
    const preset = [
      prompt({ identifier: "main", content: "主提示词", position: 0 }),
      prompt({ identifier: "chatHistory", position: 1 }),
      prompt({ identifier: "dialogueExamples", position: 2 }),
    ];
    const { userMessage } = PresetAssembler.assemblePrompts(preset, "zh", false, {});

    expect(indexOfTag(userMessage, "chatHistory")).toBeLessThan(indexOfTag(userMessage, "dialogueExamples"));
  });

  it("自定义条目的 position 决定它落在哪一格之间", () => {
    const preset = [
      prompt({ identifier: "main", content: "主提示词", position: 0 }),
      prompt({ identifier: "custom_early", content: "靠前的自定义", position: 1 }),
      prompt({ identifier: "charDescription", content: "角色描述", position: 2 }),
    ];
    const { systemMessage } = PresetAssembler.assemblePrompts(preset, "zh", false, {});

    expect(indexOfTag(systemMessage, "main")).toBeLessThan(systemMessage.indexOf("靠前的自定义"));
    expect(systemMessage.indexOf("靠前的自定义")).toBeLessThan(indexOfTag(systemMessage, "charDescription"));
  });
});

describe("没有 position 时回落到内置顺序", () => {
  const preset = [
    prompt({ identifier: "charDescription", content: "角色描述" }),
    prompt({ identifier: "main", content: "主提示词" }),
    prompt({ identifier: "scenario", content: "场景" }),
  ];

  it("orderPromptsForAssembly 认得出'没有显式顺序'", () => {
    const ordered = orderPromptsForAssembly(preset).map(item => item.identifier);
    // 内置顺序是 main(0) < charDescription(2) < scenario(4)
    expect(ordered).toEqual(["main", "charDescription", "scenario"]);
  });

  it("装配结果就是内置那四张表", () => {
    const { systemMessage, userMessage } = PresetAssembler.assemblePrompts(preset, "zh", false, {});
    const systemOrder = ["main", "worldInfoBefore", "charDescription", "charPersonality", "scenario", "worldInfoAfter"]
      .map(tag => indexOfTag(systemMessage, tag));
    expect(systemOrder).toEqual([...systemOrder].sort((a, b) => a - b));

    const userOrder = ["dialogueExamples", "enhanceDefinitions", "jailbreak", "chatHistory", "userInput"]
      .map(tag => indexOfTag(userMessage, tag));
    expect(userOrder).toEqual([...userOrder].sort((a, b) => a - b));
  });

  it("自定义条目在没有 position 时跟随上一条已知槽位", () => {
    const withCustom = [
      prompt({ identifier: "main", content: "主提示词" }),
      prompt({ identifier: "custom_follow", content: "跟随的自定义" }),
      prompt({ identifier: "charDescription", content: "角色描述" }),
    ];
    const { systemMessage } = PresetAssembler.assemblePrompts(withCustom, "zh", false, {});

    expect(systemMessage.indexOf("跟随的自定义")).toBeGreaterThan(indexOfTag(systemMessage, "main"));
    expect(systemMessage.indexOf("跟随的自定义")).toBeLessThan(indexOfTag(systemMessage, "charDescription"));
  });
});

describe("role 只影响自定义条目的侧别", () => {
  it("role=user 的自定义条目落 user 侧", () => {
    const preset = [
      prompt({ identifier: "main", content: "主提示词", position: 0 }),
      prompt({ identifier: "custom_user_side", content: "用户侧补充", role: "user", position: 1 }),
    ];
    const { systemMessage, userMessage } = PresetAssembler.assemblePrompts(preset, "zh", false, {});

    expect(userMessage).toContain("用户侧补充");
    expect(systemMessage).not.toContain("用户侧补充");
  });

  it("内置槽位不受 role 影响（固定落 system 侧）", () => {
    const preset = [
      prompt({ identifier: "main", content: "主提示词", role: "user", position: 0 }),
    ];
    const { systemMessage } = PresetAssembler.assemblePrompts(preset, "zh", false, {});
    expect(systemMessage).toContain("主提示词");
  });
});

describe("空预设 / fastModel 走内置框架", () => {
  it("没有提示词时用 PromptLibrary 的默认框架", () => {
    const { systemMessage } = PresetAssembler.assemblePrompts([], "zh", false, { number: 300 });
    expect(systemMessage).toContain("<main>");
    expect(systemMessage).toContain("{{worldInfoBefore}}");
  });
});
