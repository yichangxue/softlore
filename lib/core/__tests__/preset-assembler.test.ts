import { describe, expect, it } from "vitest";
import { PresetPrompt } from "@/lib/models/preset-model";
import {
  BUILTIN_SYSTEM_SLOT_IDENTIFIERS,
  BUILTIN_USER_SLOT_IDENTIFIERS,
  CUSTOM_PROMPT_IDENTIFIER_PREFIX,
  DEFAULT_CUSTOM_PROMPT_ROLE,
  PresetAssembler,
  generateCustomPromptIdentifier,
  nextPromptPosition,
  orderPromptsForAssembly,
} from "@/lib/core/preset-assembler";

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

/* ------------------------------------------------------------------ *
 * 新增自定义提示词（T12 的另一半）
 *
 * 界面上只是点个"新增"按钮，但三个缺省值（identifier / position / role）
 * 决定了这条东西落到哪里、会不会把别人挤坏 —— 这里把它们钉住。
 * ------------------------------------------------------------------ */

describe("新增自定义提示词：identifier 生成", () => {
  it("从 custom_1 开始，跳过已占用的", () => {
    expect(generateCustomPromptIdentifier([])).toBe("custom_1");
    expect(generateCustomPromptIdentifier(["main", "chatHistory"])).toBe("custom_1");
    expect(generateCustomPromptIdentifier(["custom_1", "custom_2"])).toBe("custom_3");
    // 有空位就用空位，不无限往后长
    expect(generateCustomPromptIdentifier(["custom_1", "custom_3"])).toBe("custom_2");
  });

  it("生成出来的 identifier 一定不在内置槽位里（否则会顶掉 {{chatHistory}} 之类的占位符）", () => {
    const builtins = [...BUILTIN_SYSTEM_SLOT_IDENTIFIERS, ...BUILTIN_USER_SLOT_IDENTIFIERS];
    for (let round = 0; round < 5; round++) {
      const taken: string[] = [];
      for (let i = 0; i < 3; i++) taken.push(generateCustomPromptIdentifier(taken));
      for (const identifier of taken) {
        expect(builtins).not.toContain(identifier);
      }
    }
  });

  it("前缀是认得出的 custom_", () => {
    expect(generateCustomPromptIdentifier([]).startsWith(CUSTOM_PROMPT_IDENTIFIER_PREFIX)).toBe(true);
  });
});

describe("新增自定义提示词：position 缺省值（追加到末尾）", () => {
  it("有显式顺序时取最大值 +1", () => {
    expect(nextPromptPosition([prompt({ identifier: "main", position: 0 }), prompt({ identifier: "chatHistory", position: 10 })])).toBe(11);
  });

  it("一条带 position 的都没有 → 返回 undefined（写了反而会把别人挤到后面）", () => {
    expect(nextPromptPosition([prompt({ identifier: "main" }), prompt({ identifier: "chatHistory" })])).toBeUndefined();
    expect(nextPromptPosition([])).toBeUndefined();
  });
});

describe("新增自定义提示词：role 缺省值", () => {
  it("缺省是 user —— 落点与拖拽列表里看到的位置一致", () => {
    expect(DEFAULT_CUSTOM_PROMPT_ROLE).toBe("user");
  });

  it("追加到末尾的自定义条目真的排在最后，并且不破坏占位符", () => {
    const existing = buildStStylePreset();
    const identifier = generateCustomPromptIdentifier(existing.map(item => item.identifier));
    const position = nextPromptPosition(existing);
    const added = [
      ...existing,
      prompt({ identifier, name: "语气补充", content: "说话要冷淡", role: DEFAULT_CUSTOM_PROMPT_ROLE, position }),
    ];

    const { systemMessage, userMessage } = PresetAssembler.assemblePrompts(added, "zh", false, {});

    // 内容出现，且在 user 侧（jailbreak 段之后 —— jailbreak 是 ST 顺序里的最后一段）
    expect(userMessage).toContain("说话要冷淡");
    expect(systemMessage).not.toContain("说话要冷淡");
    expect(userMessage.indexOf("说话要冷淡")).toBeGreaterThan(userMessage.indexOf("<jailbreak>"));

    // 骨架占位符一个都没被顶掉
    for (const placeholder of ["{{worldInfoBefore}}", "{{worldInfoAfter}}"]) {
      expect(systemMessage).toContain(placeholder);
    }
    for (const placeholder of ["{{chatHistory}}", "{{userInput}}"]) {
      expect(userMessage).toContain(placeholder);
    }
  });

  it("没有显式顺序的预设新增条目 → 落在最后，且不会让整份预设顺序翻转", () => {
    const existing = [
      prompt({ identifier: "main", content: "主提示词" }),
      prompt({ identifier: "charDescription", content: "角色描述" }),
    ];
    const identifier = generateCustomPromptIdentifier(existing.map(item => item.identifier));
    const added = [...existing, prompt({ identifier, name: "补充", content: "补充内容", role: DEFAULT_CUSTOM_PROMPT_ROLE })];

    const { systemMessage, userMessage } = PresetAssembler.assemblePrompts(added, "zh", false, {});
    // 内置顺序没被破坏：main 仍在 charDescription 之前
    expect(systemMessage.indexOf("主提示词")).toBeLessThan(systemMessage.indexOf("角色描述"));
    // role=user 且预设里没有任何内置 user 槽位 → 落进 dialogueExamples 段
    expect(userMessage).toContain("补充内容");
    expect(userMessage.indexOf("补充内容")).toBeGreaterThan(userMessage.indexOf("<dialogueExamples>"));
  });
});
