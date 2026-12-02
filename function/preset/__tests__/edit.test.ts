import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 预设新增条目的数据层。
 *
 * 这里测的是"点新增 → 落库"这一段真正会改变数据的东西：identifier 怎么生成、
 * position 落到哪、role 缺省是什么、group 有没有选对（选错了界面上根本看不见）。
 *
 * 存储层用 mock：`PresetOperations` 背后是 localStorage，单元测试里只关心
 * "它被怎么调用、最终 prompts 长什么样"。
 */

const store = new Map<string, any>();

vi.mock("@/lib/data/roleplay/preset-operation", () => {
  return {
    PresetOperations: {
      getPreset: vi.fn(async (presetId: string) => store.get(presetId) ?? null),
      updatePreset: vi.fn(async (presetId: string, updates: any) => {
        const preset = store.get(presetId);
        if (!preset) return false;
        store.set(presetId, { ...preset, ...updates });
        return true;
      }),
      updateCharacterPrompt: vi.fn(async (presetId: string, groupId: string | number, promptData: any) => {
        const preset = store.get(presetId);
        if (!preset) return false;
        const prompts = [...preset.prompts];
        const globalIndex = prompts.findIndex(
          p => p.identifier === promptData.identifier && String(p.group_id) === String(groupId),
        );
        const updated = { ...promptData, group_id: groupId };
        if (globalIndex >= 0) {
          prompts[globalIndex] = updated;
        } else {
          prompts.push(updated);
        }
        store.set(presetId, { ...preset, prompts });
        return true;
      }),
    },
  };
});

import { addPromptToPreset, deletePromptFromPreset } from "@/function/preset/edit";
import { PresetAssembler } from "@/lib/core/preset-assembler";
import { Preset } from "@/lib/models/preset-model";

function preset(partial: Partial<Preset> = {}): Preset {
  return {
    id: "preset-1",
    name: "测试预设",
    enabled: true,
    prompts: [
      { identifier: "main", name: "main", content: "主提示词", position: 0, group_id: 2 },
      { identifier: "chatHistory", name: "chatHistory", position: 1, group_id: 2 },
      { identifier: "userInput", name: "userInput", position: 2, group_id: 2 },
    ],
    ...partial,
  };
}

beforeEach(() => {
  store.clear();
  store.set("preset-1", preset());
});

describe("addPromptToPreset", () => {
  it("identifier 自动生成为 custom_1，并追加到末尾（position = 最大值 + 1）", async () => {
    const result = await addPromptToPreset("preset-1", { name: "语气补充", content: "说话要冷淡" });

    expect(result).toEqual({ success: true, identifier: "custom_1" });

    const saved = store.get("preset-1");
    const added = saved.prompts.find((item: any) => item.identifier === "custom_1");
    expect(added).toMatchObject({
      name: "语气补充",
      content: "说话要冷淡",
      position: 3,
      role: "user",
      enabled: true,
      group_id: 2,
    });
  });

  it("再新增一条就是 custom_2，不和已有条目重名", async () => {
    await addPromptToPreset("preset-1", { name: "A", content: "a" });
    const second = await addPromptToPreset("preset-1", { name: "B", content: "b" });
    expect(second).toEqual({ success: true, identifier: "custom_2" });
    const identifiers = store.get("preset-1").prompts.map((item: any) => item.identifier);
    expect(new Set(identifiers).size).toBe(identifiers.length);
  });

  it("预设一条 position 都没有时不写 position（写了会把整份顺序挤翻）", async () => {
    store.set("preset-1", {
      id: "preset-1",
      name: "手搓预设",
      enabled: true,
      prompts: [
        { identifier: "main", name: "main", content: "主提示词", group_id: 2 },
        { identifier: "charDescription", name: "charDescription", content: "角色描述", group_id: 2 },
      ],
    });

    await addPromptToPreset("preset-1", { name: "补充", content: "补充内容" });

    const added = store.get("preset-1").prompts.find((item: any) => item.identifier === "custom_1");
    expect(added.position).toBeUndefined();
    // 原有两条的顺序也没被动过
    expect(store.get("preset-1").prompts.slice(0, 2).map((item: any) => item.identifier))
      .toEqual(["main", "charDescription"]);
  });

  it("分组跟着预设走（只有 group 1 的预设不会把新条目塞进 group 2）", async () => {
    store.set("preset-1", {
      id: "preset-1",
      name: "group 1 预设",
      enabled: true,
      prompts: [
        { identifier: "main", name: "main", content: "主提示词", position: 0, group_id: 1 },
      ],
    });

    await addPromptToPreset("preset-1", { name: "补充", content: "补充内容" });

    const added = store.get("preset-1").prompts.find((item: any) => item.identifier === "custom_1");
    expect(added.group_id).toBe(1);
  });

  it("显式传 position / role 时以传入的为准", async () => {
    await addPromptToPreset("preset-1", {
      name: "插到中间",
      content: "内容",
      position: 1,
      role: "system",
    });

    const added = store.get("preset-1").prompts.find((item: any) => item.identifier === "custom_1");
    expect(added.position).toBe(1);
    expect(added.role).toBe("system");
  });

  it("新增的条目能在装配结果里看到，而且在 user 侧、占位符没被顶掉", async () => {
    await addPromptToPreset("preset-1", { name: "语气补充", content: "说话要冷淡" });
    const saved = store.get("preset-1");

    const { systemMessage, userMessage } = PresetAssembler.assemblePrompts(saved.prompts, "zh", false, {});

    expect(userMessage).toContain("说话要冷淡");
    expect(systemMessage).not.toContain("说话要冷淡");
    expect(userMessage).toContain("{{chatHistory}}");
    expect(userMessage).toContain("{{userInput}}");
    // 追加在末尾 → 落在最后一格（userInput 段）里
    expect(userMessage.indexOf("说话要冷淡")).toBeGreaterThan(userMessage.indexOf("<userInput>"));
  });

  it("新增之后还能删掉（列表里能再编辑/删除）", async () => {
    await addPromptToPreset("preset-1", { name: "语气补充", content: "说话要冷淡" });
    expect(store.get("preset-1").prompts).toHaveLength(4);

    const result = await deletePromptFromPreset("preset-1", "custom_1");
    expect(result.success).toBe(true);
    expect(store.get("preset-1").prompts).toHaveLength(3);
    expect(store.get("preset-1").prompts.some((item: any) => item.identifier === "custom_1")).toBe(false);
  });

  it("预设不存在时明确失败，不静默造一条孤儿数据", async () => {
    const result = await addPromptToPreset("没有这份预设", { name: "x", content: "y" });
    expect(result.success).toBe(false);
  });
});
