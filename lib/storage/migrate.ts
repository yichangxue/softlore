import { COLLECTIONS, type StorageAdapter } from "@/lib/storage/types";

/**
 * 把一个存储后端的内容整体复制到另一个。
 *
 * 用途：用户之前一直在本地用（浏览器 IndexedDB），现在想换成服务器，但**不想丢掉旧数据**。
 *
 * 两个刻意的设计：
 *  1. **只复制，不删除源**。搬完本地那份还在——用户确认服务器上一切正常之后再自己清，
 *     比"迁移脚本顺手删了源"安全得多（这类工具最怕半路失败还清了两边）。
 *  2. **逐集合报告进度与失败**。某个集合写失败（比如某个角色的对话树太大）不该让整次
 *     迁移前功尽弃，所以在结果里记录每一段的成败，让用户知道漏了什么。
 */

export interface MigrationProgress {
  phase: "collections" | "blobs";
  item: string;
  index: number;
  total: number;
}

export interface MigrationError {
  item: string;
  message: string;
}

export interface MigrationResult {
  collections: { copied: number; rows: number };
  blobs: { copied: number };
  errors: MigrationError[];
  /** 目标端已存在、被源端同 id 覆盖掉的条数（数据没丢，只是被更新了） */
  updated: number;
  /** 目标端原本有、源端没有、被保留下来的条数 */
  kept: number;
}

/** 集合里的行大多带 `id`；没有 `id` 的按"追加"处理，绝不覆盖。 */
function rowKeyOf(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const id = (row as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/**
 * 把集合按 **id 求并集** 写进目标端，而不是整段替换。
 *
 * 为什么不是替换：界面上的说法是"上传只复制，不删除本地数据"，可原来的实现是
 * `target.writeCollection(rows)` —— 整个数组一把覆盖。于是电脑 B 点一次上传，
 * 电脑 A 之前在服务器上的聊天记录就没了，而用户完全不知情。
 *
 * 并集的取舍：同 id 用源端版本（相当于"更新"），目标端独有的 id 保留（相当于"不删"）。
 * 代价是**删除永远不会被同步**——对自用场景来说"宁可多留，不可误删"是正确的方向。
 */
function mergeRows<T>(targetRows: T[], sourceRows: T[]): { rows: T[]; updated: number; kept: number } {
  const byId = new Map<string, T>();
  const noIdTarget: T[] = [];
  for (const row of targetRows) {
    const key = rowKeyOf(row);
    if (key) byId.set(key, row);
    else noIdTarget.push(row);
  }

  let updated = 0;
  const appended: T[] = [];
  for (const row of sourceRows) {
    const key = rowKeyOf(row);
    if (key) {
      if (byId.has(key)) updated += 1;
      byId.set(key, row);
    } else {
      appended.push(row);
    }
  }

  const kept = targetRows.length - updated;
  return { rows: [...noIdTarget, ...byId.values(), ...appended], updated, kept };
}

export async function copyStorage(
  source: StorageAdapter,
  target: StorageAdapter,
  onProgress?: (progress: MigrationProgress) => void,
): Promise<MigrationResult> {
  const result: MigrationResult = {
    collections: { copied: 0, rows: 0 },
    blobs: { copied: 0 },
    errors: [],
    updated: 0,
    kept: 0,
  };

  for (const [index, name] of COLLECTIONS.entries()) {
    onProgress?.({ phase: "collections", item: name, index, total: COLLECTIONS.length });
    try {
      const rows = await source.readCollection<unknown>(name);
      if (rows.length > 0) {
        // 先读出目标端现有数据，按 id 合并，避免"上传一次，对方数据全没"
        const existing = await target.readCollection<unknown>(name);
        const merged = mergeRows(existing, rows);
        await target.writeCollection(name, merged.rows);
        result.collections.copied += 1;
        result.collections.rows += rows.length;
        result.updated += merged.updated;
        result.kept += merged.kept;
      }
    } catch (error) {
      result.errors.push({ item: name, message: error instanceof Error ? error.message : String(error) });
    }
  }

  let keys: string[] = [];
  try {
    keys = await source.listBlobKeys();
  } catch (error) {
    result.errors.push({ item: "blob-list", message: error instanceof Error ? error.message : String(error) });
  }

  for (const [index, key] of keys.entries()) {
    onProgress?.({ phase: "blobs", item: key, index, total: keys.length });
    try {
      const blob = await source.getBlob(key);
      if (blob) {
        await target.putBlob(key, blob);
        result.blobs.copied += 1;
      }
    } catch (error) {
      result.errors.push({ item: key, message: error instanceof Error ? error.message : String(error) });
    }
  }

  return result;
}
