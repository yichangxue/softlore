import { describe, expect, it } from "vitest";
import {
  buildCharacterCard,
  detectCharacterCardVersion,
  normalizeCharacterCard,
  toCharacterData,
  toStoredCharacterCard,
  CARD_SPEC_V2,
  CARD_SPEC_V3,
} from "@/utils/sillytavern/card";
import { buildCardFile, readCardChunks } from "@/utils/__tests__/fixtures/png-card";
import { readCharacterFromPng, writeCharacterToPng } from "@/utils/character-parser";

/**
 * 角色卡 v3 / v2 / v1 的解析与导出。
 *
 * 夹具按规范和 SillyTavern `src/character-card-parser.js`、`public/scripts/char-data.js`
 * 手写 —— 领域字段一个不少，另加两个"Softlore 用不到"的 v3 字段（assets、creation_date），
 * 用来证明原样保留。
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
    mes_example: "<START>\n{{user}}: 你好\n{{char}}: 欢迎。",
    creator_notes: "创作者备注 v3",
    system_prompt: "你是赛拉菲娜",
    post_history_instructions: "保持森林守护者的口吻",
    tags: ["奇幻", "森林"],
    creator: "OtisAlejandro",
    character_version: "1.0.0",
    alternate_greetings: ["第一次问候", "第二次问候"],
    group_only_greetings: ["群聊问候"],
    creation_date: 1700000000000,
    extensions: { talkativeness: "0.5", world: "Eldoria", depth_prompt: { prompt: "深", depth: 4, role: "system" } },
    assets: [{ type: "icon", uri: "ccdefault:", name: "main", ext: "png" }],
    character_book: {
      name: "Eldoria",
      entries: { "0": { id: 0, keys: ["eldoria"], content: "森林", enabled: true } },
    },
  },
};

const V2_CARD = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "V2 角色",
    description: "v2 描述",
    personality: "v2 性格",
    scenario: "v2 场景",
    first_mes: "v2 问候",
    mes_example: "v2 示例",
    creator_notes: "v2 备注",
    system_prompt: "",
    post_history_instructions: "",
    tags: ["v2"],
    creator: "someone",
    character_version: "2.2.2",
    alternate_greetings: ["v2 备用问候"],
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
  talkativeness: "0.5",
  fav: false,
  create_date: "2024-1-1",
  character_book: { entries: [{ keys: ["森林"], content: "v1 世界书", enabled: true }] },
  extensions: { regex_scripts: [{ scriptName: "v1 正则", findRegex: "/a/g", replaceString: "b" }] },
};

describe("detectCharacterCardVersion", () => {
  it("spec 为 chara_card_v3 时判为 v3", () => {
    expect(detectCharacterCardVersion(V3_CARD)).toBe("v3");
  });

  it("spec 为 chara_card_v2 时判为 v2", () => {
    expect(detectCharacterCardVersion(V2_CARD)).toBe("v2");
  });

  it("没有 spec/data 包装时判为 v1", () => {
    expect(detectCharacterCardVersion(V1_CARD)).toBe("v1");
  });

  it("只写 spec_version 3.x 也判为 v3（第三方工具常见）", () => {
    expect(detectCharacterCardVersion({ spec_version: "3.1", data: {} })).toBe("v3");
  });

  it("有 data 但没有 spec 时按 v2 处理", () => {
    expect(detectCharacterCardVersion({ data: { name: "x" } })).toBe("v2");
  });
});

describe("normalizeCharacterCard：v3", () => {
  const card = normalizeCharacterCard(V3_CARD);

  it("识别为 v3 并保留原始版本身份", () => {
    expect(card.version).toBe("v3");
    expect(card.spec).toBe(CARD_SPEC_V3);
    expect(card.spec_version).toBe("3.0");
  });

  it("任务列出的字段全部读到", () => {
    expect(card.data.name).toBe("赛拉菲娜");
    expect(card.data.description).toBe("森林的守护者");
    expect(card.data.personality).toBe("温柔、护短");
    expect(card.data.scenario).toBe("Eldoria 的林间空地");
    expect(card.data.first_mes).toBe("「你迷路了吗？」");
    expect(card.data.mes_example).toContain("欢迎");
    expect(card.data.creator_notes).toBe("创作者备注 v3");
    expect(card.data.system_prompt).toBe("你是赛拉菲娜");
    expect(card.data.post_history_instructions).toBe("保持森林守护者的口吻");
    expect(card.data.alternate_greetings).toEqual(["第一次问候", "第二次问候"]);
    expect(card.data.tags).toEqual(["奇幻", "森林"]);
    expect(card.data.creator).toBe("OtisAlejandro");
    expect(card.data.character_version).toBe("1.0.0");
    expect(card.data.extensions).toEqual(V3_CARD.data.extensions);
  });

  it("Softlore 用不到的 v3 字段原样保留", () => {
    expect(card.data.group_only_greetings).toEqual(["群聊问候"]);
    expect(card.data.creation_date).toBe(1700000000000);
    expect(card.data.assets).toEqual(V3_CARD.data.assets);
  });

  it("character_book 的字典形态原样带出", () => {
    expect(card.data.character_book.entries["0"].content).toBe("森林");
  });

  it("缺字段时补默认值，而不是 undefined", () => {
    const sparse = normalizeCharacterCard({ spec: "chara_card_v3", spec_version: "3.0", data: { name: "只有名字" } });
    expect(sparse.data.description).toBe("");
    expect(sparse.data.alternate_greetings).toEqual([]);
    expect(sparse.data.tags).toEqual([]);
    expect(sparse.data.extensions).toEqual({});
  });
});

describe("normalizeCharacterCard：v2", () => {
  const card = normalizeCharacterCard(V2_CARD);

  it("识别为 v2，spec 保持 v2", () => {
    expect(card.version).toBe("v2");
    expect(card.spec).toBe(CARD_SPEC_V2);
    expect(card.spec_version).toBe("2.0");
  });

  it("v2 的所有字段都能读到", () => {
    expect(card.data.name).toBe("V2 角色");
    expect(card.data.creator_notes).toBe("v2 备注");
    expect(card.data.alternate_greetings).toEqual(["v2 备用问候"]);
    expect(card.data.creator).toBe("someone");
    expect(card.data.character_version).toBe("2.2.2");
  });
});

describe("normalizeCharacterCard：v1 裸对象", () => {
  const card = normalizeCharacterCard(V1_CARD);

  it("识别为 v1，并把裸对象提升成 data", () => {
    expect(card.version).toBe("v1");
    expect(card.data.name).toBe("裸对象角色");
    expect(card.data.first_mes).toBe("v1 问候");
  });

  it("把 creatorcomment 映到 creator_notes 之外也不丢", () => {
    expect(card.topLevel.creatorcomment).toBe("v1 创作者备注");
    expect(toCharacterData(card).creatorcomment).toBe("v1 创作者备注");
  });

  it("裸对象里的 character_book / extensions 仍能取到", () => {
    expect(card.data.character_book.entries).toHaveLength(1);
    expect(card.data.extensions.regex_scripts).toHaveLength(1);
  });

  it("v1 的非标字段（talkativeness / fav / create_date）原样保留", () => {
    expect(card.data.talkativeness).toBe("0.5");
    expect(card.data.fav).toBe(false);
    expect(card.data.create_date).toBe("2024-1-1");
  });
});

describe("toStoredCharacterCard", () => {
  it("v3 卡落库后顶层与 data 两路都能读到名字", () => {
    const stored = toStoredCharacterCard(normalizeCharacterCard(V3_CARD));
    expect((stored.data as any).name).toBe("赛拉菲娜");
    expect(stored.name).toBe("赛拉菲娜");
    expect(stored.spec).toBe(CARD_SPEC_V3);
  });

  it("v1 卡的 creatorcomment 会镜像到顶层，供老代码读取", () => {
    const stored = toStoredCharacterCard(normalizeCharacterCard(V1_CARD));
    expect(stored.creatorcomment).toBe("v1 创作者备注");
    expect(stored.tags).toEqual(["v1"]);
  });

  it("落库对象里的未知字段一个不少", () => {
    const stored = toStoredCharacterCard(normalizeCharacterCard(V3_CARD));
    expect((stored.data as any).assets).toEqual(V3_CARD.data.assets);
    expect((stored.data as any).group_only_greetings).toEqual(["群聊问候"]);
  });
});

describe("buildCharacterCard（导出）", () => {
  it("默认导出 v3，spec 与形状一致", () => {
    const exported = buildCharacterCard({ name: "导出角色", description: "d" });
    expect(exported.spec).toBe(CARD_SPEC_V3);
    expect(exported.spec_version).toBe("3.0");
    expect((exported.data as any).name).toBe("导出角色");
    expect((exported.data as any).group_only_greetings).toEqual([]);
  });

  it("可以导出 v2，v3 独有字段不残留", () => {
    const exported = buildCharacterCard(
      { name: "导出角色", group_only_greetings: ["x"], nickname: "n" },
      { version: "v2" },
    );
    expect(exported.spec).toBe(CARD_SPEC_V2);
    expect(exported.spec_version).toBe("2.0");
    expect((exported.data as any).group_only_greetings).toBeUndefined();
    expect((exported.data as any).nickname).toBeUndefined();
  });

  it("顶层遗留字段一起带走（avatar / chat / create_date）", () => {
    const exported = buildCharacterCard(
      { name: "x" },
      { topLevel: { avatar: "a.png", chat: "c", create_date: "2024" } },
    );
    expect(exported.avatar).toBe("a.png");
    expect(exported.chat).toBe("c");
    expect(exported.create_date).toBe("2024");
  });

  it("导出 → 重新解析，字段不丢", () => {
    const exported = buildCharacterCard(V3_CARD.data);
    const again = normalizeCharacterCard(exported);
    expect(again.version).toBe("v3");
    expect(again.data.alternate_greetings).toEqual(["第一次问候", "第二次问候"]);
    expect(again.data.group_only_greetings).toEqual(["群聊问候"]);
    expect(again.data.assets).toEqual(V3_CARD.data.assets);
  });
});

describe("PNG chunk 读写", () => {
  it("同时有 chara 与 ccv3 时，ccv3 优先", async () => {
    const file = buildCardFile([
      { keyword: "chara", payload: V2_CARD },
      { keyword: "ccv3", payload: V3_CARD },
    ]);
    const parsed = JSON.parse(await readCharacterFromPng(file));
    expect(parsed.spec).toBe(CARD_SPEC_V3);
    expect(parsed.data.name).toBe("赛拉菲娜");
  });

  it("只有 chara 时退回读 chara", async () => {
    const file = buildCardFile([{ keyword: "chara", payload: V2_CARD }]);
    const parsed = JSON.parse(await readCharacterFromPng(file));
    expect(parsed.data.name).toBe("V2 角色");
  });

  it("写出的 PNG 带 chara 与 ccv3，且两份内容一致（不会出现「哪个才是真的」）", async () => {
    const file = buildCardFile([{ keyword: "chara", payload: V2_CARD }]);
    const written = await writeCharacterToPng(file, JSON.stringify(V2_CARD));
    const chunks = readCardChunks(new Uint8Array(await written.arrayBuffer()));

    const chara = chunks.find(chunk => chunk.keyword === "chara");
    const ccv3 = chunks.find(chunk => chunk.keyword === "ccv3");
    expect(chara).toBeDefined();
    expect(ccv3).toBeDefined();
    expect(ccv3!.payload).toEqual(chara!.payload);
    expect(chara!.payload.spec).toBe(CARD_SPEC_V3);
  });

  it("只写 chara 时不留 ccv3（ST docstring 描述的行为）", async () => {
    const file = buildCardFile([{ keyword: "ccv3", payload: V3_CARD }]);
    const written = await writeCharacterToPng(file, JSON.stringify(V3_CARD), { includeCcv3: false });
    const keywords = readCardChunks(new Uint8Array(await written.arrayBuffer())).map(chunk => chunk.keyword);
    expect(keywords).toEqual(["chara"]);
  });

  it("裸对象卡写出去是合法的 v3 卡（不会被塞进没有 data 的假 v3）", async () => {
    const file = buildCardFile([{ keyword: "chara", payload: V1_CARD }]);
    const written = await writeCharacterToPng(file, JSON.stringify(V1_CARD));
    const chunks = readCardChunks(new Uint8Array(await written.arrayBuffer()));
    const ccv3 = chunks.find(chunk => chunk.keyword === "ccv3")!;

    expect(ccv3.payload.spec).toBe(CARD_SPEC_V3);
    expect(ccv3.payload.data).toBeDefined();
    expect(ccv3.payload.data.name).toBe("裸对象角色");
    expect(ccv3.payload.data.character_book.entries).toHaveLength(1);
  });
});
