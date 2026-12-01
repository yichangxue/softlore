import { getStorage } from "@/lib/storage";
import type { CollectionName } from "@/lib/storage/types";

/**
 * 数据访问的兼容层。
 *
 * 这一层的导出名与语义**保持原样**（readData / writeData / setBlob / getBlob …），
 * 因为 6 个 operation 模块和 4 个函数都在用它。它现在只是一个薄壳，真正干活的是
 * `lib/storage` 里可替换的适配器 —— 这样"换存储后端"就不需要动上层任何代码。
 */

export const CHARACTERS_RECORD_FILE = "characters_record";
export const CHARACTER_DIALOGUES_FILE = "character_dialogues";
export const CHARACTER_IMAGES_FILE = "character_images";
export const WORLD_BOOK_FILE = "world_book";
export const REGEX_SCRIPTS_FILE = "regex_scripts";
export const PRESET_FILE = "preset_data";

// Agent-related storage constants
export const AGENT_CONVERSATIONS_FILE = "agent_conversations";

// Memory/RAG storage constants
export const MEMORY_ENTRIES_FILE = "memory_entries";
export const MEMORY_EMBEDDINGS_FILE = "memory_embeddings";

export async function readData(storeName: string): Promise<any[]> {
  return getStorage().readCollection(storeName as CollectionName);
}

export async function writeData(storeName: string, data: any[]): Promise<void> {
  return getStorage().writeCollection(storeName as CollectionName, data);
}

/**
 * 历史上这里会预创建所有 store。现在由适配器在首次访问时兜住，
 * 保留这个导出只是为了让既有调用点不必改动。
 */
export async function initializeDataFiles(): Promise<void> {
  await getStorage().readCollection("characters_record");
}

export async function setBlob(key: string, blob: Blob): Promise<void> {
  return getStorage().putBlob(key, blob);
}

export async function getBlob(key: string): Promise<Blob | null> {
  return getStorage().getBlob(key);
}

export async function deleteBlob(key: string): Promise<void> {
  return getStorage().deleteBlob(key);
}

/** 参与全量备份的集合（图片单独处理）。 */
const BACKUP_COLLECTIONS: CollectionName[] = [
  "characters_record",
  "character_dialogues",
  "world_book",
  "regex_scripts",
  "agent_conversations",
  "memory_entries",
  "memory_embeddings",
  // preset_data 曾经漏在这里：用户辛苦调好的预设不在备份里，换机恢复后就没了，
  // 而且不会有任何提示。它和世界书、正则一样是用户资产，必须一起备份。
  "preset_data",
];

export async function exportAllData(): Promise<Record<string, any>> {
  const storage = getStorage();
  const exportData: Record<string, any> = {};

  for (const collection of BACKUP_COLLECTIONS) {
    exportData[collection] = await storage.readCollection(collection);
  }

  const imageBlobs: Array<{ key: string; data: string }> = [];
  for (const key of await storage.listBlobKeys()) {
    const blob = await storage.getBlob(key);
    if (blob instanceof Blob) {
      try {
        imageBlobs.push({ key, data: await blobToBase64(blob) });
      } catch (error) {
        console.error(`Failed to convert image ${key} to base64:`, error);
      }
    }
  }
  exportData[CHARACTER_IMAGES_FILE] = imageBlobs;

  return exportData;
}

export async function importAllData(data: Record<string, any>): Promise<void> {
  const storage = getStorage();

  for (const collection of BACKUP_COLLECTIONS) {
    if (Array.isArray(data[collection])) {
      await storage.writeCollection(collection, data[collection]);
    }
  }

  if (Array.isArray(data[CHARACTER_IMAGES_FILE])) {
    for (const item of data[CHARACTER_IMAGES_FILE]) {
      if (typeof item?.data === "string") {
        await storage.putBlob(item.key, await base64ToBlob(item.data));
      }
    }
  }
}

// Helper function to convert Blob to base64
async function blobToBase64(blob: Blob): Promise<string> {
  if (!(blob instanceof Blob)) {
    throw new Error("Input is not a valid Blob object");
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to convert blob to base64"));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Helper function to convert base64 to Blob
async function base64ToBlob(base64: string): Promise<Blob> {
  const response = await fetch(base64);
  return response.blob();
}
