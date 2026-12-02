import { describe, expect, it } from "vitest";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import {
  ST_WI_DEFAULT_DEPTH,
  ST_WI_LOGIC,
  ST_WI_POSITION,
  WorldBookManager,
  advanceTimedEffectState,
  createEmptySessionState,
  getUnsupportedStFields,
  getWorldBookEntryDepth,
  getWorldBookEntryKey,
  matchWorldBookKey,
  parseDelimitedRegex,
  sortEntriesByInsertionOrder,
} from "@/lib/core/world-book";

/**
 * 世界书激活语义的用例表。
 *
 * 语义基线是 SillyTavern 1.19.1 的 `public/scripts/world-info.js`：
 * constant 直通、selective 看副键、disable 不参与、probability 掷骰、
 * caseSensitive / matchWholeWords 决定匹配模式、insertion_order 决定顺序。
 * 每条规则至少一个用例 —— 这些字段以前只是"存下来了"，改了也不会有任何测试变红。
 */

function entry(partial: Partial<WorldBookEntry> & { content: string }): WorldBookEntry {
  return {
    keys: [],
    secondary_keys: [],
    selective: true,
    constant: false,
    position: ST_WI_POSITION.before,
    enabled: true,
    insertion_order: 100,
    ...partial,
  };
}

function matchedContents(entries: WorldBookEntry[], message: string, options = {}): string[] {
  return WorldBookManager.getMatchingEntries(entries, message, [], options).map(item => item.content);
}

describe("constant：永远激活，不看关键词", () => {
  it("没有关键词也能激活（旧实现因为 selective 判断会整条被排除）", () => {
    const entries = [entry({ content: "常驻设定", constant: true, keys: [] })];
    expect(matchedContents(entries, "完全无关的一句话")).toEqual(["常驻设定"]);
  });

  it("有关键词但一个都不命中，也照样激活", () => {
    const entries = [entry({ content: "常驻设定", constant: true, keys: ["绝不会出现的词"] })];
    expect(matchedContents(entries, "别的文本")).toEqual(["常驻设定"]);
  });

  it("selective: false 不再等于'禁用'（这就是旧实现最隐蔽的那个 bug）", () => {
    const entries = [
      entry({ content: "非常驻但 selective=false", selective: false, keys: ["龙"] }),
    ];
    expect(matchedContents(entries, "天上飞过一条龙")).toEqual(["非常驻但 selective=false"]);
  });
});

describe("selective + keysecondary：主键命中后还要看副键", () => {
  const withSecondary = entry({
    content: "龙与火焰",
    keys: ["龙"],
    secondary_keys: ["火焰"],
    selective: true,
  });

  it("只有主键命中 → 不激活", () => {
    expect(matchedContents([withSecondary], "一条龙从头顶飞过")).toEqual([]);
  });

  it("主键 + 任一 副键命中 → 激活（AND_ANY）", () => {
    expect(matchedContents([withSecondary], "一条龙喷出火焰")).toEqual(["龙与火焰"]);
  });

  it("缺省逻辑就是 AND_ANY", () => {
    const withoutLogic = entry({
      content: "缺省逻辑",
      keys: ["龙"],
      secondary_keys: ["火焰", "冰霜"],
    });
    // 副键里只有"冰霜"命中，AND_ANY 也应当放行
    expect(matchedContents([withoutLogic], "龙与冰霜")).toEqual(["缺省逻辑"]);
  });

  it("AND_ALL：副键必须全部命中", () => {
    const strict = entry({
      content: "严格副键",
      keys: ["龙"],
      secondary_keys: ["火焰", "冰霜"],
      stExtra: { selectiveLogic: ST_WI_LOGIC.AND_ALL },
    });
    expect(matchedContents([strict], "龙与火焰")).toEqual([]);
    expect(matchedContents([strict], "龙与火焰与冰霜")).toEqual(["严格副键"]);
  });

  it("NOT_ANY：一个副键都不许命中", () => {
    const negative = entry({
      content: "反向副键",
      keys: ["龙"],
      secondary_keys: ["冰霜"],
      stExtra: { selectiveLogic: ST_WI_LOGIC.NOT_ANY },
    });
    expect(matchedContents([negative], "龙与火焰")).toEqual(["反向副键"]);
    expect(matchedContents([negative], "龙与冰霜")).toEqual([]);
  });

  it("NOT_ALL：只要有一项副键不命中就放行", () => {
    const loose = entry({
      content: "非全命中",
      keys: ["龙"],
      secondary_keys: ["火焰", "冰霜"],
      stExtra: { selectiveLogic: ST_WI_LOGIC.NOT_ALL },
    });
    expect(matchedContents([loose], "龙与火焰")).toEqual(["非全命中"]);
    expect(matchedContents([loose], "龙与火焰与冰霜")).toEqual([]);
  });

  it("selective=false 时忽略副键（旧卡片语义）", () => {
    const legacy = entry({
      content: "忽略副键",
      keys: ["龙"],
      secondary_keys: ["火焰"],
      selective: false,
    });
    expect(matchedContents([legacy], "一条龙")).toEqual(["忽略副键"]);
  });
});

describe("disable：完全不参与", () => {
  it("enabled=false 的条目即使 constant 也不激活", () => {
    const entries = [entry({ content: "被禁用", constant: true, enabled: false })];
    expect(matchedContents(entries, "随便说点什么")).toEqual([]);
  });

  it("enabled=false 的条目即使关键词命中也不激活", () => {
    const entries = [entry({ content: "被禁用", keys: ["龙"], enabled: false })];
    expect(matchedContents(entries, "一条龙")).toEqual([]);
  });
});

describe("probability：命中后按概率决定是否真的插入", () => {
  const half = entry({
    content: "半概率",
    keys: ["龙"],
    stExtra: { probability: 50, useProbability: true },
  });

  it("随机值落在概率内 → 插入", () => {
    expect(matchedContents([half], "龙", { random: () => 0.5 })).toEqual(["半概率"]);
  });

  it("随机值刚好超出 → 丢弃（边界是 <=，0.5*100 与 50 相等仍算通过）", () => {
    expect(matchedContents([half], "龙", { random: () => 0.5000001 })).toEqual([]);
  });

  it("useProbability: false → 不掷骰", () => {
    const noRoll = entry({
      content: "不掷骰",
      keys: ["龙"],
      stExtra: { probability: 1, useProbability: false },
    });
    expect(matchedContents([noRoll], "龙", { random: () => 0.99 })).toEqual(["不掷骰"]);
  });

  it("probability 100（缺省）→ 根本不调用随机源", () => {
    let calls = 0;
    const always = entry({ content: "百分百", keys: ["龙"] });
    const result = WorldBookManager.getMatchingEntries([always], "龙", [], {
      random: () => {
        calls += 1;
        return 0.99;
      },
    });
    expect(result.map(item => item.content)).toEqual(["百分百"]);
    expect(calls).toBe(0);
  });

  it("constant 条目同样要过概率（ST 的 verifyProbability 对所有激活项生效）", () => {
    const constantWithRoll = entry({
      content: "常驻但掷骰",
      constant: true,
      stExtra: { probability: 10, useProbability: true },
    });
    expect(matchedContents([constantWithRoll], "无所谓", { random: () => 0.5 })).toEqual([]);
    expect(matchedContents([constantWithRoll], "无所谓", { random: () => 0.05 })).toEqual(["常驻但掷骰"]);
  });
});

describe("caseSensitive：关键词匹配模式", () => {
  const entryCase = entry({
    content: "大小写",
    keys: ["Dragon"],
    stExtra: { caseSensitive: true },
  });

  it("区分大小写时不命中不同大小写", () => {
    expect(matchedContents([entryCase], "a dragon appeared")).toEqual([]);
  });

  it("区分大小写时命中同样大小写", () => {
    expect(matchedContents([entryCase], "a Dragon appeared")).toEqual(["大小写"]);
  });

  it("缺省不区分大小写（ST 的设置项默认关闭）", () => {
    const loose = entry({ content: "默认忽略大小写", keys: ["Dragon"] });
    expect(matchedContents([loose], "a dragon appeared")).toEqual(["默认忽略大小写"]);
  });
});

describe("matchWholeWords：关键词匹配模式", () => {
  const wholeWords = entry({
    content: "全词",
    keys: ["cat"],
    stExtra: { matchWholeWords: true },
  });

  it("全词匹配不命中被包在单词里的片段", () => {
    expect(matchedContents([wholeWords], "concatenate strings")).toEqual([]);
  });

  it("全词匹配命中独立单词", () => {
    expect(matchedContents([wholeWords], "the cat sat")).toEqual(["全词"]);
  });

  it("全词匹配把标点当边界", () => {
    expect(matchedContents([wholeWords], "猫和cat。")).toEqual(["全词"]);
  });

  it("缺省按子串匹配", () => {
    const loose = entry({ content: "子串", keys: ["cat"] });
    expect(matchedContents([loose], "concatenate")).toEqual(["子串"]);
  });
});

describe("use_regex / 分隔符正则键", () => {
  it("use_regex: true 时 key 就是正则源码", () => {
    const regexEntry = entry({ content: "正则", keys: ["龙|dragon"], use_regex: true });
    expect(matchedContents([regexEntry], "a dragon here")).toEqual(["正则"]);
    expect(matchedContents([regexEntry], "无关文本")).toEqual([]);
  });

  it("use_regex: false 但 key 写成 /…/flags 也按正则处理（ST 的既有写法）", () => {
    const delimited = entry({ content: "分隔符正则", keys: ["/龙|dragon/i"] });
    expect(matchedContents([delimited], "a DRAGON here")).toEqual(["分隔符正则"]);
  });

  it("写坏的正则不抛错：和 ST 一样退回字面量匹配", () => {
    // ST 的 parseRegexFromString 解析失败返回 null，于是走普通子串匹配；
    // 这里保持同一行为，重点是"不炸"。
    const broken = entry({ content: "坏正则", keys: ["[abc"], use_regex: true });
    expect(() => matchedContents([broken], "[abc")).not.toThrow();
    expect(matchedContents([broken], "[abc")).toEqual(["坏正则"]);
  });

  it("parseDelimitedRegex 不把未转义斜杠当正则", () => {
    expect(parseDelimitedRegex("/a/b")).toBeNull();
    expect(parseDelimitedRegex("/a\\/b/")?.test("a/b")).toBe(true);
  });
});

describe("insertion_order：插入排序", () => {
  it("按 order 升序排列（ST 先降序遍历再 unshift，落到文本里就是升序）", () => {
    const entries = [
      entry({ content: "C", constant: true, insertion_order: 30 }),
      entry({ content: "A", constant: true, insertion_order: 10 }),
      entry({ content: "B", constant: true, insertion_order: 20 }),
    ];
    expect(matchedContents(entries, "x")).toEqual(["A", "B", "C"]);
  });

  it("order 相同则保持文件顺序（稳定排序）", () => {
    const entries = [
      entry({ content: "第一", constant: true, insertion_order: 5 }),
      entry({ content: "第二", constant: true, insertion_order: 5 }),
    ];
    expect(matchedContents(entries, "x")).toEqual(["第一", "第二"]);
  });

  it("sortEntriesByInsertionOrder 对缺省 order 用 0", () => {
    const sorted = sortEntriesByInsertionOrder([
      entry({ content: "有 order", insertion_order: 7 }),
      entry({ content: "无 order", insertion_order: undefined }),
    ]);
    expect(sorted.map(item => item.content)).toEqual(["无 order", "有 order"]);
  });
});

describe("position 分组", () => {
  it("按 ST 的位置编号分组，组内按 insertion_order 升序", () => {
    const entries = [
      entry({ content: "前-2", position: ST_WI_POSITION.before, insertion_order: 20 }),
      entry({ content: "前-1", position: ST_WI_POSITION.before, insertion_order: 10 }),
      entry({ content: "后-1", position: ST_WI_POSITION.after, insertion_order: 0 }),
      entry({ content: "示例前", position: ST_WI_POSITION.EMTop, insertion_order: 0 }),
      entry({ content: "深度", position: ST_WI_POSITION.atDepth, insertion_order: 0 }),
    ];

    const groups = WorldBookManager.organizeEntriesByPosition(entries);

    expect(groups[ST_WI_POSITION.before].map(item => item.content)).toEqual(["前-1", "前-2"]);
    expect(groups[ST_WI_POSITION.after].map(item => item.content)).toEqual(["后-1"]);
    expect(groups[ST_WI_POSITION.EMTop].map(item => item.content)).toEqual(["示例前"]);
    expect(groups[ST_WI_POSITION.atDepth].map(item => item.content)).toEqual(["深度"]);
    expect(groups[ST_WI_POSITION.ANTop]).toEqual([]);
  });

  it("不认识的 position 不丢条目，落到'角色定义之前'", () => {
    const groups = WorldBookManager.organizeEntriesByPosition([
      entry({ content: "怪位置", position: 99 }),
    ]);
    expect(groups[ST_WI_POSITION.before].map(item => item.content)).toEqual(["怪位置"]);
  });
});

describe("不参与匹配的 ST 字段（编辑器里的'未生效'标识）", () => {
  it("只列出真的设过的字段，不刷默认值", () => {
    const plain = entry({ content: "普通条目", keys: ["龙"] });
    expect(getUnsupportedStFields(plain)).toEqual([]);
  });

  it("group / scanDepth 这类还是会被列出来（它们真的没实现）", () => {
    const imported = entry({
      content: "从 ST 导入",
      keys: ["龙"],
      stExtra: { group: "beasts", scanDepth: 6, probability: 80 },
    });
    expect(getUnsupportedStFields(imported)).toEqual(["group", "scanDepth"]);
  });

  it("probability 已经参与匹配，不该出现在列表里", () => {
    const imported = entry({
      content: "带概率",
      keys: ["龙"],
      stExtra: { probability: 40, useProbability: true, selectiveLogic: 0 },
    });
    expect(getUnsupportedStFields(imported)).toEqual([]);
  });

  it("sticky / cooldown / delay / depth 已经实现，从'未生效'清单里删掉了", () => {
    const implemented = entry({
      content: "定时效果 + 深度",
      keys: ["龙"],
      position: ST_WI_POSITION.atDepth,
      depth: 4,
      stExtra: { sticky: 3, cooldown: 2, delay: 1 },
    });
    expect(getUnsupportedStFields(implemented)).toEqual([]);
  });

  it("角色卡 extensions 里的 snake_case 别名也认", () => {
    const fromCard = entry({
      content: "角色卡字段",
      extensions: { scan_depth: 4, match_character_description: true, case_sensitive: true },
    });
    expect(getUnsupportedStFields(fromCard)).toEqual(["scanDepth", "matchCharacterDescription"]);
  });
});

describe("matchWorldBookKey 边界", () => {
  it("空关键词永不命中", () => {
    expect(matchWorldBookKey("任意文本", "   ", entry({ content: "x" }))).toBe(false);
  });

  it("带 g 标志的正则连续调用不会因为 lastIndex 漏命中", () => {
    const regexEntry = entry({ content: "g 标志", keys: ["/龙/g"] });
    expect(matchWorldBookKey("一条龙", "/龙/g", regexEntry)).toBe(true);
    expect(matchWorldBookKey("一条龙", "/龙/g", regexEntry)).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * 会话级定时效果：delay / sticky / cooldown
 *
 * 状态是**显式入参**：`{ messageCount, state }`。同样的历史 + 同样的状态一定
 * 得到同样的结果 —— 这里每个用例都靠这一点来断言（不依赖任何隐藏计数器）。
 * ------------------------------------------------------------------ */

describe("delay：开头 N 条消息内不注入", () => {
  const delayed = entry({
    content: "延迟条目",
    keys: ["龙"],
    stExtra: { delay: 4 },
  });

  function at(messageCount: number) {
    return WorldBookManager.getMatchingEntries([delayed], "一条龙", [], {
      session: { messageCount, state: createEmptySessionState() },
    }).map(item => item.content);
  }

  it("前 4 条消息内不注入", () => {
    for (const count of [0, 1, 2, 3]) {
      expect(at(count)).toEqual([]);
    }
  });

  it("第 4 条消息之后开始注入（边界是 < delay）", () => {
    expect(at(4)).toEqual(["延迟条目"]);
    expect(at(5)).toEqual(["延迟条目"]);
  });

  it("没设 delay 的条目不受影响", () => {
    const plain = entry({ content: "普通条目", keys: ["龙"] });
    const matched = WorldBookManager.getMatchingEntries([delayed, plain], "一条龙", [], {
      session: { messageCount: 0, state: createEmptySessionState() },
    }).map(item => item.content);
    expect(matched).toEqual(["普通条目"]);
  });
});

describe("sticky：激活后持续 N 条消息", () => {
  const stickyEntry = entry({
    content: "粘性条目",
    keys: ["龙"],
    stExtra: { sticky: 3 },
  });

  it("激活那一轮照常按关键词命中，并开出 3 条消息的窗口", () => {
    const state = createEmptySessionState();
    const first = WorldBookManager.getMatchingEntries([stickyEntry], "一条龙", [], {
      session: { messageCount: 0, state },
    });
    expect(first.map(item => item.content)).toEqual(["粘性条目"]);

    const next = advanceTimedEffectState(state, first, 0);
    expect(next.sticky[getWorldBookEntryKey(stickyEntry)]).toEqual({ start: 0, end: 3 });
  });

  it("关键词消失后仍然持续注入，正好持续 3 条消息（第 1/2/3 条；第 4 条结束）", () => {
    const state = advanceTimedEffectState(
      createEmptySessionState(),
      [stickyEntry],
      0,
    );

    const hitAt = (messageCount: number) => WorldBookManager.getMatchingEntries(
      [stickyEntry],
      "完全没有关键词",
      [],
      { session: { messageCount, state } },
    ).map(item => item.content);

    expect(hitAt(1)).toEqual(["粘性条目"]);
    expect(hitAt(2)).toEqual(["粘性条目"]);
    expect(hitAt(3)).toEqual(["粘性条目"]);
    expect(hitAt(4)).toEqual([]);
  });

  it("sticky 生效时不重掷概率（ST 的 'does not need to re-roll probability'）", () => {
    const unlucky = entry({
      content: "概率很低的粘性条目",
      keys: ["龙"],
      stExtra: { sticky: 3, probability: 1 },
    });
    const state = advanceTimedEffectState(createEmptySessionState(), [unlucky], 0);
    const matched = WorldBookManager.getMatchingEntries([unlucky], "无关文本", [], {
      session: { messageCount: 1, state },
      random: () => 0.99,
    });
    expect(matched.map(item => item.content)).toEqual(["概率很低的粘性条目"]);
  });

  it("窗口不会因为反复激活而自我续期（否则 sticky 永不结束）", () => {
    const state = advanceTimedEffectState(createEmptySessionState(), [stickyEntry], 0);
    const again = advanceTimedEffectState(state, [stickyEntry], 2);
    expect(again.sticky[getWorldBookEntryKey(stickyEntry)]).toEqual({ start: 0, end: 3 });
  });

  it("不影响其他条目（状态是按条目键分开的）", () => {
    const other = entry({ content: "别的条目", keys: ["凤"], stExtra: { sticky: 3 } });
    const state = advanceTimedEffectState(createEmptySessionState(), [stickyEntry], 0);
    // A 靠 sticky 进来；B 只有关键词命中才进来，不该被 A 的窗口顺带带上
    const matched = WorldBookManager.getMatchingEntries([stickyEntry, other], "完全无关的文本", [], {
      session: { messageCount: 1, state },
    });
    expect(matched.map(item => item.content)).toEqual(["粘性条目"]);
  });
});

describe("cooldown：注入后 N 条消息内不再注入", () => {
  const cooled = entry({
    content: "冷却条目",
    keys: ["龙"],
    stExtra: { cooldown: 3 },
  });

  it("注入后 3 条消息内即使关键词命中也不注入了", () => {
    const state = advanceTimedEffectState(createEmptySessionState(), [cooled], 0);

    const hitAt = (messageCount: number) => WorldBookManager.getMatchingEntries(
      [cooled],
      "一条龙",
      [],
      { session: { messageCount, state } },
    ).map(item => item.content);

    expect(hitAt(1)).toEqual([]);
    expect(hitAt(2)).toEqual([]);
    expect(hitAt(3)).toEqual([]);
    // 冷却结束，关键词又开始生效
    expect(hitAt(4)).toEqual(["冷却条目"]);
  });

  it("sticky 与 cooldown 同时存在时以 sticky 为准（ST 的 isCooldown && !isSticky）", () => {
    const both = entry({
      content: "又粘又冷",
      keys: ["龙"],
      stExtra: { sticky: 5, cooldown: 5 },
    });
    const state = advanceTimedEffectState(createEmptySessionState(), [both], 0);
    const matched = WorldBookManager.getMatchingEntries([both], "无关文本", [], {
      session: { messageCount: 2, state },
    });
    expect(matched.map(item => item.content)).toEqual(["又粘又冷"]);
  });

  it("不影响其他条目", () => {
    const other = entry({ content: "别的条目", keys: ["龙"] });
    const state = advanceTimedEffectState(createEmptySessionState(), [cooled], 0);
    const matched = WorldBookManager.getMatchingEntries([cooled, other], "一条龙", [], {
      session: { messageCount: 1, state },
    });
    expect(matched.map(item => item.content)).toEqual(["别的条目"]);
  });
});

describe("定时效果状态：可复现 + 会过期清理", () => {
  it("同样的历史 + 同样的状态 → 同样的结果（连跑两次逐字相同）", () => {
    const entries = [
      entry({ content: "A", keys: ["龙"], stExtra: { sticky: 2, cooldown: 2 } }),
      entry({ content: "B", keys: ["龙"], stExtra: { delay: 1 } }),
    ];
    const state = advanceTimedEffectState(createEmptySessionState(), entries, 0);
    const run = () => WorldBookManager.getMatchingEntries(entries, "一条龙", [], {
      session: { messageCount: 2, state },
      random: () => 0.5,
    }).map(item => item.content);

    expect(run()).toEqual(run());
  });

  it("过期的窗口会被剪掉，状态不会无限长大", () => {
    const stickyEntry = entry({ content: "粘性条目", keys: ["龙"], stExtra: { sticky: 1 } });
    const old = advanceTimedEffectState(createEmptySessionState(), [stickyEntry], 0);
    const pruned = advanceTimedEffectState(old, [], 10);
    expect(pruned.sticky).toEqual({});
  });

  it("没激活的条目不开窗", () => {
    const stickyEntry = entry({ content: "粘性条目", keys: ["龙"], stExtra: { sticky: 3 } });
    const next = advanceTimedEffectState(createEmptySessionState(), [], 5);
    expect(next.sticky[getWorldBookEntryKey(stickyEntry)]).toBeUndefined();
  });
});

describe("depth：按深度分桶", () => {
  it("按 depth 升序分桶，同桶内按 insertion_order 升序", () => {
    const buckets = WorldBookManager.groupAtDepthEntriesByDepth([
      entry({ content: "深5", position: ST_WI_POSITION.atDepth, depth: 5 }),
      entry({ content: "深0-b", position: ST_WI_POSITION.atDepth, depth: 0, insertion_order: 20 }),
      entry({ content: "深0-a", position: ST_WI_POSITION.atDepth, depth: 0, insertion_order: 10 }),
    ]);

    expect(buckets.map(bucket => bucket.depth)).toEqual([0, 5]);
    expect(buckets[0].entries.map(item => item.content)).toEqual(["深0-a", "深0-b"]);
    expect(buckets[1].entries.map(item => item.content)).toEqual(["深5"]);
  });

  it("没写 depth 时用 ST 的默认值 4", () => {
    expect(getWorldBookEntryDepth(entry({ content: "缺省深度", position: ST_WI_POSITION.atDepth }))).toBe(ST_WI_DEFAULT_DEPTH);
    expect(ST_WI_DEFAULT_DEPTH).toBe(4);
  });

  it("负数 / 小数归零或取整，不会把插入位置算到区间外", () => {
    expect(getWorldBookEntryDepth(entry({ content: "负数", position: ST_WI_POSITION.atDepth, depth: -3 }))).toBe(0);
    expect(getWorldBookEntryDepth(entry({ content: "小数", position: ST_WI_POSITION.atDepth, depth: 2.7 }))).toBe(2);
  });

  it("depth 也能从 extensions 的 depth 读（角色卡 character_book）", () => {
    expect(getWorldBookEntryDepth(entry({
      content: "卡里的深度",
      position: ST_WI_POSITION.atDepth,
      extensions: { depth: 6 },
    }))).toBe(6);
  });
});
