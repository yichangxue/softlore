import { describe, expect, it } from "vitest";
import {
  ST_WORLD_INFO_DEFAULTS,
  normalizeWorldBookJson,
  toCardBook,
  toStWorldBookJson,
  toStWorldInfoEntry,
  toWorldBookEntry,
} from "@/utils/sillytavern/worldbook";
import { WorldBookEntry } from "@/lib/models/world-book-model";

/**
 * 世界书导入导出的字段映射。
 *
 * 新格式那条用例是**真实数据**：从 SillyTavern v1.19.1 自带世界书
 * `default/content/Eldoria.json` 里摘了第一条（字段一个不改，只裁短了 content），
 * 用来证明"ST 自己写出来的文件能被完整吃进来"。
 */

/** 摘自 default/content/Eldoria.json 的第 0 条（content 截短）。 */
const ST_ELDORIA_ENTRY = {
  uid: 0,
  key: ["eldoria", "wood", "forest", "magical forest"],
  keysecondary: [],
  comment: "eldoria",
  content: "{{user}}: \"What is Eldoria?\"\n{{char}}: *Seraphina turns...*",
  constant: false,
  selective: true,
  order: 100,
  position: 0,
  disable: false,
  displayIndex: 0,
  addMemo: true,
  group: "",
  groupOverride: false,
  groupWeight: 100,
  sticky: 0,
  cooldown: 0,
  delay: 0,
  probability: 100,
  depth: 4,
  useProbability: true,
  role: null,
  vectorized: false,
  excludeRecursion: false,
  preventRecursion: false,
  delayUntilRecursion: false,
  scanDepth: null,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: "",
};

describe("normalizeWorldBookJson：格式识别", () => {
  it("SillyTavern 新格式 { entries: { \"0\": {...} } }", () => {
    const result = normalizeWorldBookJson({ entries: { "0": ST_ELDORIA_ENTRY } });
    expect(result.shape).toBe("sillytavern-entries");
    expect(result.entries).toHaveLength(1);
  });

  it("entries 是数组（角色卡 character_book / 第三方导出）", () => {
    const result = normalizeWorldBookJson({ entries: [{ keys: ["a"], content: "c" }] });
    expect(result.shape).toBe("entries-array");
    expect(result.entries).toHaveLength(1);
  });

  it("老格式裸数组", () => {
    const result = normalizeWorldBookJson([{ key: ["a"], content: "c" }]);
    expect(result.shape).toBe("bare-array");
    expect(result.entries).toHaveLength(1);
  });

  it("Softlore 历史格式 { worldBook: [...] }", () => {
    const result = normalizeWorldBookJson({ worldBook: [{ keys: ["a"], content: "c" }] });
    expect(result.shape).toBe("world-book-array");
  });

  it("以 uid 为键的裸 map", () => {
    const result = normalizeWorldBookJson({
      "3": { ...ST_ELDORIA_ENTRY, uid: 3, comment: "第三条" },
      "4": { ...ST_ELDORIA_ENTRY, uid: 4, comment: "第四条" },
    });
    expect(result.shape).toBe("uid-map");
    expect(result.entries.map(entry => entry.uid)).toEqual([3, 4]);
  });

  it("uid 按数值排序，不会出现 \"10\" 排在 \"9\" 前面", () => {
    const result = normalizeWorldBookJson({
      entries: {
        "10": { ...ST_ELDORIA_ENTRY, uid: 10 },
        "9": { ...ST_ELDORIA_ENTRY, uid: 9 },
      },
    });
    expect(result.entries.map(entry => entry.uid)).toEqual([9, 10]);
  });

  it("认不出的形状给出清晰报错", () => {
    expect(() => normalizeWorldBookJson({ hello: "world" })).toThrow(/无法识别/);
  });
});

describe("toWorldBookEntry：SillyTavern 字段 → Softlore 字段", () => {
  const entry = toWorldBookEntry(ST_ELDORIA_ENTRY);

  it("key / keysecondary / order / disable 都改名映射到位", () => {
    expect(entry.keys).toEqual(ST_ELDORIA_ENTRY.key);
    expect(entry.secondary_keys).toEqual([]);
    expect(entry.insertion_order).toBe(100);
    expect(entry.enabled).toBe(true);
  });

  it("content / comment / constant / selective / position / depth 直传", () => {
    expect(entry.content).toContain("What is Eldoria");
    expect(entry.comment).toBe("eldoria");
    expect(entry.constant).toBe(false);
    expect(entry.selective).toBe(true);
    expect(entry.position).toBe(0);
    expect(entry.depth).toBe(4);
  });

  it("position 0 不会被默认值吃掉（历史实现会变成 4）", () => {
    expect(toWorldBookEntry({ ...ST_ELDORIA_ENTRY, position: 0 }).position).toBe(0);
  });

  it("禁用条目映射成 enabled=false", () => {
    expect(toWorldBookEntry({ ...ST_ELDORIA_ENTRY, disable: true }).enabled).toBe(false);
  });

  it("ST 独有字段全部进 stExtra，一个不丢", () => {
    const extra = entry.stExtra!;
    expect(extra.probability).toBe(100);
    expect(extra.group).toBe("");
    expect(extra.displayIndex).toBe(0);
    expect(extra.role).toBe(null);
    expect(extra.vectorized).toBe(false);
    expect(extra.excludeRecursion).toBe(false);
    expect(extra.delayUntilRecursion).toBe(false);
    expect(extra.automationId).toBe("");
    expect(extra.addMemo).toBe(true);
    expect(extra.groupWeight).toBe(100);
    // 已知的"空值字段"也要在，不然导出时会被当成没设置
    for (const key of ["scanDepth", "caseSensitive", "matchWholeWords", "useGroupScoring"]) {
      expect(extra).toHaveProperty(key);
    }
  });

  it("Softlore 不认识的字段也原样保留", () => {
    const entry = toWorldBookEntry({ ...ST_ELDORIA_ENTRY, somethingFromTheFuture: { a: 1 } });
    expect(entry.stExtra!.somethingFromTheFuture).toEqual({ a: 1 });
  });

  it("角色卡 character_book 条目（keys 数组 + extensions 里的 position/depth）也能读", () => {
    const entry = toWorldBookEntry({
      id: 0,
      keys: ["森林"],
      secondary_keys: [],
      comment: "卡内世界书",
      content: "内容",
      constant: false,
      selective: true,
      insertion_order: 7,
      enabled: true,
      position: 0,
      use_regex: false,
      extensions: { position: 1, depth: 6, custom: "x" },
    });
    expect(entry.keys).toEqual(["森林"]);
    expect(entry.insertion_order).toBe(7);
    expect(entry.position).toBe(0);
    expect(entry.depth).toBe(6);
    expect(entry.use_regex).toBe(false);
    expect(entry.extensions?.custom).toBe("x");
  });

  it("键写成分隔字符串时也能拆开", () => {
    expect(toWorldBookEntry({ key: "a, b ,c", content: "x" }).keys).toEqual(["a", "b", "c"]);
  });
});

describe("toStWorldInfoEntry：Softlore 字段 → SillyTavern 字段", () => {
  const entry: WorldBookEntry = {
    content: "内容",
    keys: ["龙", "dragon"],
    secondary_keys: ["火"],
    selective: true,
    constant: true,
    position: 2,
    insertion_order: 30,
    enabled: false,
    depth: 6,
    comment: "备注",
  };

  const exported = toStWorldInfoEntry(entry, 3);

  it("改回 ST 的字段名", () => {
    expect(exported.key).toEqual(["龙", "dragon"]);
    expect(exported.keysecondary).toEqual(["火"]);
    expect(exported.order).toBe(30);
    expect(exported.position).toBe(2);
    expect(exported.depth).toBe(6);
    expect(exported.content).toBe("内容");
    expect(exported.comment).toBe("备注");
    expect(exported.constant).toBe(true);
    expect(exported.selective).toBe(true);
  });

  it("enabled=false 导出成 disable=true", () => {
    expect(exported.disable).toBe(true);
  });

  it("缺 uid 时用下标，保证 ST 侧 uid 唯一", () => {
    expect(exported.uid).toBe(3);
  });

  it("补齐 ST 的默认字段，ST 打开编辑器不会一片空", () => {
    expect(exported.probability).toBe(ST_WORLD_INFO_DEFAULTS.probability);
    expect(exported.useProbability).toBe(true);
    expect(exported.selectiveLogic).toBe(0);
    expect(exported.groupWeight).toBe(100);
  });

  it("不写 ST 模板排除的过滤器字段（避免凭空长出一堆字段）", () => {
    expect(exported).not.toHaveProperty("triggers");
    expect(exported).not.toHaveProperty("characterFilterNames");
  });

  it("带 use_regex 的条目会写回 use_regex，没有就不写", () => {
    expect(toStWorldInfoEntry({ ...entry, use_regex: true }, 0)).toHaveProperty("use_regex", true);
    expect(toStWorldInfoEntry(entry, 0)).not.toHaveProperty("use_regex");
  });
});

describe("导入 → 导出往返：SillyTavern 字段不丢", () => {
  it("Eldoria 条目往返后 ST 字段逐项一致", () => {
    const mapped = toWorldBookEntry(ST_ELDORIA_ENTRY);
    const back = toStWorldInfoEntry(mapped, 0);

    expect(back.key).toEqual(ST_ELDORIA_ENTRY.key);
    expect(back.comment).toBe(ST_ELDORIA_ENTRY.comment);
    expect(back.content).toBe(ST_ELDORIA_ENTRY.content);
    expect(back.order).toBe(ST_ELDORIA_ENTRY.order);
    expect(back.position).toBe(ST_ELDORIA_ENTRY.position);
    expect(back.disable).toBe(ST_ELDORIA_ENTRY.disable);
    expect(back.probability).toBe(ST_ELDORIA_ENTRY.probability);
    expect(back.group).toBe(ST_ELDORIA_ENTRY.group);
    expect(back.displayIndex).toBe(ST_ELDORIA_ENTRY.displayIndex);
    expect(back.addMemo).toBe(ST_ELDORIA_ENTRY.addMemo);
    expect(back.role).toBe(ST_ELDORIA_ENTRY.role);
    expect(back.depth).toBe(ST_ELDORIA_ENTRY.depth);
    expect(back.scanDepth).toBe(null);
    expect(back.automationId).toBe("");
  });

  it("整个文件往返：entries 的键仍然是 uid 字符串", () => {
    const normalized = normalizeWorldBookJson({
      entries: { "0": ST_ELDORIA_ENTRY, "1": { ...ST_ELDORIA_ENTRY, uid: 1, comment: "第二条" } },
    });
    const entries = normalized.entries.map(toWorldBookEntry);
    const exported = toStWorldBookJson(entries) as { entries: Record<string, any> };

    expect(Object.keys(exported.entries)).toEqual(["0", "1"]);
    expect(exported.entries["1"].comment).toBe("第二条");
    expect(exported.entries["1"].uid).toBe(1);
  });

  it("uid 撞车时自动让位，不互相覆盖", () => {
    const entries: WorldBookEntry[] = [
      { content: "a", keys: ["a"], uid: 5, selective: true, constant: false, position: 0 },
      { content: "b", keys: ["b"], uid: 5, selective: true, constant: false, position: 0 },
    ];
    const exported = toStWorldBookJson(entries) as { entries: Record<string, any> };
    expect(Object.keys(exported.entries)).toHaveLength(2);
    expect(exported.entries["5"].content).toBe("a");
    expect(exported.entries["6"].content).toBe("b");
  });
});

describe("toCardBook：写回角色卡", () => {
  it("用卡规范的字段名（keys / secondary_keys / insertion_order / enabled）", () => {
    const book = toCardBook([
      {
        content: "森林",
        keys: ["eldoria"],
        secondary_keys: ["wood"],
        selective: true,
        constant: false,
        position: 1,
        insertion_order: 12,
        enabled: false,
        depth: 3,
        comment: "备注",
      },
    ], "Eldoria") as { name: string; entries: any[] };

    expect(book.name).toBe("Eldoria");
    expect(book.entries[0].keys).toEqual(["eldoria"]);
    expect(book.entries[0].secondary_keys).toEqual(["wood"]);
    expect(book.entries[0].insertion_order).toBe(12);
    expect(book.entries[0].enabled).toBe(false);
    expect(book.entries[0].position).toBe(1);
    // position/depth 在卡规范里放 extensions
    expect(book.entries[0].extensions.position).toBe(1);
    expect(book.entries[0].extensions.depth).toBe(3);
  });
});
