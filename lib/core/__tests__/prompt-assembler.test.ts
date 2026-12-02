import { describe, expect, it } from "vitest";
import { WorldBookEntry } from "@/lib/models/world-book-model";
import { PromptAssembler } from "@/lib/core/prompt-assembler";
import { ST_WI_DEFAULT_DEPTH, ST_WI_POSITION } from "@/lib/core/world-book";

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

describe("position 4：按 depth 插进聊天历史", () => {
  /**
   * 装配器拿到手时 `{{chatHistory}}` 已经被 ContextNode 渲染成整块文本了，
   * 所以这里直接把渲染结果写进 `<chatHistory>` —— 和线上顺序一致。
   */
  const CHAT_HISTORY_INNER = [
    "最近故事：User: 第一条",
    "Character: 第一条回复",
    "User: 第二条",
    "Character: 第二条回复",
    "User: 第三条",
    "Character: 第三条回复",
  ].join("\n");

  function userMessageWithHistory(historyInner: string): string {
    return USER_MESSAGE.replace("{{chatHistory}}", historyInner);
  }

  /** 取 depth 条目在 `<chatHistory>` 里落到了哪两条消息之间。 */
  function depthPosition(marker: string, historyInner: string): number {
    const { userMessage } = assemble(
      [entry({ content: marker, position: ST_WI_POSITION.atDepth, depth: 0 })],
      SYSTEM_MESSAGE,
    );
    return userMessage.indexOf(marker);
  }

  function assembleWithDepth(historyInner: string, depth: number) {
    const assembler = new PromptAssembler({ language: "zh" });
    return assembler.assemblePrompt(
      [entry({ content: "深度标记", position: ST_WI_POSITION.atDepth, depth })],
      SYSTEM_MESSAGE,
      userMessageWithHistory(historyInner),
      [],
      "我推开门",
    );
  }

  it("depth=0 落在最后一条消息之后、</chatHistory> 之前", () => {
    const { userMessage } = assembleWithDepth(CHAT_HISTORY_INNER, 0);
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("Character: 第三条回复"));
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("</chatHistory>"));
  });

  it("depth=1 落在倒数第 1 条之前（它后面还隔着 1 条消息）", () => {
    const { userMessage } = assembleWithDepth(CHAT_HISTORY_INNER, 1);
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("User: 第三条"));
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("Character: 第三条回复"));
  });

  it("depth=2 往上再退一条", () => {
    const { userMessage } = assembleWithDepth(CHAT_HISTORY_INNER, 2);
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("Character: 第二条回复"));
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("User: 第三条"));
  });

  it("depth 大于消息总数 → 落到最老的一条之前，不丢内容", () => {
    const { userMessage } = assembleWithDepth(CHAT_HISTORY_INNER, 99);
    expect(userMessage).toContain("深度标记");
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("Character: 第一条回复"));
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("<chatHistory>"));
  });

  it("多行消息不会被切成两条（角色回复是多行 XML）", () => {
    const multiLine = [
      "最近故事：User: 问题",
      "Character: <output>",
      "第二行",
      "</output>",
      "User: 真正的问题",
    ].join("\n");
    const { userMessage } = assembleWithDepth(multiLine, 1);
    // 3 条消息：User: 问题 / Character: …（多行）/ User: 真正的问题。
    // depth=1 → 落在最后一条之前，也就是多行回复之后
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("</output>"));
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("User: 真正的问题"));
  });

  it("`最近故事：` 这类前缀不会把第一条消息挤出计数", () => {
    const withPrefix = ["最近故事：User: 第一条", "Character: 回复"].join("\n");
    // 2 条消息；depth=2 → 落到最老的一条之前，也就是那句带前缀的 User 之前
    const { userMessage } = assembleWithDepth(withPrefix, 2);
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("User: 第一条"));
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("<chatHistory>"));
  });

  it("已知边界：正文里有一行以 `User: ` 开头时会被当成新消息（纯文本切分的极限）", () => {
    const trap = [
      "User: 问题",
      "Character: <output>",
      "User: 这是角色正文里的一行，不是用户发言",
      "</output>",
    ].join("\n");
    // depth=1 会插在 "User: 这是角色正文里的一行" 之前 —— 记录这个偏差，别假装没有
    const { userMessage } = assembleWithDepth(trap, 1);
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("Character: <output>"));
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("这是角色正文里的一行"));
  });

  it("同一 depth 的多条按 insertion_order 排，不同 depth 各归各位", () => {
    const assembler = new PromptAssembler({ language: "zh" });
    const { userMessage } = assembler.assemblePrompt(
      [
        entry({ content: "近处-后", position: ST_WI_POSITION.atDepth, depth: 0, insertion_order: 20 }),
        entry({ content: "近处-前", position: ST_WI_POSITION.atDepth, depth: 0, insertion_order: 10 }),
        entry({ content: "远处", position: ST_WI_POSITION.atDepth, depth: 3 }),
      ],
      SYSTEM_MESSAGE,
      userMessageWithHistory(CHAT_HISTORY_INNER),
      [],
      "我推开门",
    );

    expect(userMessage.indexOf("远处")).toBeLessThan(userMessage.indexOf("近处-前"));
    expect(userMessage.indexOf("近处-前")).toBeLessThan(userMessage.indexOf("近处-后"));
    expect(userMessage.indexOf("近处-后")).toBeGreaterThan(userMessage.indexOf("Character: 第二条回复"));
  });

  it("聊天历史为空（首轮）时退回 <userInput> 之前，不丢条目", () => {
    const { userMessage } = assembleWithDepth("", 4);
    expect(userMessage).toContain("深度标记");
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("<userInput>"));
  });

  it("动态跑一遍：depth 用默认值 4 时也落在合法范围内", () => {
    const { userMessage } = assembleWithDepth(CHAT_HISTORY_INNER, ST_WI_DEFAULT_DEPTH);
    expect(userMessage).toContain("深度标记");
    expect(userMessage.indexOf("深度标记")).toBeGreaterThan(userMessage.indexOf("<chatHistory>"));
    expect(userMessage.indexOf("深度标记")).toBeLessThan(userMessage.indexOf("</chatHistory>"));
  });
});

describe("position 7：命名出口（本版退回紧贴输入）", () => {
  it("位置 7 不丢条目，落在 <userInput> 之前", () => {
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
