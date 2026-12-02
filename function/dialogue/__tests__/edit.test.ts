// @vitest-environment node
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import http from "node:http";
import "fake-indexeddb/auto";
import { LocalStorageAdapter } from "@/lib/storage/local-adapter";
import { __setStorageForTests } from "@/lib/storage";
import { LocalCharacterDialogueOperations } from "@/lib/data/roleplay/character-dialogue-operation";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";
import { RawCharacterData } from "@/lib/models/rawdata-model";
import { editDialaogueNodeContent } from "@/function/dialogue/edit";

/**
 * 「编辑一条回复」的行为测试 —— 重点不是摘要好不好，而是**没有模型也得能改**。
 *
 * 三条硬需求，各一个用例组：
 *   1. 摘要失败（断网）时，正文照样保存成功，旧摘要与 parsedContent 的其它字段一个不丢；
 *   2. 摘要成功时，只换 compressedContent，regexResult / nextPrompts 留着；
 *   3. 内容一字未改时，不写库、更不调模型。
 *
 * 摘要那一步走的是真 HTTP（本地假 OpenAI 端点 / 一个没人监听的端口），
 * 不 mock CharacterDialogue —— 之前的问题恰恰是「模型这层一失败就把编辑整个带走」，
 * mock 掉它就测不到这个了。
 */

let seq = 0;
const CHARACTER_ID = "char-edit-probe";

/**
 * node 环境没有 localStorage，而 CharacterDialogue 在装 LLM 时会读它
 * （llmSettings / llmUseProxy）。不补这一层的话，模型那条路在测试里**永远**失败，
 * 摘要成功的用例就测不到真的成功。只实现调用方用到的几个方法。
 */
const memoryStorage = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (key: string) => memoryStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memoryStorage.set(key, String(value));
  },
  removeItem: (key: string) => {
    memoryStorage.delete(key);
  },
  clear: () => memoryStorage.clear(),
  key: (index: number) => Array.from(memoryStorage.keys())[index] ?? null,
  get length() {
    return memoryStorage.size;
  },
};

beforeEach(() => {
  memoryStorage.clear();
  __setStorageForTests(new LocalStorageAdapter(`Softlore-EDIT-${Date.now()}-${seq++}`));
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
    mes_content: "",
    creatorcomment: "",
    avatar: "",
    sample_status: "public",
    tags: card.tags,
    data: card,
  } as unknown as RawCharacterData;
}

/** 造一局最小对话，返回「第一轮回复」的节点 id（编辑的对象） */
async function seedDialogue() {
  await LocalCharacterRecordOperations.createCharacter(
    CHARACTER_ID,
    makeCharacter(),
    `${CHARACTER_ID}.png`,
  );
  await LocalCharacterDialogueOperations.createDialogueTree(CHARACTER_ID);

  const greetingId = await LocalCharacterDialogueOperations.addNodeToDialogueTree(
    CHARACTER_ID,
    "root",
    "",
    "灯塔的光照着海面。",
    "灯塔的光照着海面。",
    "",
    { around: "灯塔" } as never,
  );

  const replyId = await LocalCharacterDialogueOperations.addNodeToDialogueTree(
    CHARACTER_ID,
    greetingId,
    "你还在吗？",
    "第一版：我一直在。",
    "第一版：我一直在。<next_prompts>- 继续",
    "",
    {
      regexResult: "正则洗过的第一版",
      nextPrompts: ["继续", "算了"],
      compressedContent: "旧摘要：她一直在灯塔里。",
    },
  );

  return { greetingId, replyId };
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

interface FakeLLM {
  url: string;
  state: { calls: number; lastBody: string };
  close: () => Promise<void>;
}

/** 本地假 OpenAI 端点：只认 chat/completions，回一段带 <event> 的摘要 */
async function startFakeLLM(reply = "<event>新摘要：她没走，只是没吭声。</event>"): Promise<FakeLLM> {
  const state = { calls: 0, lastBody: "" };
  const server = http.createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    if (req.url?.startsWith("/v1/chat/completions")) {
      req.on("data", (chunk) => {
        state.lastBody += String(chunk);
      });
      req.on("end", () => {
        state.calls += 1;
        res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: `chatcmpl-edit-${state.calls}`,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: "fake-model",
            choices: [
              { index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
      });
      return;
    }
    res.writeHead(404, { ...CORS, "Content-Type": "application/json" });
    res.end("{}");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}/v1`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function requestFor(baseUrl: string, assistantResponse: string, nodeId: string) {
  return {
    characterId: CHARACTER_ID,
    nodeId,
    assistantResponse,
    model_name: "fake-model",
    api_key: "test-key",
    base_url: baseUrl,
    llm_type: "openai",
    language: "zh",
  };
}

const DEAD_ENDPOINT = "http://127.0.0.1:1/v1";

/**
 * "网断了"最像的一种：连接能建起来，然后对端直接消失。
 * 比起拿一个没人监听的端口，这种不依赖操作系统的 TCP 重试策略，快且稳定。
 */
async function startBrokenLLM(): Promise<FakeLLM> {
  const state = { calls: 0, lastBody: "" };
  const server = http.createServer((req, res) => {
    state.calls += 1;
    req.socket.destroy();
    res.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("摘要失败（模拟断网）时编辑仍然成功", () => {
  let dead: FakeLLM;

  beforeEach(async () => {
    dead = await startBrokenLLM();
  });

  afterEach(async () => {
    await dead.close();
  });

  it("正文立刻落库，摘要保留旧的，regexResult / nextPrompts 一个不丢", async () => {
    const { replyId } = await seedDialogue();

    const result = await editDialaogueNodeContent(
      requestFor(dead.url, "第二版：我把灯芯剪短了些。", replyId),
    );

    expect(result.success).toBe(true);
    expect(result.unchanged).toBe(false);
    expect(result.summary).toBeNull();
    expect(result.summaryUpdated).toBe(false);
    // 真的试过要摘要了（不是干脆跳过）
    expect(dead.state.calls).toBeGreaterThan(0);

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const node = tree!.nodes.find((n) => n.nodeId === replyId)!;

    // 正文是新的
    expect(node.assistantResponse).toBe("第二版：我把灯芯剪短了些。");
    // 摘要还是旧的那条
    expect(node.parsedContent?.compressedContent).toBe("旧摘要：她一直在灯塔里。");
    // 同级的其它字段原样在（这正是以前被整体覆盖抹掉的部分）
    expect(node.parsedContent?.regexResult).toBe("正则洗过的第一版");
    expect(node.parsedContent?.nextPrompts).toEqual(["继续", "算了"]);

    // 返回的对话树里已经是新正文：调用方不用再读一次库就能刷新界面
    expect(result.dialogue.nodes.find((n) => n.nodeId === replyId)!.assistantResponse).toBe(
      "第二版：我把灯芯剪短了些。",
    );
  }, 20_000);

  it(
    "地址整个不通（没人监听的端口）也能改",
    async () => {
      const { replyId } = await seedDialogue();

      const result = await editDialaogueNodeContent(
        requestFor(DEAD_ENDPOINT, "地址不通也照样改。", replyId),
      );

      expect(result.success).toBe(true);
      expect(result.summaryUpdated).toBe(false);
      const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
      expect(tree!.nodes.find((n) => n.nodeId === replyId)!.assistantResponse).toBe(
        "地址不通也照样改。",
      );
    },
    30_000,
  );

  it("连模型名都没有（完全没配置）也能改", async () => {
    const { replyId } = await seedDialogue();

    const result = await editDialaogueNodeContent({
      characterId: CHARACTER_ID,
      nodeId: replyId,
      assistantResponse: "只改个错字。",
      model_name: "",
      api_key: "",
      base_url: "",
      llm_type: "openai",
      language: "zh",
    });

    expect(result.success).toBe(true);
    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    expect(tree!.nodes.find((n) => n.nodeId === replyId)!.assistantResponse).toBe("只改个错字。");
  });
});

describe("摘要成功时只替换 compressedContent", () => {
  let fake: FakeLLM;

  beforeEach(async () => {
    fake = await startFakeLLM();
  });

  afterEach(async () => {
    await fake.close();
  });

  it("新摘要写进去，其它字段仍在，并且真的请求过一次模型", async () => {
    const { replyId } = await seedDialogue();

    const result = await editDialaogueNodeContent(
      requestFor(fake.url, "第二版：我把灯芯剪短了些。", replyId),
    );

    expect(fake.state.calls).toBe(1);
    expect(result.summaryUpdated).toBe(true);
    expect(result.summary).toBe("新摘要：她没走，只是没吭声。");

    const tree = await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID);
    const node = tree!.nodes.find((n) => n.nodeId === replyId)!;
    expect(node.assistantResponse).toBe("第二版：我把灯芯剪短了些。");
    expect(node.parsedContent?.compressedContent).toBe("新摘要：她没走，只是没吭声。");
    expect(node.parsedContent?.regexResult).toBe("正则洗过的第一版");
    expect(node.parsedContent?.nextPrompts).toEqual(["继续", "算了"]);
  });
});

describe("内容一字未改", () => {
  let fake: FakeLLM;

  beforeEach(async () => {
    fake = await startFakeLLM();
  });

  afterEach(async () => {
    await fake.close();
  });

  it("直接返回 unchanged，不调模型、不写库", async () => {
    const { replyId } = await seedDialogue();
    const before = JSON.stringify(
      (await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID))!.nodes,
    );

    const result = await editDialaogueNodeContent(
      requestFor(fake.url, "第一版：我一直在。", replyId),
    );

    expect(result.success).toBe(true);
    expect(result.unchanged).toBe(true);
    expect(result.summaryUpdated).toBe(false);
    expect(fake.state.calls).toBe(0);

    const after = JSON.stringify(
      (await LocalCharacterDialogueOperations.getDialogueTreeById(CHARACTER_ID))!.nodes,
    );
    expect(after).toBe(before);
  });
});

describe("非法输入", () => {
  it("节点不存在时抛错（这是真的失败，不是摘要失败）", async () => {
    await seedDialogue();
    await expect(
      editDialaogueNodeContent(requestFor(DEAD_ENDPOINT, "随便", "no-such-node")),
    ).rejects.toThrow("Node not found");
  });

  it("对话树不存在时抛错", async () => {
    await LocalCharacterRecordOperations.createCharacter(
      CHARACTER_ID,
      makeCharacter(),
      `${CHARACTER_ID}.png`,
    );
    await expect(
      editDialaogueNodeContent(requestFor(DEAD_ENDPOINT, "随便", "any-node")),
    ).rejects.toThrow("Dialogue tree not found");
  });
});
