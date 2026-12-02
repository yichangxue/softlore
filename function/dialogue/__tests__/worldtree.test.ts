// @vitest-environment node
import { describe, expect, it, beforeEach } from "vitest";
import "fake-indexeddb/auto";
import { LocalStorageAdapter } from "@/lib/storage/local-adapter";
import { __setStorageForTests } from "@/lib/storage";
import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import {
  readData,
  writeData,
  PRESET_FILE,
  REGEX_SCRIPTS_FILE,
  WORLD_BOOK_FILE,
} from "@/lib/data/local-storage";
import { RawCharacterData } from "@/lib/models/rawdata-model";
import { buildDialogueMessages, buildBranchMap, planRegenerate } from "@/function/dialogue/branch";
import { switchDialogueBranch } from "@/function/dialogue/truncate";
import { buildDialogueBackup, restartDialogueSession } from "@/function/dialogue/restart";

/**
 * 世界树「真分支 + 重开一局」的行为测试。
 *
 * 这里刻意只碰数据层与 `function/dialogue/*`：不 mock 模型、不渲染 React。
 * 三件事各自对应一条硬需求：
 *   1. 重新生成 → 同一 parent 下多一个孩子（旧内容不许丢）；
 *   2. 切换兄弟 → 只移动 current_node_id，节点内容一字不动；
 *   3. 重开 → 对话树清空，角色与它的世界书/正则/预设全留着，且旧对话已被导出。
 */

let seq = 0;
const CHARACTER_ID = "char-yotsuki";

beforeEach(() => {
  // 每个用例独立库名：既互不干扰，也避免上一个用例的连接把 deleteDatabase 卡住
  __setStorageForTests(new LocalStorageAdapter(`Softlore-WT-${Date.now()}-${seq++}`));
});

function makeCharacter(): RawCharacterData {
  const card = {
    name: "小夜",
    description: "守夜人",
    personality: "话少",
    first_mes: "灯塔的光照着海面。",
    scenario: "灯塔",
    mes_example: "",
    creator_notes: "",
    system_prompt: "",
    post_history_instructions: "",
    tags: ["陪伴"],
    creator: "tester",
    character_version: "1.0",
    alternate_greetings: [],
    character_book: { entries: [] },
  };

  return {
    id: CHARACTER_ID,
    name: card.name,
    description: card.description,
    personality: card.personality,
    first_mes: card.first_mes,
    scenario: card.scenario,
    mes_example: "",
    creatorcomment: "",
    avatar: "",
    sample_status: "public",
    tags: card.tags,
    data: card,
  };
}

/**
 * 造一局最小对话：root → 开场白(greeting) → 第一轮(user: "你还在吗？" / assistant: "第一版")
 */
async function seedDialogue() {
  await LocalCharacterRecordOperations.createCharacter(CHARACTER_ID, makeCharacter(), `${CHARACTER_ID}.png`);

  await LocalCharacterDialogueOperations.createDialogueTree(CHARACTER_ID);

  const greetingId = await LocalCharacterDialogueOperations.addNodeToDialogueTree(
    CHARACTER_ID,
    "root",
    "",
    "灯塔的光照着海面。",
    "灯塔的光照着海面。",
    "",
    { regexResult: "灯塔的光照着海面。", nextPrompts: [] },
  );

  const firstReplyId = await LocalCharacterDialogueOperations.addNodeToDialogueTree(
    CHARACTER_ID,
    greetingId,
    "你还在吗？",
    "第一版：我一直在。",
    "第一版：我一直在。",
    "",
    { regexResult: "第一版：我一直在。", nextPrompts: [] },
  );

  return { greetingId, firstReplyId };
}

/** 模拟聊天接口按 plan.parentNodeId 落库一次回复（生产代码里 chat.ts 就是这么做的） */
async function commitReply(parentNodeId: string, userInput: string, response: string) {
  return LocalCharacterDialogueOperations.addNodeToDialogueTree(
    CHARACTER_ID,
    parentNodeId,
    userInput,
    response,
    response,
    "",
    { regexResult: response, nextPrompts: [] },
  );
}

describe("重新生成 = 新增兄弟节点", () => {
  it("不动旧节点，新回复挂在同一个 parent 下，指针移到新回复", async () => {
    const { greetingId, firstReplyId } = await seedDialogue();

    const plan = await planRegenerate({ characterId: CHARACTER_ID, nodeId: firstReplyId });
    expect(plan).toEqual({
      nodeId: firstReplyId,
      parentNodeId: greetingId,
      userInput: "你还在吗？",
      siblingCount: 1,
    });

    // 计划阶段不该有任何写操作：旧回复必须在原处
    const beforeGeneration = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    expect(beforeGeneration?.nodes.some((node) => node.nodeId === firstReplyId)).toBe(true);
    expect(beforeGeneration?.current_nodeId).toBe(firstReplyId);

    const secondReplyId = await commitReply(plan!.parentNodeId, plan!.userInput, "第二版：海风有点凉。");

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const siblings = tree!.nodes.filter((node) => node.parentNodeId === greetingId);

    expect(siblings.map((node) => node.nodeId)).toEqual([firstReplyId, secondReplyId]);
    expect(tree!.current_nodeId).toBe(secondReplyId);
    // 旧内容没被覆盖
    expect(siblings[0].assistantResponse).toBe("第一版：我一直在。");
    expect(siblings[1].assistantResponse).toBe("第二版：海风有点凉。");
  });

  it("消息列表带上「第几版/共几版」：2 个兄弟时两条回复分别是 1/2、2/2", async () => {
    const { greetingId, firstReplyId } = await seedDialogue();
    const plan = await planRegenerate({ characterId: CHARACTER_ID, nodeId: firstReplyId });
    const secondReplyId = await commitReply(plan!.parentNodeId, plan!.userInput, "第二版");

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const branchMap = buildBranchMap(tree!.nodes);
    expect(branchMap.get(firstReplyId)).toMatchObject({ index: 0, total: 2 });
    expect(branchMap.get(secondReplyId)).toMatchObject({ index: 1, total: 2 });

    // 只有真正的兄弟才算兄弟：开场白是 firstReply 的父，不是它的兄弟
    expect(branchMap.get(greetingId)).toBeUndefined();

    const path = await LocalCharacterDialogueOperations.getDialoguePathToNode(
      CHARACTER_ID,
      secondReplyId,
    );
    const messages = buildDialogueMessages(path, tree!.nodes);
    const last = messages[messages.length - 1];
    expect(last.role).toBe("assistant");
    expect(last.content).toBe("第二版");
    expect(last.branch).toMatchObject({ index: 1, total: 2 });
  });

  it("开场白节点没有用户输入时拒绝生成计划（不会造出空节点）", async () => {
    const { greetingId } = await seedDialogue();
    const plan = await planRegenerate({ characterId: CHARACTER_ID, nodeId: greetingId });
    expect(plan).toBeNull();
  });

  it("兄弟只认同一个 parent：更深一层的子节点不算兄弟", async () => {
    const { firstReplyId } = await seedDialogue();
    const childId = await commitReply(firstReplyId, "继续", "下一幕");

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const branchMap = buildBranchMap(tree!.nodes);
    // firstReply 现在只有一个孩子（childId），而且它自己也是唯一的孩子 → 都不该有角标
    expect(branchMap.get(childId)).toBeUndefined();
    expect(branchMap.get(firstReplyId)).toBeUndefined();
  });

  it("三个版本时角标是 1/3、2/3、3/3（不会退化成 x/2）", async () => {
    const { greetingId, firstReplyId } = await seedDialogue();
    const secondId = await commitReply(greetingId, "你还在吗？", "第二版");
    const thirdId = await commitReply(greetingId, "你还在吗？", "第三版");

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const branchMap = buildBranchMap(tree!.nodes);

    expect(branchMap.get(firstReplyId)).toMatchObject({ index: 0, total: 3 });
    expect(branchMap.get(secondId)).toMatchObject({ index: 1, total: 3 });
    expect(branchMap.get(thirdId)).toMatchObject({ index: 2, total: 3, siblings: [firstReplyId, secondId, thirdId] });

    // 再点一次「重新生成」时，计划里也该看到已经有 3 个兄弟了
    const plan = await planRegenerate({ characterId: CHARACTER_ID, nodeId: thirdId });
    expect(plan?.siblingCount).toBe(3);

    const switched = await switchDialogueBranch({ characterId: CHARACTER_ID, nodeId: thirdId });
    const lastMessage = switched.dialogue.messages[switched.dialogue.messages.length - 1];
    expect(lastMessage.content).toBe("第三版");
    expect(lastMessage.branch).toMatchObject({ index: 2, total: 3 });
  });
});

describe("切换兄弟分支不改内容", () => {
  it("只移动当前节点指针，节点内容一字不变，消息文本跟着切", async () => {
    const { firstReplyId } = await seedDialogue();
    const plan = await planRegenerate({ characterId: CHARACTER_ID, nodeId: firstReplyId });
    const secondReplyId = await commitReply(plan!.parentNodeId, plan!.userInput, "第二版：我一直在。");

    const beforeSwitch = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const nodesSnapshot = JSON.stringify(beforeSwitch!.nodes);

    const switched = await switchDialogueBranch({ characterId: CHARACTER_ID, nodeId: firstReplyId });
    expect(switched.success).toBe(true);

    const afterSwitch = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    expect(afterSwitch!.current_nodeId).toBe(firstReplyId);
    // 内容完全没变（不重新生成、不改写任何字段）
    expect(JSON.stringify(afterSwitch!.nodes)).toBe(nodesSnapshot);

    const assistantTexts = switched.dialogue.messages
      .filter((message: { role: string }) => message.role === "assistant")
      .map((message: { content: string }) => message.content);
    expect(assistantTexts[assistantTexts.length - 1]).toBe("第一版：我一直在。");

    const lastMessage = switched.dialogue.messages[switched.dialogue.messages.length - 1];
    expect(lastMessage.branch).toMatchObject({ index: 0, total: 2, siblings: [firstReplyId, secondReplyId] });

    // 切回去：文本变成第二版，角标 2/2
    const back = await switchDialogueBranch({ characterId: CHARACTER_ID, nodeId: secondReplyId });
    const backTexts = back.dialogue.messages
      .filter((message: { role: string }) => message.role === "assistant")
      .map((message: { content: string }) => message.content);
    expect(backTexts[backTexts.length - 1]).toBe("第二版：我一直在。");
    expect(back.dialogue.messages[back.dialogue.messages.length - 1].branch).toMatchObject({
      index: 1,
      total: 2,
    });
  });

  it("兄弟里有一条空回复时，切过去不会冒出空白气泡", async () => {
    const { greetingId, firstReplyId } = await seedDialogue();
    // 模拟"生成失败/被清空"留下的空回复：节点在树上，但 assistantResponse 为空
    const emptySiblingId = await LocalCharacterDialogueOperations.addNodeToDialogueTree(
      CHARACTER_ID,
      greetingId,
      "你还在吗？",
      "",
      "",
      "",
      { regexResult: "", nextPrompts: [] },
    );

    const switched = await switchDialogueBranch({ characterId: CHARACTER_ID, nodeId: emptySiblingId });
    const messages = switched.dialogue.messages as Array<{ role: string; content: string; id: string }>;

    // 关键断言：没有任何"角色气泡但内容为空"的空白气泡
    expect(messages.some((message) => message.role === "assistant" && message.content.trim() === "")).toBe(false);
    // 这一轮的玩家输入还在（它确实发生过），且停在空节点上
    expect(messages[messages.length - 1].role).toBe("user");
    expect(messages[messages.length - 1].id).toBe(emptySiblingId);

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    expect(tree!.current_nodeId).toBe(emptySiblingId);
    // 有内容的那一版内容没被动过，仍然算兄弟组里的第 1/2 版（可以从世界树点回去）
    const firstNode = tree!.nodes.find((node) => node.nodeId === firstReplyId);
    expect(firstNode!.assistantResponse).toBe("第一版：我一直在。");
    expect(buildBranchMap(tree!.nodes).get(firstReplyId)).toMatchObject({ index: 0, total: 2 });
  });
});

describe("重开这一局", () => {
  it("先导出旧对话，再清空对话树；角色与世界书/正则/预设都留着", async () => {
    const { firstReplyId, greetingId } = await seedDialogue();
    // 角色资产：世界书 / 正则 / 预设各一条
    await writeData(WORLD_BOOK_FILE, [{ characterId: CHARACTER_ID, entries: { 灯塔: "海边" } }]);
    await writeData(REGEX_SCRIPTS_FILE, [{ ownerId: CHARACTER_ID, scripts: { s1: { name: "去括号" } } }]);
    await writeData(PRESET_FILE, [{ id: "preset-1", name: "默认预设", prompts: [] }]);

    const backup = await buildDialogueBackup(CHARACTER_ID);
    expect(backup).not.toBeNull();
    expect(backup!.filename).toMatch(/^小夜-dialogues-\d{8}-\d{6}\.md$/);
    const markdown = await backup!.blob.text();
    // 安全网里必须有旧对话的内容，否则"导出"就是空的
    expect(markdown).toContain("小夜");
    expect(markdown).toContain("你还在吗？");
    expect(markdown).toContain("第一版：我一直在。");

    const restarted = await restartDialogueSession(CHARACTER_ID);
    expect(restarted.clearedNodeCount).toBe(2);

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    expect(tree?.nodes.filter((node) => node.nodeId !== "root")).toEqual([]);
    expect(tree?.current_nodeId).toBe("root");

    // 角色与资产全在
    expect(await LocalCharacterRecordOperations.getCharacterById(CHARACTER_ID)).toBeTruthy();
    expect(await readData(WORLD_BOOK_FILE)).toHaveLength(1);
    expect(await readData(REGEX_SCRIPTS_FILE)).toHaveLength(1);
    expect(await readData(PRESET_FILE)).toHaveLength(1);

    // 旧节点确实没了（重开就是换一棵树，旧内容只存在于刚才那份 Markdown 里）
    expect(tree?.nodes.some((node) => node.nodeId === firstReplyId || node.nodeId === greetingId)).toBe(false);
  });

  it("没有对话树时不产生备份文件", async () => {
    await LocalCharacterRecordOperations.createCharacter(CHARACTER_ID, makeCharacter(), `${CHARACTER_ID}.png`);
    expect(await buildDialogueBackup(CHARACTER_ID)).toBeNull();
  });
});
