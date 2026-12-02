import extract from "png-chunks-extract";
import encode from "png-chunks-encode";
import PNGtext from "png-chunk-text";

/**
 * 造一张带 tEXt 元数据的 PNG。
 *
 * 测试需要「chara 和 ccv3 内容不同」的卡来验证优先级，所以这里不能复用
 * `writeCharacterToPng`（它会把同一份 JSON 写进两个 chunk），必须自己拼 chunk。
 * 底图用一张 67 字节的 1x1 透明 PNG —— 夹具留在内存里，不往仓库塞二进制。
 */
const ONE_BY_ONE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  return new Uint8Array([...binary].map(char => char.charCodeAt(0)));
}

function encodeBase64(str: string): string {
  const utf8Bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const byte of utf8Bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export interface CardChunk {
  keyword: "chara" | "ccv3";
  payload: unknown;
}

/**
 * jsdom 的 `Blob`/`File` 没有 `arrayBuffer()`（真浏览器有），而导入链路的
 * 第一件事和导出链路的最后一步都要用。这里补上，走 jsdom 自带、可靠的 FileReader
 * —— 测试不该为了框架缺失去改产品代码。
 */
function installBlobArrayBuffer(): void {
  if (typeof Blob === "undefined" || typeof Blob.prototype.arrayBuffer === "function") return;
  Object.defineProperty(Blob.prototype, "arrayBuffer", {
    configurable: true,
    writable: true,
    value(this: Blob): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
}

installBlobArrayBuffer();

/**
 * 让 `getStorage()` 在测试里可用。
 *
 * Node 26 自带一个 `localStorage` 全局（不给 `--localstorage-file` 就抛错），
 * 而 vitest 的 jsdom 环境没有覆盖它 —— 于是 `lib/storage/index.ts` 读模式时会炸。
 * 这里塞两样东西：一个内存版 localStorage，以及一个独立库名的适配器
 * （每个测试文件一个库，互不污染，也不用清理已写入的数据）。
 */
export function installTestStorage(): void {
  const memory = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, String(value)),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
    key: (index: number) => [...memory.keys()][index] ?? null,
    get length() {
      return memory.size;
    },
  };
}

/** 用指定 chunk 组装一张角色卡 PNG 字节。 */
export function buildCardPng(chunks: CardChunk[]): Uint8Array {
  const base = extract(base64ToBytes(ONE_BY_ONE_PNG_BASE64));
  const withText = chunks.map(chunk =>
    PNGtext.encode(chunk.keyword, encodeBase64(JSON.stringify(chunk.payload))));
  // IEND 之前插入，和 SillyTavern 的写法一致
  base.splice(-1, 0, ...withText);
  return new Uint8Array(encode(base));
}

/** 组装成浏览器里的 File，可直接喂给 `handleCharacterUpload`。 */
export function buildCardFile(chunks: CardChunk[], fileName = "card.png"): File {
  const bytes = buildCardPng(chunks);
  return new File([bytes], fileName, { type: "image/png" });
}

/** 从 PNG 字节里读回全部 tEXt chunk（断言导出结果用）。 */
export function readCardChunks(bytes: Uint8Array): Array<{ keyword: string; payload: any }> {
  return extract(bytes)
    .filter(chunk => chunk.name === "tEXt")
    .map(chunk => {
      const { keyword, text } = PNGtext.decode(chunk.data);
      const binary = atob(text);
      const utf8 = new Uint8Array([...binary].map(char => char.charCodeAt(0)));
      const json = new TextDecoder().decode(utf8);
      return { keyword: keyword.toLowerCase(), payload: JSON.parse(json) };
    });
}
