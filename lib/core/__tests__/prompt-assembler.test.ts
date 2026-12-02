import { describe, expect, it } from "vitest";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import { PromptAssembler } from "@/lib/core/prompt-assembler";
import { ST_WI_POSITION } from "@/lib/core/world-book";

/**
 * 世界书条目的落点。
 *
 * 改动前：`position <= 1` 全塞进 `{{worldInfoBefore}}`，2 塞 `<worldInfoAfter>`，
 * 3/4 一前一后夹住 `<userInput>` —— 也就是说 SillyTavern 的 8 个位置被压成了 4 个，
 * 而且 0 和 1（角色定义前/后）根本分不开。这里按 ST 的 `world_info_position` 逐项钉住。
 */

const SYSTEM_MESSAGE = "<main>\n主提示词\n</main>\n\n<charDescription>\n{char}\n\n{{worldInfoBefore}}\n</charDescription>";
const USER_MESSAGE = [
  "<dialogueExamples>",
  "{{dialogueExamples}}",
  "</dialogueExamples>",
  "<chatHistory>",
  "{{chatHistory}}",
  "</chatHistory>",
  "<userInput>",
  "{{userInput}}",
  "</userInput>",
].join("\n");

function entry(partial: Partial<WorldBookEntry> & { content: string }): WorldBookEntry {
  return {
    keys: [],
    secondary_keys: [],
    selective: true,
    constant: true,
    position: ST_WI_POSITION.before,
    enabled: true,
    insertion_order: 0,
    ...partial,
  };
}

function assemble(entries: WorldBookEntry[], systemMessage = SYSTEM_MESSAGE) {
  const assembler = new PromptAssembler({ language: "zh" });
  return assembler.assemblePrompt(entries, systemMessage, USER_MESSAGE, [], "我推开门");
}

describe("position 0 / 1：角色定义前后", () => {
  it("position 0 落 {{worldInfoBefore}}", () => {
    const { systemMessage } = assemble([
      entry({ content: "定义之前", position: ST_WI_POSITION.before }),
    ]);
    expect(systemMessage).toContain("定义之前");
    expect(systemMessage).not.toContain("{{worldInfoBefore}}");
    // 插在 charDescription 段内、占位符原来的位置
    expect(systemMessage.indexOf("定义之前")).toBeGreaterThan(systemMessage.indexOf("<charDescription>"));
  });

  it("position 1 落 {{worldInfoAfter}}，与 0 分开（旧实现把两者混在一起）", () => {
    const systemWithBoth = "<main>主</main>\n<worldInfoBefore>{{worldInfoBefore}}</worldInfoBefore>\n<charDescription>角色</charDescription>\n<worldInfoAfter>{{worldInfoAfter}}</worldInfoAfter>";
    const { systemMessage } = assemble(
      [
        entry({ content: "定义之前", position: ST_WI_POSITION.before }),
        entry({ content: "定义之后", position: ST_WI_POSITION.after }),
      ],
      systemWithBoth,
    );

    expect(systemMessage).not.toContain("{{worldInfoBefore}}");
    expect(systemMessage).not.toContain("{{worldInfoAfter}}");
    expect(systemMessage.indexOf("定义之前")).toBeLessThan(systemMessage.indexOf("<charDescription>"));
    expect(systemMessage.indexOf("定义之后")).toBeGreaterThan(systemMessage.indexOf("</charDescription>"));
  });
});

describe("position 5 / 6：示例对话前后", () => {
  it("position 5 落在 <dialogueExamples> 之内、内容之前", () => {
    const { userMessage } = assemble([
      entry({ content: "示例之前", position: ST_WI_POSITION.EMTop }),
    ]);
    const open = userMessage.indexOf("<dialogueExamples>");
    const hit = userMessage.indexOf("示例之前");
    const close = userMessage.indexOf("</dialogueExamples>");
    expect(hit).toBeGreaterThan(open);
    expect(hit).toBeLessThan(close);
  });

  it("position 6 落在 <dialogueExamples> 之内、内容之后", () => {
    const { userMessage } = assemble([
      entry({ content: "示例之后", position: ST_WI_POSITION.EMBottom }),
    ]);
    const hit = userMessage.indexOf("示例之后");
    const close = userMessage.indexOf("</dialogueExamples>");
    expect(hit).toBeGreaterThan(0);
    expect(hit).toBeLessThan(close);
  });

  it("5 与 6 同时存在时顺序是 前 → 后", () => {
    const { userMessage } = assemble([
      entry({ content: "示例之前", position: ST_WI_POSITION.EMTop }),
      entry({ content: "示例之后", position: ST_WI_POSITION.EMBottom }),
    ]);
    expect(userMessage.indexOf("示例之前")).toBeLessThan(userMessage.indexOf("示例之后"));
  });
});

describe("position 2 / 3：作者注释处（Softlore 用聊天历史前后当锚点）", () => {
  it("position 2 落在 <chatHistory> 之前", () => {
    const { userMessage } = assemble([
      entry({ content: "作者注释之前", position: ST_WI_POSITION.ANTop }),
    ]);
    expect(userMessage.indexOf("作者注释之前")).toBeLessThan(userMessage.indexOf("<chatHistory>"));
    expect(userMessage.indexOf("作者注释之前")).toBeGreaterThan(userMessage.indexOf("</dialogueExamples>"));
  });

  it("position 3 落在 </chatHistory> 之后、<userInput> 之前", () => {
    const { userMessage } = assemble([
      entry({ content: "作者注释之后", position: ST_WI_POSITION.ANBottom }),
    ]);
    const hit = userMessage.indexOf("作者注释之后");
    expect(hit).toBeGreaterThan(userMessage.indexOf("</chatHistory>"));
    expect(hit).toBeLessThan(userMessage.indexOf("<userInput>"));
  });
});

describe("position 4 / 7：紧贴用户输入之前", () => {
  it("position 4（@D）落在 <userInput> 之前", () => {
    const { userMessage } = assemble([
      entry({ content: "深度条目", position: ST_WI_POSITION.atDepth, depth: 4 }),
    ]);
    const hit = userMessage.indexOf("深度条目");
    expect(hit).toBeGreaterThan(userMessage.indexOf("</chatHistory>"));
    expect(hit).toBeLessThan(userMessage.indexOf("<userInput>"));
  });

  it("position 7（outlet）与 4 同落点，不丢条目", () => {
    const { userMessage } = assemble([
      entry({ content: "出口条目", position: ST_WI_POSITION.outlet }),
    ]);
    expect(userMessage.indexOf("出口条目")).toBeLessThan(userMessage.indexOf("<userInput>"));
  });
});

describe("组内按 insertion_order 排序", () => {
  it("同一位置的多条按 order 升序拼接", () => {
    const { userMessage } = assemble([
      entry({ content: "第二条", position: ST_WI_POSITION.ANTop, insertion_order: 20 }),
      entry({ content: "第一条", position: ST_WI_POSITION.ANTop, insertion_order: 10 }),
    ]);
    expect(userMessage.indexOf("第一条")).toBeLessThan(userMessage.indexOf("第二条"));
  });
});

describe("兜底与清理", () => {
  it("没有命中的世界书就把占位符清掉（不留 {{worldInfoBefore}} 在提示里）", () => {
    const { systemMessage } = assemble([entry({ content: "永远不命中", constant: false, keys: ["不存在"] })]);
    expect(systemMessage).not.toContain("{{worldInfoBefore}}");
    expect(systemMessage).not.toContain("永远不命中");
  });

  it("空世界书同样清掉占位符", () => {
    const { systemMessage } = assemble([]);
    expect(systemMessage).not.toContain("{{worldInfoBefore}}");
  });

  it("用户输入被替换进 {{userInput}}", () => {
    const { userMessage } = assemble([entry({ content: "命中", position: ST_WI_POSITION.before })]);
    expect(userMessage).toContain("我推开门");
  });

  it("锚点整段缺失时内容挂到末尾，不静默吞掉", () => {
    const assembler = new PromptAssembler({ language: "zh" });
    const weirdUserMessage = "<main>没有 userInput 也没有 chatHistory</main>";
    const { userMessage } = assembler.assemblePrompt(
      [entry({ content: "孤零零的条目", position: ST_WI_POSITION.ANTop })],
      "<main>主</main>",
      weirdUserMessage,
      [],
      "输入",
    );
    expect(userMessage).toContain("孤零零的条目");
  });
});

describe("与预设装配的接口", () => {
  it("PresetAssembler 产出的骨架能被 PromptAssembler 认出来并注入", async () => {
    const { PresetAssembler } = await import("@/lib/core/preset-assembler");
    const { systemMessage, userMessage } = PresetAssembler.assemblePrompts(
      [{ identifier: "main", name: "main", content: "主提示词", position: 0 }],
      "zh",
      false,
      {},
    );

    const assembler = new PromptAssembler({ language: "zh" });
    const result = assembler.assemblePrompt(
      [
        entry({ content: "定义之前", position: ST_WI_POSITION.before }),
        entry({ content: "示例之前", position: ST_WI_POSITION.EMTop }),
        entry({ content: "作者注释之前", position: ST_WI_POSITION.ANTop }),
        entry({ content: "深度条目", position: ST_WI_POSITION.atDepth }),
      ],
      systemMessage,
      userMessage,
      [],
      "我推开门",
    );

    expect(result.systemMessage).not.toContain("{{worldInfoBefore}}");
    expect(result.systemMessage).toContain("定义之前");
    expect(result.userMessage.indexOf("示例之前")).toBeLessThan(result.userMessage.indexOf("作者注释之前"));
    expect(result.userMessage.indexOf("作者注释之前")).toBeLessThan(result.userMessage.indexOf("深度条目"));
    expect(result.userMessage.indexOf("深度条目")).toBeLessThan(result.userMessage.indexOf("我推开门"));
  });
});
