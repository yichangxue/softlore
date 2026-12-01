import { handleCharacterUpload } from "@/function/character/import";

/**
 * 内置角色卡：首次打开时把随包附带的角色写进本地库。
 *
 * 设计取舍：
 * - **只在角色库为空时播种**，并且只播一次（localStorage 打标记）。用户删掉内置角色后
 *   不会自己长回来——那是他的选择，不是 bug。
 * - 走的是和"手动导入"完全相同的 `handleCharacterUpload`，所以世界书、正则脚本、
 *   头像 blob 的处理逻辑不会出现第二套。
 * - 资源在 `public/builtin-characters/`，清单见同目录 `manifest.json`。离线也能用
 *   （PWA 缓存 + 同源静态文件）。
 */

const SEED_FLAG = "narratium_builtin_characters_seeded";
const MANIFEST_URL = "/builtin-characters/manifest.json";

interface BuiltinManifest {
  version: string;
  characters: Array<{ id: string; file: string; name: string; tags?: string[] }>;
}

/**
 * 播种内置角色。返回实际导入的数量（0 表示已播过 / 没资源 / 失败）。
 * **调用方负责判断"角色库是否为空"**，这里只保证"只播一次"。
 */
export async function ensureBuiltinCharacters(): Promise<number> {
  if (typeof window === "undefined") return 0;
  if (localStorage.getItem(SEED_FLAG)) return 0;

  try {
    const manifestResponse = await fetch(MANIFEST_URL, { cache: "no-cache" });
    if (!manifestResponse.ok) {
      // 没有内置资源（例如裁剪过的部署）不是错误，安静跳过
      return 0;
    }

    const manifest = (await manifestResponse.json()) as BuiltinManifest;
    const entries = manifest.characters ?? [];
    if (entries.length === 0) return 0;

    let imported = 0;
    for (const entry of entries) {
      try {
        const pngResponse = await fetch(`/builtin-characters/${entry.file}`);
        if (!pngResponse.ok) {
          console.warn(`内置角色 ${entry.name} 的资源缺失: ${entry.file}`);
          continue;
        }
        const blob = await pngResponse.blob();
        const file = new File([blob], entry.file, { type: "image/png" });
        await handleCharacterUpload(file);
        imported += 1;
      } catch (error) {
        // 单张失败不影响其它角色
        console.warn(`内置角色 ${entry.name} 导入失败:`, error);
      }
    }

    localStorage.setItem(SEED_FLAG, new Date().toISOString());
    return imported;
  } catch (error) {
    console.warn("内置角色播种失败:", error);
    return 0;
  }
}
