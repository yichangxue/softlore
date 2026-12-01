/**
 * 文件即数据库（file-backed store）。
 *
 * 为什么不用 SQLite / Postgres：
 *  - 主人要"方便获取聊天文本、别丢数据"，**纯文本文件**是最方便的一种——出问题时不用装任何
 *    工具就能打开看、直接拷走备份；
 *  - 自用规模（几个用户、几十个角色）完全不需要数据库；
 *  - 零原生依赖 → Docker 镜像小、不需要编译工具链、不会因为 node 版本升级炸掉。
 *
 * 布局：
 *   DATA_DIR/users.json                       { username: { salt, hash, createdAt } }
 *   DATA_DIR/sessions.json                    { tokenHash: { username, expiresAt } }
 *   DATA_DIR/u-<username>/collections/<名>.json   整个集合的数组
 *   DATA_DIR/u-<username>/blobs/<key>             头像等二进制
 *
 * 所有写入走"临时文件 + rename"，避免半截文件。
 */
import fs from "node:fs";
import path from "node:path";

const COLLECTION_NAMES = new Set([
  "characters_record",
  "character_dialogues",
  "world_book",
  "regex_scripts",
  "preset_data",
  "agent_conversations",
  "memory_entries",
  "memory_embeddings",
]);

export class FileStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // ---------- 底层读写 ----------
  #readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return fallback;
      throw error;
    }
  }

  #writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
    fs.renameSync(tmp, file);
  }

  #userDir(username) {
    return path.join(this.dataDir, `u-${username}`);
  }

  // ---------- 用户 ----------
  get usersFile() {
    return path.join(this.dataDir, "users.json");
  }

  findUser(username) {
    const users = this.#readJson(this.usersFile, {});
    return users[username] ?? null;
  }

  createUser(username, { salt, hash }) {
    const users = this.#readJson(this.usersFile, {});
    users[username] = { salt, hash, createdAt: new Date().toISOString() };
    this.#writeJson(this.usersFile, users);
  }

  // ---------- 会话 ----------
  get sessionsFile() {
    return path.join(this.dataDir, "sessions.json");
  }

  saveSession(tokenHash, username, expiresAt) {
    const sessions = this.#readJson(this.sessionsFile, {});
    sessions[tokenHash] = { username, expiresAt };
    this.#writeJson(this.sessionsFile, sessions);
  }

  findSession(tokenHash) {
    const sessions = this.#readJson(this.sessionsFile, {});
    const session = sessions[tokenHash];
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() < Date.now()) return null;
    return session;
  }

  deleteSession(tokenHash) {
    const sessions = this.#readJson(this.sessionsFile, {});
    if (!(tokenHash in sessions)) return;
    delete sessions[tokenHash];
    this.#writeJson(this.sessionsFile, sessions);
  }

  // ---------- 集合 ----------
  #collectionFile(username, name) {
    if (!COLLECTION_NAMES.has(name)) {
      const error = new Error(`unknown collection: ${name}`);
      error.statusCode = 404;
      throw error;
    }
    return path.join(this.#userDir(username), "collections", `${name}.json`);
  }

  readCollection(username, name) {
    return this.#readJson(this.#collectionFile(username, name), []);
  }

  writeCollection(username, name, rows) {
    if (!Array.isArray(rows)) {
      const error = new Error("rows must be an array");
      error.statusCode = 400;
      throw error;
    }
    this.#writeJson(this.#collectionFile(username, name), rows);
  }

  // ---------- Blob ----------
  #blobDir(username) {
    return path.join(this.#userDir(username), "blobs");
  }

  static sanitizeBlobKey(key) {
    // 只允许一层安全文件名，挡住 ../ 之类的路径穿越。
    // `.` 也要挡：它是"当前目录"本身，拿它拼路径等于指向 blobs 目录，
    // 写/读都会落到意料之外的地方（旧的检查只排除了 `..`）。
    if (
      typeof key !== "string" ||
      !/^[A-Za-z0-9._-]{1,120}$/.test(key) ||
      key.includes("..") ||
      key === "."
    ) {
      const error = new Error("invalid blob key");
      error.statusCode = 400;
      throw error;
    }
    return key;
  }

  listBlobs(username) {
    try {
      return fs.readdirSync(this.#blobDir(username)).sort();
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  readBlob(username, key) {
    FileStore.sanitizeBlobKey(key);
    const file = path.join(this.#blobDir(username), key);
    try {
      return fs.readFileSync(file);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  writeBlob(username, key, buffer) {
    FileStore.sanitizeBlobKey(key);
    const dir = this.#blobDir(username);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, key);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, file);
  }

  deleteBlob(username, key) {
    FileStore.sanitizeBlobKey(key);
    try {
      fs.unlinkSync(path.join(this.#blobDir(username), key));
      return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }
}

export { COLLECTION_NAMES };
