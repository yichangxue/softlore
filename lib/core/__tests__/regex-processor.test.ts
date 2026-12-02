import { describe, expect, it } from "vitest";
import { RegexProcessor } from "@/lib/core/regex-processor";

/**
 * 这些用例守的是一个真出过的问题：正则字段被"转义"了两次，含 `\n` 的正则永远不命中，
 * 而且不报错——用户只会觉得"我写的正则没生效"。
 *
 * 语义基线是 SillyTavern：字段内容就是 JS 正则源码，`\n` 是换行、`\s` 是空白，
 * 支持 `/…/flags` 写法，直接编译，不做任何转义。
 */
describe("RegexProcessor.compileFindRegex", () => {
  it("把 \\n 当换行，而不是字面量反斜杠 n", () => {
    const regex = RegexProcessor.compileFindRegex("/hello\\nworld/g");
    expect(regex).not.toBeNull();
    expect(regex!.test("hello\nworld")).toBe(true);
    // 真换行的文本才该命中；字面量「\n」两个字符不该被它当成换行
    expect(regex!.test("hello\\nworld")).toBe(false);
  });

  it("支持 \\s 之类的空白类", () => {
    const regex = RegexProcessor.compileFindRegex("/a\\s+b/g");
    expect(regex!.test("a   b")).toBe(true);
  });

  it("支持中文与跨行匹配（SillyTavern 常见写法）", () => {
    const regex = RegexProcessor.compileFindRegex("/【旁白】([\\s\\S]*?)【\\/旁白】/g");
    expect(regex!.test("【旁白】她抬眼看过来【/旁白】")).toBe(true);
  });

  it("支持不带斜杠的裸模式", () => {
    const regex = RegexProcessor.compileFindRegex("\\d{3}");
    expect(regex!.test("abc123")).toBe(true);
  });

  it("支持 flags：i 忽略大小写", () => {
    const regex = RegexProcessor.compileFindRegex("/hello/i");
    expect(regex!.flags).toContain("i");
    expect(regex!.test("HELLO")).toBe(true);
  });

  it("空字符串返回 null（调用方跳过）", () => {
    expect(RegexProcessor.compileFindRegex("")).toBeNull();
  });

  it("结尾多打反斜杠（未闭合）不抛错，走降级", () => {
    expect(() => RegexProcessor.compileFindRegex("/abc\\\\")).not.toThrow();
    // 具体降级成什么不重要，重要的是"不炸、不静默丢弃整条脚本"
    expect(RegexProcessor.compileFindRegex("/abc\\\\")).not.toBeNull();
  });

  it("彻底非法时降级成字面量，而不是抛错", () => {
    // `[` 未闭合，编译器会拒绝；降级后应能当普通文本匹配
    const regex = RegexProcessor.compileFindRegex("/[abc/");
    expect(regex).not.toBeNull();
  });
});
