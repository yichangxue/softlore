import extract from "png-chunks-extract";
import encode from "png-chunks-encode";
import PNGtext from "png-chunk-text";
import { buildCharacterCard, detectCharacterCardVersion } from "@/utils/sillytavern/card";

/**
 * 角色卡 PNG 的读写。
 *
 * 对齐 SillyTavern `src/character-card-parser.js`（v1.19.1）：
 * - **读**：`ccv3` 优先，其次 `chara`（character-card-parser.js:64-75）
 * - **写**：payload 里的 spec 改写成 `chara_card_v3`，两个 chunk 都写
 *   （注意 ST 那个函数的 docstring 写着"只写 chara"，但函数体 :28-40 实际两个都写，
 *   这里按其**实际行为**做，且保证两个 chunk 内容一致，不会出现"哪个才是真的"）
 *
 * 与 ST 的差异只有一处：写之前会把 payload 规整成合法的 v3 卡。
 * 原实现直接把传入的 JSON 打上 `spec` 就塞进 `ccv3` —— 传裸对象（v1 卡）进去时
 * 会产出 `{name, ..., spec:"chara_card_v3"}` 这种没有 `data` 的假 v3 卡，
 * ST 读到 `ccv3` 会拿到一个没有 data 的"v3 卡"。
 */

const CARD_CHUNK_KEYWORDS = ["chara", "ccv3"];

/**
 * base64 编码。
 *
 * 原实现用 `String.fromCharCode(...utf8Bytes)`：卡里的描术动辄几百 KB，
 * 展开成实参会直接 `RangeError: Maximum call stack size exceeded`（导出大卡必崩）。
 * 改成分块拼接。
 */
const encodeBase64 = (str: string): string => {
  const utf8Bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...utf8Bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
};

const decodeBase64 = (b64: string): string => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
};

export interface WriteCharacterToPngOptions {
  /**
   * 是否同时写 `ccv3` chunk。
   *
   * 默认 true —— 与 SillyTavern 的实际代码一致（它两个都写）。
   * 传 false 则只写 `chara`（其 docstring 描述的行为）。两种写法 ST 都能读。
   */
  includeCcv3?: boolean;
}

/**
 * 把角色卡数据写进 PNG 的 tEXt chunk。
 *
 * @param file   原图（角色卡的立绘）
 * @param data   角色卡 JSON 字符串，任意版本（v1 裸对象 / v2 / v3 都可以）
 */
export const writeCharacterToPng = async (
  file: Blob,
  data: string,
  options: WriteCharacterToPngOptions = {},
): Promise<Blob> => {
  const { includeCcv3 = true } = options;
  const buffer = new Uint8Array(await file.arrayBuffer());
  const chunks = extract(buffer);

  const filteredChunks = chunks.filter(chunk => {
    if (chunk.name !== "tEXt") return true;
    const { keyword } = PNGtext.decode(chunk.data);
    return !CARD_CHUNK_KEYWORDS.includes(keyword.toLowerCase());
  });

  // 无论进来的是哪个版本，都规整成合法的 v3 卡再写 —— 避免 spec 与形状不一致
  const parsed = JSON.parse(data);
  const normalized = detectCharacterCardVersion(parsed);
  const cardJson = buildCharacterCard(
    normalized === "v1" ? { ...parsed } : { ...(parsed.data ?? parsed) },
    { topLevel: normalized === "v1" ? undefined : stripDataKey(parsed) },
  );

  filteredChunks.splice(-1, 0, PNGtext.encode("chara", encodeBase64(JSON.stringify(cardJson))));
  if (includeCcv3) {
    filteredChunks.splice(-1, 0, PNGtext.encode("ccv3", encodeBase64(JSON.stringify(cardJson))));
  }

  const newBuffer = encode(filteredChunks);
  return new Blob([new Uint8Array(newBuffer)], { type: "image/png" });
};

function stripDataKey(card: Record<string, any>): Record<string, any> {
  const { data: _data, ...rest } = card;
  return rest;
}

/** 读出卡里的原始 JSON 文本（`ccv3` 优先）。 */
export const readCharacterFromPng = async (file: Blob): Promise<string> => {
  const buffer = new Uint8Array(await file.arrayBuffer());
  const chunks = extract(buffer);

  const textChunks = chunks
    .filter(chunk => chunk.name === "tEXt")
    .map(chunk => PNGtext.decode(chunk.data));

  const ccv3 = textChunks.find(c => c.keyword.toLowerCase() === "ccv3");
  const chara = textChunks.find(c => c.keyword.toLowerCase() === "chara");

  const raw = ccv3?.text || chara?.text;
  if (!raw) throw new Error("No PNG metadata found.");

  return decodeBase64(raw);
};

/** 读出卡里所有 chunk 的关键字（诊断用：判断一张卡到底带没带 ccv3）。 */
export const readCharacterCardChunkKeywords = async (file: Blob): Promise<string[]> => {
  const buffer = new Uint8Array(await file.arrayBuffer());
  return extract(buffer)
    .filter(chunk => chunk.name === "tEXt")
    .map(chunk => PNGtext.decode(chunk.data).keyword.toLowerCase())
    .filter(keyword => CARD_CHUNK_KEYWORDS.includes(keyword));
};

export const parseCharacterCard = async (file: File): Promise<string> => {
  if (!file.name.toLowerCase().endsWith(".png")) {
    throw new Error("Unsupported format");
  }
  return readCharacterFromPng(file);
};
