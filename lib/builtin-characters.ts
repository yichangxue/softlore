import { handleCharacterUpload } from "@/function/character/import";
import { setBlob } from "@/lib/data/local-storage";
import { LocalCharacterRecordOperations } from "@/lib/data/roleplay/character-record-operation";

/**
 * 内置角色卡：随包附带，打开角色卡页时写进本地库；清单以后增补新卡，缺什么补什么。
 *
 * 设计取舍：
 * - **按 id 增量补卡，而不是"只播一次"**。旧实现用一个时间戳标记挡住一切后续播种，
 *   于是清单里新加的内置卡永远进不了已经播过的那批用户手里。现在以"已播 id 集合"
 *   (`narratium_builtin_characters_seeded_ids`) 为准：清单里有、本地没有的才导入，
 *   所以重复调用是幂等的。
 * - **按角色名兜底去重**。老用户的库里已经有卡，但 localStorage 里只有旧的时间戳标记、
 *   没有任何 id 记录——如果只看 id 集合，第一次跑会把老卡重新导入一遍，变成两套重复卡。
 *   所以导入前先查一遍库里已有的角色名，同名就跳过并记账。
 * - 清单的 `version` 只做记账（写进 `narratium_builtin_characters_seed_version`），
 *   不参与判定：id 集合本身就是最精确的进度，版本号还会被清单 schema 复用。
 * - 走的是和"手动导入"完全相同的 `handleCharacterUpload`，所以世界书、正则脚本、
 *   头像 blob 的处理逻辑不会出现第二套。
 * - 资源在 `public/builtin-characters/`，清单见同目录 `manifest.json`。离线也能用
 *   （PWA 缓存 + 同源静态文件）。
 */

const SEEDED_IDS_KEY = "narratium_builtin_characters_seeded_ids";
/**
 * 每张内置卡的"卡面版本"。
 *
 * 为什么需要它：播种逻辑是"清单里有、本地没有的才导入"，所以**换图不会传播**——
 * 立绘全部重画之后，已经播过的用户看到的还是旧图（主人就是这么发现的）。
 * 这里记下每张卡用过的卡面版本，版本变了就只刷新头像 blob，
 * **不动用户可能改过的名字/描述/开场白**。
 */
const ART_VERSIONS_KEY = "narratium_builtin_characters_art_versions";
const SEED_VERSION_KEY = "narratium_builtin_characters_seed_version";
/** 旧版本的单次播种标记：现在只作为"老用户"的痕迹保留，不再当闸门。 */
const LEGACY_SEED_FLAG = "narratium_builtin_characters_seeded";
const MANIFEST_URL = "/builtin-characters/manifest.json";

interface BuiltinManifest {
  version: string;
  characters: Array<{
    id: string;
    file: string;
    name: string;
    tags?: string[];
    /** 卡面（立绘）版本，缺省视为 1。换图时 +1。 */
    artVersion?: number;
  }>;
}

function readArtVersions(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(ART_VERSIONS_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number") result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function writeArtVersions(versions: Record<string, number>): void {
  try {
    localStorage.setItem(ART_VERSIONS_KEY, JSON.stringify(versions));
  } catch {
    // 隐私模式 / 配额满：下次进来会再试一次刷新，不影响使用
  }
}

function readSeededIds(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEDED_IDS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    // 存坏了就当作没播过；名字去重会兜住，不会产生重复卡
    return new Set();
  }
}

function writeSeedProgress(ids: Set<string>, version: string): void {
  try {
    localStorage.setItem(SEEDED_IDS_KEY, JSON.stringify([...ids]));
    localStorage.setItem(SEED_VERSION_KEY, version);
    // 旧键继续写：万一回退到旧版本构建，不会被当成"从没播过"而重播全库
    localStorage.setItem(LEGACY_SEED_FLAG, new Date().toISOString());
  } catch {
    // 隐私模式 / 配额满：下次进来靠名字去重兜着，不抛给页面
  }
}

/** 库里已有的角色名，用来认那些"老版本播过但没记 id"的卡。 */
async function readLibraryNames(): Promise<Set<string>> {
  const records = await LocalCharacterRecordOperations.getAllCharacters();
  const names = new Set<string>();
  for (const record of records ?? []) {
    // 落库的形状是发件时的整个 v2 JSON：record.data = { spec, spec_version, data: {...} }
    const name = (record?.data as { data?: { name?: unknown } } | undefined)?.data?.name;
    if (typeof name === "string" && name) names.add(name);
  }
  return names;
}

/**
 * 单飞闸门：同一次播种不并发跑两遍。
 *
 * 踩过：React StrictMode 开发态会把 `useEffect` 跑两次，`fetchCharacters` 因此被调用两次，
 * 两个 `ensureBuiltinCharacters()` 各自读到"空的已播集合"，各导入一批——库里出现了重复卡。
 * 生产环境不双跑，但语言/用户名切换也可能触发第二次拉取，所以这个闸门是必需的。
 */
let inFlight: Promise<number> | null = null;

/**
 * 补齐内置角色。返回本次实际导入的数量（0 表示已经齐了 / 没资源 / 失败）。
 * 幂等：重复、并发调用都不会产生重复卡。
 */
export function ensureBuiltinCharacters(): Promise<number> {
  inFlight ??= seedBuiltinCharacters().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function seedBuiltinCharacters(): Promise<number> {
  if (typeof window === "undefined") return 0;

  let manifest: BuiltinManifest;
  try {
    const manifestResponse = await fetch(MANIFEST_URL, { cache: "no-cache" });
    // 没有内置资源（例如裁剪过的部署、离线首次启动）不是错误，安静跳过
    if (!manifestResponse.ok) return 0;
    manifest = (await manifestResponse.json()) as BuiltinManifest;
  } catch {
    return 0;
  }

  const entries = manifest.characters ?? [];
  if (entries.length === 0) return 0;

  const seededIds = readSeededIds();
  const artVersions = readArtVersions();
  const pending = entries.filter((entry) => !seededIds.has(entry.id));

  // 已播过但卡面版本变了的（立绘重画）：只刷新头像
  const staleCovers = entries.filter(
    (entry) => seededIds.has(entry.id) && (artVersions[entry.id] ?? 1) !== (entry.artVersion ?? 1),
  );

  // 都齐了：一次数据库都不用读
  if (pending.length === 0 && staleCovers.length === 0) return 0;

  const libraryNames = await readLibraryNames();

  let imported = 0;
  for (const entry of pending) {
    if (libraryNames.has(entry.name)) {
      // 老用户的老卡：库里已经有了，只补记账
      seededIds.add(entry.id);
      writeSeedProgress(seededIds, manifest.version);
      continue;
    }
    try {
      const pngResponse = await fetch(`/builtin-characters/${entry.file}`);
      if (!pngResponse.ok) {
        // 单张缺资源不影响其它角色，也不记为已播（下次还会再试）
        console.warn(`内置角色 ${entry.name} 的资源缺失: ${entry.file}`);
        continue;
      }
      const blob = await pngResponse.blob();
      const file = new File([blob], entry.file, { type: "image/png" });
      await handleCharacterUpload(file);
      artVersions[entry.id] = entry.artVersion ?? 1;
      writeArtVersions(artVersions);
      seededIds.add(entry.id);
      libraryNames.add(entry.name);
      imported += 1;
      // 逐张记账：中途关页面/导入后续失败，也不会把已经成功的重播一遍
      writeSeedProgress(seededIds, manifest.version);
    } catch (error) {
      // 单张失败不影响其它角色
      console.warn(`内置角色 ${entry.name} 导入失败:`, error);
    }
  }

  const refreshed = await refreshStaleCovers(staleCovers, artVersions);

  writeSeedProgress(seededIds, manifest.version);
  return imported + refreshed;
}

/**
 * 刷新"立绘换过、但本地还是旧图"的内置角色。
 *
 * 只替换头像 blob（`imagePath` 指向的那一份），角色记录里的名字、描述、开场白一概不动——
 * 用户可能已经改过这些，覆盖掉就是事故。
 * 卡片已被用户删掉的：不复活，只记版本，免得每次启动都重试。
 */
async function refreshStaleCovers(
  staleCovers: BuiltinManifest["characters"],
  artVersions: Record<string, number>,
): Promise<number> {
  if (staleCovers.length === 0) return 0;

  const records = (await LocalCharacterRecordOperations.getAllCharacters()) ?? [];
  const byName = new Map<string, (typeof records)[number]>();
  for (const record of records) {
    const name = (record?.data as { data?: { name?: unknown } } | undefined)?.data?.name;
    if (typeof name === "string" && name && !byName.has(name)) byName.set(name, record);
  }

  let refreshed = 0;
  for (const entry of staleCovers) {
    const record = byName.get(entry.name);
    if (!record) {
      // 用户删了这张卡：不复活，记账即可
      artVersions[entry.id] = entry.artVersion ?? 1;
      writeArtVersions(artVersions);
      continue;
    }
    try {
      const response = await fetch(`/builtin-characters/${entry.file}`);
      if (!response.ok) {
        console.warn(`内置角色 ${entry.name} 的卡面刷新失败（资源缺失）: ${entry.file}`);
        continue;
      }
      await setBlob(record.imagePath, await response.blob());
      artVersions[entry.id] = entry.artVersion ?? 1;
      writeArtVersions(artVersions);
      refreshed += 1;
    } catch (error) {
      console.warn(`内置角色 ${entry.name} 的卡面刷新失败:`, error);
    }
  }
  return refreshed;
}
