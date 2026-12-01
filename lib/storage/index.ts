import { LocalStorageAdapter } from "@/lib/storage/local-adapter";
import { ServerStorageAdapter, getServerConfig } from "@/lib/storage/server-adapter";
import type { StorageAdapter, StorageMode } from "@/lib/storage/types";

/**
 * 存储后端的选择点。
 *
 * 今天是「本地」独占，等 M3 把服务器端做出来后，`"server"` 分支接上 REST 实现即可，
 * 上层（6 个 operation 模块与所有页面）一行都不用改 —— 这正是这层抽象存在的理由。
 *
 * 选择存在 localStorage 而不是数据库里：因为要"读数据库之前"就得知道去哪读，
 * 而且这个值跟设备相关（同一台机器换后端是有意义的操作）。
 */

const MODE_KEY = "storageMode";

let cached: StorageAdapter | null = null;
/** 缓存的是"哪一套配置"构造出来的适配器——配置一变就重建。 */
let cachedKey: string | null = null;

/**
 * 当前配置的身份串。
 *
 * 为什么需要它：适配器里带着**服务器地址和登录令牌**。原来只缓存实例、不看配置，
 * 于是「登出后换一个账号登录」或「换一台服务器」时，拿到的还是旧适配器、
 * 旧令牌——读写都会落到上一个人的数据上。这类问题不报错，只会让人觉得"数据乱了"。
 *
 * 把地址和令牌一起做进 key，配置一变自然重建，调用点一行都不用改。
 */
function storageKey(): string {
  const mode = getStorageMode();
  if (mode === "server") {
    const config = getServerConfig();
    return `server|${config.baseUrl}|${config.token}`;
  }
  return "local";
}

export function getStorageMode(): StorageMode {
  if (typeof window === "undefined") return "local";
  return localStorage.getItem(MODE_KEY) === "server" ? "server" : "local";
}

/** 切换后端并清掉缓存（下次取用会重新构造适配器）。 */
export function setStorageMode(mode: StorageMode): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(MODE_KEY, mode);
  cached = null;
  cachedKey = null;
}

/** 手动失效缓存：登录/登出/换服务器之后调用（配置本身变化时也会自动失效）。 */
export function invalidateStorageCache(): void {
  cached = null;
  cachedKey = null;
}

export function getStorage(): StorageAdapter {
  const key = storageKey();
  if (cached && cachedKey === key) return cached;

  // 配置变了（换账号、换服务器、换后端）→ 丢掉旧实例重新构造
  cached = null;
  cachedKey = null;

  const mode = getStorageMode();
  if (mode === "server") {
    const config = getServerConfig();
    if (!config.baseUrl || !config.token) {
      // 配置不完整时宁可炸得清楚，也不要静默退回本地——那会让用户以为数据同步了。
      throw new Error("已选择服务器存储，但还没有连接服务器（缺地址或登录令牌）。");
    }
    cached = new ServerStorageAdapter(config);
    cachedKey = key;
    return cached;
  }

  cached = new LocalStorageAdapter();
  cachedKey = key;
  return cached;
}

/** 测试用：注入一个替换实现。 */
export function __setStorageForTests(adapter: StorageAdapter | null): void {
  cached = adapter;
}

export type { StorageAdapter, StorageMode } from "@/lib/storage/types";
