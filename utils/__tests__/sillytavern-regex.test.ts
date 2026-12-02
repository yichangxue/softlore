import { describe, expect, it } from "vitest";
import {
  normalizeRegexScriptJson,
  toRegexScript,
  toStRegexJson,
  toStRegexScript,
} from "@/utils/sillytavern/regex";
import { SOFTLORE_DEFAULT_PRIORITY, ST_REGEX_PLACEMENT } from "@/lib/models/regex-script-model";

/**
 * 正则脚本字段映射。
 *
 * 夹具按 SillyTavern `char-data.js` 的 `RegexScriptData` 手写，额外塞了一个未知字段
 * （`someToolField`）用来验证"不认识的字段原样保留"。
 */

const ST_SCRIPT = {
  id: "0b0d6f0e-6a2f-4c35-9d0e-9f5a1c9e7d10",
  scriptName: "把 {{char}} 换成名字",
  findRegex: "/{{char}}/g",
  replaceString: "赛拉菲娜",
  trimStrings: ["\n", " "],
  placement: [ST_REGEX_PLACEMENT.USER_INPUT, ST_REGEX_PLACEMENT.AI_OUTPUT],
  disabled: false,
  markdownOnly: true,
  promptOnly: false,
  runOnEdit: true,
  substituteRegex: 2,
  minDepth: 2,
  maxDepth: 6,
  someToolField: { keep: "me" },
};

describe("normalizeRegexScriptJson：输入形状", () => {
  it("数组（ST 的 bulk export 格式）", () => {
    expect(normalizeRegexScriptJson([ST_SCRIPT])).toHaveLength(1);
  });

  it("单个脚本对象（ST 的单条导出）", () => {
    expect(normalizeRegexScriptJson(ST_SCRIPT)).toHaveLength(1);
  });

  it("{ scripts: [...] }", () => {
    expect(normalizeRegexScriptJson({ scripts: [ST_SCRIPT] })).toHaveLength(1);
  });

  it("{ regex_scripts: [...] }（角色卡 extensions 的键名）", () => {
    expect(normalizeRegexScriptJson({ regex_scripts: [ST_SCRIPT] })).toHaveLength(1);
  });

  it("角色卡里 regex_scripts 是字典时也能读", () => {
    expect(normalizeRegexScriptJson({ regex_scripts: { uuid: ST_SCRIPT } })).toHaveLength(1);
  });

  it("没有 findRegex 的对象会被过滤掉", () => {
    expect(normalizeRegexScriptJson([{ scriptName: "没有正则" }])).toHaveLength(0);
  });

  it("认不出的形状给出清晰报错", () => {
    expect(() => normalizeRegexScriptJson({ hello: 1 })).toThrow(/无法识别/);
  });
});

describe("toRegexScript：SillyTavern → Softlore", () => {
  const script = toRegexScript(ST_SCRIPT, { scriptKey: "script_1", importedAt: 123 });

  it("同名字段直接对齐", () => {
    expect(script.scriptName).toBe(ST_SCRIPT.scriptName);
    expect(script.findRegex).toBe(ST_SCRIPT.findRegex);
    expect(script.replaceString).toBe(ST_SCRIPT.replaceString);
    expect(script.trimStrings).toEqual(ST_SCRIPT.trimStrings);
    expect(script.disabled).toBe(false);
    expect(script.id).toBe(ST_SCRIPT.id);
  });

  it("ST 的 placement（作用阶段）进 stPlacement，不污染 Softlore 的执行顺序", () => {
    expect(script.stPlacement).toEqual([1, 2]);
    expect(script.placement).toEqual([SOFTLORE_DEFAULT_PRIORITY]);
  });

  it("ST 的布尔/数值标记字段全部映射过来", () => {
    expect(script.markdownOnly).toBe(true);
    expect(script.promptOnly).toBe(false);
    expect(script.runOnEdit).toBe(true);
    expect(script.substituteRegex).toBe(2);
    expect(script.minDepth).toBe(2);
    expect(script.maxDepth).toBe(6);
  });

  it("不认识的字段进 stExtra 原样保留", () => {
    expect(script.stExtra!.someToolField).toEqual({ keep: "me" });
  });

  it("回读自己导出的文件时，执行顺序能从 softlorePriority 恢复", () => {
    const roundTripped = toRegexScript(
      { ...ST_SCRIPT, softlorePriority: 12 },
      { scriptKey: "script_2" },
    );
    expect(roundTripped.placement).toEqual([12]);
    expect(roundTripped.stPlacement).toEqual([1, 2]);
  });

  it("缺 scriptName 时用 id 兜底，再退化成 Imported Script", () => {
    expect(toRegexScript({ ...ST_SCRIPT, scriptName: "" }, { scriptKey: "k" }).scriptName).toBe(ST_SCRIPT.id);
    expect(toRegexScript({ findRegex: "/x/g" }, { scriptKey: "k" }).scriptName).toBe("Imported Script");
  });
});

describe("toStRegexScript：Softlore → SillyTavern", () => {
  const base = {
    scriptKey: "script_1",
    scriptName: "改名",
    findRegex: "/a/g",
    replaceString: "b",
    trimStrings: [],
    placement: [SOFTLORE_DEFAULT_PRIORITY],
  };

  it("ST 必需的字段都在，且 placement 是 ST 语义", () => {
    const exported = toStRegexScript(base);
    expect(exported.scriptName).toBe("改名");
    expect(exported.findRegex).toBe("/a/g");
    expect(exported.trimStrings).toEqual([]);
    // Softlore 没记录过 ST 阶段时，按"作用于回复"的默认给 AI_OUTPUT
    expect(exported.placement).toEqual([ST_REGEX_PLACEMENT.AI_OUTPUT]);
  });

  it("有 stPlacement 时按 ST 语义原样导出", () => {
    const exported = toStRegexScript({ ...base, stPlacement: [1, 5] });
    expect(exported.placement).toEqual([1, 5]);
  });

  it("执行顺序写成 softlorePriority（ST 会忽略，我们回读用）", () => {
    const exported = toStRegexScript({ ...base, placement: [42] });
    expect(exported.softlorePriority).toBe(42);
  });

  it("不认识的字段原样铺回去", () => {
    const exported = toStRegexScript({ ...base, stExtra: { someToolField: { keep: "me" } } });
    expect(exported.someToolField).toEqual({ keep: "me" });
  });

  it("布尔标记缺省写 false、substituteRegex 缺省写 0（对齐 ST 的默认值）", () => {
    const exported = toStRegexScript(base);
    expect(exported.disabled).toBe(false);
    expect(exported.markdownOnly).toBe(false);
    expect(exported.promptOnly).toBe(false);
    expect(exported.runOnEdit).toBe(false);
    expect(exported.substituteRegex).toBe(0);
  });
});

describe("导入 → 导出往返", () => {
  it("ST 脚本往返后字段逐项一致", () => {
    const mapped = toRegexScript(ST_SCRIPT, { scriptKey: "script_1" });
    const back = toStRegexScript(mapped);

    expect(back.scriptName).toBe(ST_SCRIPT.scriptName);
    expect(back.findRegex).toBe(ST_SCRIPT.findRegex);
    expect(back.replaceString).toBe(ST_SCRIPT.replaceString);
    expect(back.trimStrings).toEqual(ST_SCRIPT.trimStrings);
    expect(back.placement).toEqual(ST_SCRIPT.placement);
    expect(back.markdownOnly).toBe(true);
    expect(back.runOnEdit).toBe(true);
    expect(back.substituteRegex).toBe(2);
    expect(back.someToolField).toEqual({ keep: "me" });
  });

  it("导出的是数组（ST 的正则扩展能直接导入）", () => {
    const mapped = toRegexScript(ST_SCRIPT, { scriptKey: "script_1" });
    const exported = toStRegexJson([mapped]);
    expect(Array.isArray(exported)).toBe(true);
    expect(exported[0]).toHaveProperty("scriptName");
    // ST 的导入只校验 scriptName，还必须能原样被自己再吃回来
    expect(normalizeRegexScriptJson(exported)).toHaveLength(1);
  });
});
