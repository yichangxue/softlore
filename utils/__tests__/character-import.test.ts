import { beforeEach, describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { LocalStorageAdapter } from "@/lib/storage/local-adapter";
import { __setStorageForTests } from "@/lib/storage";
import { buildCardFile, installTestStorage } from "@/utils/__tests__/fixtures/png-card";
import { handleCharacterUpload } from "@/function/character/import";
import { buildCharacterCardExport } from "@/function/character/export";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { WorldBookOperations } from "@/lib/data/roleplay/world-book-operation";
import { RegexScriptOperations } from "@/lib/data/roleplay/regex-script-operation";
import { importWorldBookFromJson } from "@/function/worldbook/import";
import { importRegexScriptFromJson } from "@/function/regex/import";
import { buildWorldBookExport } from "@/function/worldbook/export";
import { buildRegexScriptExport } from "@/function/regex/export";
import { saveAdvancedWorldBookEntry } from "@/function/worldbook/edit";
import { Character } from "@/lib/core/character";
import { ST_REGEX_PLACEMENT } from "@/lib/models/regex-script-model";

installTestStorage();

/**
 * 端到端：真走「PNG → 解析 → 落库 → 读回 → 导出」整条链路。
 *
 * 用的是真 storage 适配器（fake-indexeddb），只有库名换掉以免测试互串。
 */

const V3_CARD = {
  spec: "chara_card_v3",
  spec_version: "3.0",
  data: {
    name: "赛拉菲娜",
    description: "森林的守护者",
    personality: "温柔、护短",
    scenario: "Eldoria 的林间空地",
    first_mes: "「你迷路了吗？」",
    mes_example: "<START>\n{{char}}: 欢迎。",
    creator_notes: "创作者备注",
    system_prompt: "你是赛拉菲娜",
    post_history_instructions: "保持森林守护者的口吻",
    tags: ["奇幻", "森林"],
    creator: "OtisAlejandro",
    character_version: "1.0.0",
    alternate_greetings: ["第一次问候", "第二次问候"],
    group_only_greetings: [],
    extensions: {
      talkativeness: "0.5",
      world: "Eldoria",
      regex_scripts: [
        {
          id: "r1",
          scriptName: "去掉星号",
          findRegex: "/\\*/g",
          replaceString: "",
          trimStrings: [],
          placement: [2],
          markdownOnly: true,
        },
      ],
    },
    character_book: {
      name: "Eldoria",
      entries: {
        "0": {
          id: 0,
          keys: ["eldoria", "森林"],
          secondary_keys: ["守护"],
          comment: "森林设定",
          content: "Eldoria 是一片魔法森林。",
          constant: false,
          selective: true,
          insertion_order: 10,
          enabled: true,
          position: 0,
          use_regex: false,
          extensions: { position: 0, depth: 4 },
        },
      },
    },
  },
};

const V2_CARD = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "V2 角色",
    description: "v2 描述",
    personality: "",
    scenario: "",
    first_mes: "v2 问候",
    mes_example: "",
    creator_notes: "v2 备注",
    system_prompt: "",
    post_history_instructions: "",
    tags: ["v2"],
    creator: "",
    character_version: "2.0",
    alternate_greetings: [],
    extensions: {},
  },
};

const V1_CARD = {
  name: "裸对象角色",
  description: "v1 描述",
  personality: "v1 性格",
  scenario: "v1 场景",
  first_mes: "v1 问候",
  mes_example: "v1 示例",
  creatorcomment: "v1 创作者备注",
  tags: ["v1"],
  character_book: {
    entries: [{ keys: ["森林"], content: "v1 世界书内容", enabled: true, insertion_order: 1 }],
  },
  extensions: {
    regex_scripts: [{ scriptName: "v1 正则", findRegex: "/a/g", replaceString: "b", placement: [1] }],
  },
};

let dbSeq = 0;
beforeEach(() => {
  __setStorageForTests(new LocalStorageAdapter(`CharacterAppDB-import-test-${Date.now()}-${dbSeq++}`));
});

describe("handleCharacterUpload：v3 卡", () => {
  it("导入成功，版本识别为 v3，世界书与正则都落库", async () => {
    const file = buildCardFile([
      { keyword: "chara", payload: V2_CARD },
      { keyword: "ccv3", payload: V3_CARD },
    ]);

    const result = await handleCharacterUpload(file);

    expect(result.success).toBe(true);
    expect(result.cardVersion).toBe("v3");
    expect(result.hasWorldBook).toBe(true);
    expect(result.worldBookEntryCount).toBe(1);
    expect(result.hasRegexScripts).toBe(true);
    expect(result.regexScriptCount).toBe(1);
    expect(result.alternateGreetingCount).toBe(2);
  });

  it("落库后从记录里能读出任务要求的全部字段", async () => {
    const file = buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]);
    const { characterId } = await handleCharacterUpload(file);

    const record = await LocalCharacterRecordOperations.getCharacterById(characterId);
    const data = (record.data as any).data;

    expect(data.name).toBe("赛拉菲娜");
    expect(data.description).toBe("森林的守护者");
    expect(data.personality).toBe("温柔、护短");
    expect(data.scenario).toBe("Eldoria 的林间空地");
    expect(data.first_mes).toBe("「你迷路了吗？」");
    expect(data.mes_example).toContain("欢迎");
    expect(data.creator_notes).toBe("创作者备注");
    expect(data.system_prompt).toBe("你是赛拉菲娜");
    expect(data.post_history_instructions).toBe("保持森林守护者的口吻");
    expect(data.alternate_greetings).toEqual(["第一次问候", "第二次问候"]);
    expect(data.tags).toEqual(["奇幻", "森林"]);
    expect(data.creator).toBe("OtisAlejandro");
    expect(data.character_version).toBe("1.0.0");
    expect(data.extensions.world).toBe("Eldoria");
    expect(data.extensions.talkativeness).toBe("0.5");
  });

  it("Character 视图层也能读到备用问候与标签", async () => {
    const file = buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]);
    const { characterId } = await handleCharacterUpload(file);
    const record = await LocalCharacterRecordOperations.getCharacterById(characterId);

    const character = new Character(record);
    expect(character.characterData.name).toBe("赛拉菲娜");
    expect(character.characterData.alternate_greetings).toEqual(["第一次问候", "第二次问候"]);
    expect(character.characterData.tags).toEqual(["奇幻", "森林"]);
    expect(character.characterData.creator).toBe("OtisAlejandro");
    expect(character.getData("zh").name).toBe("赛拉菲娜");
  });

  it("世界书条目的 position 0 / depth / 关键词都保住了", async () => {
    const file = buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]);
    const { characterId } = await handleCharacterUpload(file);

    const book = await WorldBookOperations.getWorldBook(characterId);
    const entry = Object.values(book!)[0];

    expect(entry.keys).toEqual(["eldoria", "森林"]);
    expect(entry.secondary_keys).toEqual(["守护"]);
    expect(entry.position).toBe(0);
    expect(entry.depth).toBe(4);
    expect(entry.insertion_order).toBe(10);
  });

  it("卡里的正则脚本进来了，且 ST 的作用阶段进 stPlacement", async () => {
    const file = buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]);
    const { characterId } = await handleCharacterUpload(file);

    const scripts = await RegexScriptOperations.getRegexScripts(characterId);
    const script = Object.values(scripts!)[0];

    expect(script.scriptName).toBe("去掉星号");
    expect(script.stPlacement).toEqual([ST_REGEX_PLACEMENT.AI_OUTPUT]);
    expect(script.markdownOnly).toBe(true);
  });
});

describe("handleCharacterUpload：v2 卡", () => {
  it("导入成功，版本识别为 v2", async () => {
    const result = await handleCharacterUpload(buildCardFile([{ keyword: "chara", payload: V2_CARD }]));

    expect(result.success).toBe(true);
    expect(result.cardVersion).toBe("v2");

    const record = await LocalCharacterRecordOperations.getCharacterById(result.characterId);
    expect((record.data as any).data.name).toBe("V2 角色");
    expect((record.data as any).data.creator_notes).toBe("v2 备注");
  });

  it("ccv3 缺失时退回 chara，不会读错", async () => {
    const result = await handleCharacterUpload(buildCardFile([{ keyword: "chara", payload: V2_CARD }]));
    expect(result.characterData.data.name).toBe("V2 角色");
  });
});

describe("handleCharacterUpload：v1 裸对象卡（历史实现会丢掉世界书与正则）", () => {
  it("导入成功，版本识别为 v1", async () => {
    const result = await handleCharacterUpload(buildCardFile([{ keyword: "chara", payload: V1_CARD }]));

    expect(result.success).toBe(true);
    expect(result.cardVersion).toBe("v1");
    expect(result.characterData.data.name).toBe("裸对象角色");
    expect(result.characterData.creatorcomment).toBe("v1 创作者备注");
  });

  it("顶层 character_book 现在能被导入（原来是 false）", async () => {
    const result = await handleCharacterUpload(buildCardFile([{ keyword: "chara", payload: V1_CARD }]));

    expect(result.hasWorldBook).toBe(true);
    expect(result.worldBookEntryCount).toBe(1);

    const book = await WorldBookOperations.getWorldBook(result.characterId);
    const entry = Object.values(book!)[0];
    expect(entry.keys).toEqual(["森林"]);
    expect(entry.content).toBe("v1 世界书内容");
  });

  it("顶层 extensions.regex_scripts 现在能被导入（原来是 false）", async () => {
    const result = await handleCharacterUpload(buildCardFile([{ keyword: "chara", payload: V1_CARD }]));

    expect(result.hasRegexScripts).toBe(true);
    const scripts = await RegexScriptOperations.getRegexScripts(result.characterId);
    const script = Object.values(scripts!)[0];
    expect(script.scriptName).toBe("v1 正则");
    expect(script.stPlacement).toEqual([ST_REGEX_PLACEMENT.USER_INPUT]);
  });
});

describe("世界书 JSON 导入：SillyTavern 字段不丢", () => {
  const ST_BOOK = {
    entries: {
      "0": {
        uid: 0,
        key: ["dragon", "wyrm"],
        keysecondary: ["fire"],
        comment: "dragon lore",
        content: "Dragons are ancient.",
        constant: false,
        vectorized: false,
        selective: true,
        selectiveLogic: 0,
        addMemo: true,
        order: 100,
        position: 0,
        disable: false,
        excludeRecursion: false,
        preventRecursion: false,
        delayUntilRecursion: false,
        probability: 80,
        useProbability: true,
        depth: 4,
        group: "beasts",
        groupOverride: false,
        groupWeight: 100,
        scanDepth: null,
        caseSensitive: null,
        matchWholeWords: null,
        useGroupScoring: null,
        automationId: "auto1",
        role: 1,
        sticky: 3,
        cooldown: 5,
        delay: 10,
        displayIndex: 0,
        ignoreBudget: false,
        outletName: "o1",
      },
    },
  };

  it("导入成功并统计出保留下来的 ST 字段数", async () => {
    const result = await importWorldBookFromJson("char_wb_1", ST_BOOK);

    expect(result.success).toBe(true);
    expect(result.importedCount).toBe(1);
    expect(result.sourceShape).toBe("sillytavern-entries");
    // probability / group / role / sticky / cooldown / delay / scanDepth … 都在
    expect(result.preservedFieldCount).toBeGreaterThanOrEqual(15);
  });

  it("probability / group / role / sticky 等字段真的存下来了", async () => {
    await importWorldBookFromJson("char_wb_2", ST_BOOK);
    const book = await WorldBookOperations.getWorldBook("char_wb_2");
    const entry = Object.values(book!)[0];

    expect(entry.keys).toEqual(["dragon", "wyrm"]);
    expect(entry.secondary_keys).toEqual(["fire"]);
    expect(entry.insertion_order).toBe(100);
    expect(entry.position).toBe(0);
    expect(entry.enabled).toBe(true);
    expect(entry.stExtra).toMatchObject({
      probability: 80,
      useProbability: true,
      group: "beasts",
      role: 1,
      sticky: 3,
      cooldown: 5,
      delay: 10,
      automationId: "auto1",
      outletName: "o1",
      displayIndex: 0,
    });
  });

  it("编辑单条条目不会把 ST 独有字段洗掉", async () => {
    await importWorldBookFromJson("char_wb_3", ST_BOOK);
    const book = await WorldBookOperations.getWorldBook("char_wb_3");
    const entryId = Object.keys(book!)[0];

    await saveAdvancedWorldBookEntry("char_wb_3", {
      entry_id: entryId,
      content: "Dragons are REALLY ancient.",
      keys: ["dragon"],
      comment: "改过的备注",
      position: 0,
      depth: 4,
      enabled: true,
      selective: true,
      constant: false,
      insertion_order: 100,
      use_regex: false,
    });

    const updated = (await WorldBookOperations.getWorldBook("char_wb_3"))![entryId];
    expect(updated.content).toBe("Dragons are REALLY ancient.");
    expect(updated.keys).toEqual(["dragon"]);
    expect(updated.position).toBe(0);
    expect(updated.stExtra).toMatchObject({ probability: 80, group: "beasts", role: 1, sticky: 3 });
  });

  it("导出的文件是 ST 能吃的形状，且往返字段一致", async () => {
    await importWorldBookFromJson("char_wb_4", ST_BOOK);
    const exported = await buildWorldBookExport("char_wb_4");

    expect(exported.entryCount).toBe(1);
    expect(exported.data).toHaveProperty("entries");

    const entries = (exported.data as any).entries;
    const first = entries["0"];
    expect(first.key).toEqual(["dragon", "wyrm"]);
    expect(first.keysecondary).toEqual(["fire"]);
    expect(first.order).toBe(100);
    expect(first.position).toBe(0);
    expect(first.disable).toBe(false);
    expect(first.probability).toBe(80);
    expect(first.group).toBe("beasts");
    expect(first.role).toBe(1);
    expect(first.sticky).toBe(3);

    // 再导回来还是同一份东西
    const again = await importWorldBookFromJson("char_wb_5", JSON.parse(exported.json));
    expect(again.importedCount).toBe(1);
    const reloaded = Object.values((await WorldBookOperations.getWorldBook("char_wb_5"))!)[0];
    expect(reloaded.keys).toEqual(["dragon", "wyrm"]);
    expect(reloaded.stExtra).toMatchObject({ probability: 80, group: "beasts" });
  });

  it("老格式（裸数组，key/order 命名）也能导入", async () => {
    const result = await importWorldBookFromJson("char_wb_6", [
      { key: ["老格式"], content: "老格式内容", order: 5, disable: true },
    ]);

    expect(result.success).toBe(true);
    expect(result.sourceShape).toBe("bare-array");

    const entry = Object.values((await WorldBookOperations.getWorldBook("char_wb_6"))!)[0];
    expect(entry.keys).toEqual(["老格式"]);
    expect(entry.insertion_order).toBe(5);
    expect(entry.enabled).toBe(false);
  });

  it("文件级的 name 与顶层额外键往返不丢", async () => {
    await importWorldBookFromJson("char_wb_7", {
      name: "Eldoria 世界书",
      someTopLevelKey: { hello: "world" },
      entries: { "0": ST_BOOK.entries["0"] },
    });

    const exported = await buildWorldBookExport("char_wb_7");
    expect(exported.data.name).toBe("Eldoria 世界书");
    expect((exported.data as any).someTopLevelKey).toEqual({ hello: "world" });
    expect(Object.keys((exported.data as any).entries)).toEqual(["0"]);
  });
});

describe("正则 JSON 导入：SillyTavern 字段不丢", () => {
  const ST_REGEX = [
    {
      id: "uuid-1",
      scriptName: "Rename",
      findRegex: "/{{char}}/g",
      replaceString: "X",
      trimStrings: ["a"],
      placement: [1, 2],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      runOnEdit: true,
      substituteRegex: 2,
      minDepth: 2,
      maxDepth: 6,
      someToolField: { keep: "me" },
    },
  ];

  it("导入成功并统计保留下来的字段数", async () => {
    const result = await importRegexScriptFromJson("char_re_1", ST_REGEX);

    expect(result.success).toBe(true);
    expect(result.importedCount).toBe(1);
    expect(result.preservedFieldCount).toBeGreaterThanOrEqual(2);
  });

  it("ST 的标记字段与未知字段都存下来了", async () => {
    await importRegexScriptFromJson("char_re_2", ST_REGEX);
    const script = Object.values((await RegexScriptOperations.getRegexScripts("char_re_2"))!)[0];

    expect(script.findRegex).toBe("/{{char}}/g");
    expect(script.markdownOnly).toBe(true);
    expect(script.runOnEdit).toBe(true);
    expect(script.substituteRegex).toBe(2);
    expect(script.stPlacement).toEqual([1, 2]);
    expect(script.stExtra!.someToolField).toEqual({ keep: "me" });
  });

  it("导出的 JSON 是数组，字段是 ST 的命名，能直接导入 ST", async () => {
    await importRegexScriptFromJson("char_re_3", ST_REGEX);
    const exported = await buildRegexScriptExport("char_re_3");

    expect(exported.scriptCount).toBe(1);
    expect(Array.isArray(exported.data)).toBe(true);

    const script = exported.data[0];
    expect(script.scriptName).toBe("Rename");
    expect(script.findRegex).toBe("/{{char}}/g");
    expect(script.placement).toEqual([1, 2]);
    expect(script.markdownOnly).toBe(true);
    expect(script.substituteRegex).toBe(2);
    expect(script.someToolField).toEqual({ keep: "me" });
  });
});

describe("角色卡导出：世界书与正则装回卡里", () => {
  it("导出的 v3 卡带着 character_book 与 extensions.regex_scripts", async () => {
    const { characterId } = await handleCharacterUpload(
      buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]),
    );

    const exported = await buildCharacterCardExport(characterId);
    const card = exported.card as any;

    expect(card.spec).toBe("chara_card_v3");
    expect(card.spec_version).toBe("3.0");
    expect(card.data.name).toBe("赛拉菲娜");
    expect(card.data.alternate_greetings).toEqual(["第一次问候", "第二次问候"]);
    expect(card.data.character_book.entries).toHaveLength(1);
    expect(card.data.character_book.entries[0].keys).toEqual(["eldoria", "森林"]);
    expect(card.data.extensions.regex_scripts).toHaveLength(1);
    expect(card.data.extensions.regex_scripts[0].scriptName).toBe("去掉星号");
    expect(exported.worldBookEntryCount).toBe(1);
    expect(exported.regexScriptCount).toBe(1);
  });

  it("导出的卡能被自己再导入一次，字段不衰减", async () => {
    const { characterId } = await handleCharacterUpload(
      buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]),
    );
    const exported = await buildCharacterCardExport(characterId);

    const reimported = await handleCharacterUpload(
      buildCardFile([{ keyword: "chara", payload: exported.card }]),
    );

    expect(reimported.cardVersion).toBe("v3");
    expect(reimported.characterData.data.name).toBe("赛拉菲娜");
    expect(reimported.characterData.data.alternate_greetings).toEqual(["第一次问候", "第二次问候"]);
    expect(reimported.worldBookEntryCount).toBe(1);
    expect(reimported.regexScriptCount).toBe(1);
  });

  it("v2 卡也能导出成 v2", async () => {
    const { characterId } = await handleCharacterUpload(
      buildCardFile([{ keyword: "chara", payload: V2_CARD }]),
    );
    const exported = await buildCharacterCardExport(characterId, { version: "v2" });
    const card = exported.card as any;

    expect(card.spec).toBe("chara_card_v2");
    expect(card.spec_version).toBe("2.0");
    expect(card.data.name).toBe("V2 角色");
    expect(card.data.group_only_greetings).toBeUndefined();
  });
});
