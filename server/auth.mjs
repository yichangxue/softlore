/**
 * 口令哈希与会话令牌。
 *
 * - 口令用 scrypt（Node 内置），每个用户独立 salt；不做"自创加密"，也不上线明文。
 * - 会话令牌是 32 字节随机数，**只把它的 sha256 存到磁盘**：即使 data 目录泄露，
 *   也拿不到可用令牌。
 *
 * 注意：主人明确说"聊天记录无须加密"，那是对**业务数据**的要求（要方便读取/导出），
 * 跟"口令不能明文存"是两件事，这里没有矛盾。
 */
import crypto from "node:crypto";

const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password, { salt, hash }) {
  const candidate = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hash, "hex");
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function createSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function sessionExpiry() {
  return new Date(Date.now() + SESSION_TTL_MS).toISOString();
}

/**
 * 用户名规则：2–32 位，只允许字母数字和 `_ . -`。
 *
 * 但要额外挡掉 `.` 和 `..`：它们在文件系统里是"当前目录/上级目录"，
 * 而用户名会被拿去做目录名（`data/users/<name>/`）。放行 `..` 等于给了路径穿越的口子。
 * 旧的字符类 `[A-Za-z0-9_.-]{2,32}` 恰好允许这两个值。
 */
export function isValidUsername(username) {
  if (typeof username !== "string") return false;
  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(username)) return false;
  if (username === "." || username === "..") return false;
  return true;
}

export function isValidPassword(password) {
  return typeof password === "string" && password.length >= 6 && password.length <= 200;
}
