import { describe, expect, it } from "vitest";
import {
  assembleStreamChunks,
  createStreamAssembler,
  deltaToText,
  resolveFinalContent,
} from "@/lib/streaming/stream-assembler";

describe("deltaToText", () => {
  it("字符串原样返回", () => {
    expect(deltaToText("你好")).toBe("你好");
  });

  it("undefined / null / 数字 都归一成空串", () => {
    expect(deltaToText(undefined)).toBe("");
    expect(deltaToText(null)).toBe("");
    expect(deltaToText(42)).toBe("");
  });

  it("多模态 part 数组只取 text 段", () => {
    expect(
      deltaToText([
        { type: "text", text: "前半" },
        { type: "image_url", image_url: { url: "data:..." } },
        { type: "text", text: "后半" },
      ]),
    ).toBe("前半后半");
  });
});

describe("assembleStreamChunks", () => {
  it("按顺序拼接增量，首块空 content 不计入块数", () => {
    const result = assembleStreamChunks([
      { content: "" }, // 只有 role 的首块，常见形态
      { content: "深" },
      { content: "夜" },
      { content: "里，" },
      { content: "风停了。" },
    ]);

    expect(result.content).toBe("深夜里，风停了。");
    expect(result.chunkCount).toBe(4);
    expect(result.aborted).toBe(false);
    expect(result.incomplete).toBe(false);
  });

  it("首尾的空串、undefined、null 都不影响结果", () => {
    const result = assembleStreamChunks([undefined, "", null, "a", "", "b", null]);
    expect(result.content).toBe("ab");
    expect(result.chunkCount).toBe(2);
  });

  it("思考内容与正文分开累计", () => {
    const result = assembleStreamChunks([
      { thinking: "先想" },
      { thinking: "一下" },
      { content: "嗯。" },
    ]);
    expect(result.content).toBe("嗯。");
    expect(result.thinking).toBe("先想一下");
    expect(result.chunkCount).toBe(3);
  });
});

describe("中止时保留已收内容", () => {
  it("中止后已收到的内容一个字都不能丢，并标记为未完成", () => {
    const assembler = createStreamAssembler();

    // 模拟：收到第 3 块之后，用户点了停止
    assembler.push({ content: "她回过头，" });
    assembler.push({ content: "看了我一眼，" });
    assembler.push({ content: "然后" });

    const beforeAbort = assembler.snapshot();
    expect(beforeAbort.content).toBe("她回过头，看了我一眼，然后");

    assembler.abort();

    const result = assembler.finalize();
    expect(result.content).toBe("她回过头，看了我一眼，然后");
    expect(result.aborted).toBe(true);
    expect(result.incomplete).toBe(true);
  });

  it("中止之后再来的块照常并入（底层可能还会吐一两个缓冲块）", () => {
    const assembler = createStreamAssembler();
    assembler.push({ content: "abc" });
    assembler.abort();
    assembler.push({ content: "def" });

    const result = assembler.finalize();
    expect(result.content).toBe("abcdef");
    expect(result.incomplete).toBe(true);
  });

  it("一个字符都没收到就中止：不算未完成回复", () => {
    const result = assembleStreamChunks([{ content: "" }], { aborted: true });
    expect(result.content).toBe("");
    expect(result.aborted).toBe(true);
    // 没有内容可"保留"，上层据此撤掉占位气泡而不是落一条空消息
    expect(result.incomplete).toBe(false);
  });

  it("重复 abort 不产生副作用", () => {
    const assembler = createStreamAssembler();
    assembler.push({ content: "x" });
    assembler.abort();
    assembler.abort();
    expect(assembler.finalize().content).toBe("x");
    expect(assembler.finalize().incomplete).toBe(true);
  });
});

describe("降级标记", () => {
  it("降级不影响已聚合内容，只是打个标记让上层知道", () => {
    const assembler = createStreamAssembler();
    assembler.push({ content: "半截" });
    assembler.degrade();

    const result = assembler.finalize();
    expect(result.content).toBe("半截");
    expect(result.degraded).toBe(true);
    expect(result.aborted).toBe(false);
    expect(result.incomplete).toBe(false);
  });
});

describe("resolveFinalContent", () => {
  it("拿到完整结果时用结果（覆盖半截预览）", () => {
    expect(
      resolveFinalContent({ resultContent: "完整回复", previewContent: "半截", aborted: true }),
    ).toBe("完整回复");
  });

  it("中止且只有预览时保留预览", () => {
    expect(
      resolveFinalContent({ resultContent: "", previewContent: "半截内容", aborted: true }),
    ).toBe("半截内容");
  });

  it("中止且什么都没收到时返回空串（上层撤占位气泡）", () => {
    expect(resolveFinalContent({ resultContent: "", previewContent: "", aborted: true })).toBe("");
  });

  it("非中止且结果为空时不回退到预览（避免把废数据落库）", () => {
    expect(resolveFinalContent({ resultContent: "", previewContent: "x", aborted: false })).toBe("");
  });
});
