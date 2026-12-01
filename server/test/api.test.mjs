/**
 * 后端 API 测试（node:test，零依赖）。
 *
 * 起一个真实的子进程服务器（临时数据目录 + 随机端口），走 HTTP 断言语义。
 * 不用 mock：账号、会话、文件落盘这些正是最容易在"看起来对"的地方出错。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "index.mjs");

let child;
let base;
let dataDir;

function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const res = await fetch(`${url}/healthz`);
        if (res.ok) return resolve();
      } catch {
        /* 还没起来 */
      }
      if (Date.now() > deadline) return reject(new Error("server did not start"));
      setTimeout(tick, 150);
    };
    tick();
  });
}

const json = (method, path, body, token) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "softlore-server-test-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  await waitForHealth(base);
});

after(() => {
  child?.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("auth", () => {
  it("注册后返回 token，并可用它取到身份", async () => {
    const res = await json("POST", "/api/register", { username: "alice", password: "hunter2" });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.username, "alice");
    assert.ok(body.token);

    const me = await json("GET", "/api/me", undefined, body.token);
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), { username: "alice" });
  });

/*
   * `.` 和 `..` 在文件系统里不是名字，是"当前目录/上级目录"，
   * 而用户名会被拿去做目录名（data/users/<name>/）。旧规则 `[A-Za-z0-9_.-]{2,32}`
   * 恰好放行了这两个值，等于留了个路径穿越的口子。
   */
  it("用户名不能是 . 或 ..", async () => {
    for (const bad of [".", ".."]) {
      const res = await json("POST", "/api/register", { username: bad, password: "hunter2" });
      assert.ok(res.status >= 400 && res.status < 500, `${bad} 应被拒绝，实际 ${res.status}`);
    }
  });

  it("重复注册返回 409", async () => {
    const res = await json("POST", "/api/register", { username: "alice", password: "hunter2" });
    assert.equal(res.status, 409);
  });

  it("口令错误返回 401，且不泄露用户是否存在", async () => {
    const wrongPassword = await json("POST", "/api/login", { username: "alice", password: "nope" });
    const noSuchUser = await json("POST", "/api/login", { username: "nobody", password: "nope" });
    assert.equal(wrongPassword.status, 401);
    assert.equal(noSuchUser.status, 401);
    assert.deepEqual(await wrongPassword.json(), await noSuchUser.json());
  });

  it("已注册用户能正常登录", async () => {
    const res = await json("POST", "/api/login", { username: "alice", password: "hunter2" });
    assert.equal(res.status, 200);
    assert.ok((await res.json()).token);
  });

  it("没有 token 访问受保护资源返回 401", async () => {
    const res = await json("GET", "/api/collections/characters_record");
    assert.equal(res.status, 401);
  });

  it("退出登录后 token 立即失效", async () => {
    const login = await json("POST", "/api/login", { username: "alice", password: "hunter2" });
    const { token } = await login.json();

    const logout = await fetch(`${base}/api/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logout.status, 204);

    const me = await json("GET", "/api/me", undefined, token);
    assert.equal(me.status, 401);
  });

  it("用户名与口令有格式校验", async () => {
    assert.equal((await json("POST", "/api/register", { username: "a", password: "hunter2" })).status, 400);
    assert.equal((await json("POST", "/api/register", { username: "bob", password: "123" })).status, 400);
    assert.equal((await json("POST", "/api/register", { username: "bob!", password: "hunter2" })).status, 400);
  });
});

describe("collections", () => {
  let token;

  before(async () => {
    const res = await json("POST", "/api/register", { username: "bob", password: "hunter2" });
    token = (await res.json()).token;
  });

  it("空集合返回空数组", async () => {
    const res = await json("GET", "/api/collections/characters_record", undefined, token);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { rows: [] });
  });

  it("写入后能原样读回", async () => {
    const rows = [{ id: "char_1", data: { data: { name: "小夜" } } }];
    const put = await json("PUT", "/api/collections/characters_record", { rows }, token);
    assert.equal(put.status, 204);

    const get = await json("GET", "/api/collections/characters_record", undefined, token);
    assert.deepEqual(await get.json(), { rows });
  });

  it("写入是整体覆盖", async () => {
    await json("PUT", "/api/collections/world_book", { rows: [{ a: 1 }, { b: 2 }] }, token);
    await json("PUT", "/api/collections/world_book", { rows: [{ c: 3 }] }, token);
    const res = await json("GET", "/api/collections/world_book", undefined, token);
    assert.deepEqual(await res.json(), { rows: [{ c: 3 }] });
  });

  it("未知集合返回 404", async () => {
    const res = await json("GET", "/api/collections/not_a_collection", undefined, token);
    assert.equal(res.status, 404);
  });

  it("用户之间数据隔离", async () => {
    const carol = await json("POST", "/api/register", { username: "carol", password: "hunter2" });
    const carolToken = (await carol.json()).token;

    const res = await json("GET", "/api/collections/characters_record", undefined, carolToken);
    assert.deepEqual(await res.json(), { rows: [] });
  });
});

describe("blobs", () => {
  let token;

  before(async () => {
    const res = await json("POST", "/api/register", { username: "dave", password: "hunter2" });
    token = (await res.json()).token;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it("上传 / 下载 / 列举 / 删除", async () => {
    const put = await fetch(`${base}/api/blobs/avatar-1.png`, {
      method: "PUT",
      headers: auth(),
      body: Buffer.from("fake-png"),
    });
    assert.equal(put.status, 204);

    const get = await fetch(`${base}/api/blobs/avatar-1.png`, { headers: auth() });
    assert.equal(get.status, 200);
    assert.equal(await get.text(), "fake-png");

    const list = await fetch(`${base}/api/blobs`, { headers: auth() });
    assert.deepEqual((await list.json()).keys, ["avatar-1.png"]);

    const del = await fetch(`${base}/api/blobs/avatar-1.png`, { method: "DELETE", headers: auth() });
    assert.equal(del.status, 204);

    const after = await fetch(`${base}/api/blobs/avatar-1.png`, { headers: auth() });
    assert.equal(after.status, 404);
  });

  it("拒绝路径穿越式的 key", async () => {
    const res = await fetch(`${base}/api/blobs/..%2F..%2Fusers.json`, { method: "PUT", headers: auth(), body: "x" });
    assert.ok([400, 404].includes(res.status), `expected 400/404, got ${res.status}`);
  });
});
describe("rate limiting", () => {
  // 单独起一个「严格限速」的实例，免得影响上面那些用例
  let limited;
  let limitedBase;
  let limitedDataDir;

  before(async () => {
    limitedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "softlore-rate-test-"));
    const port = 20000 + Math.floor(Math.random() * 20000);
    limitedBase = `http://127.0.0.1:${port}`;
    limited = spawn(process.execPath, [SERVER], {
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: limitedDataDir,
        LOGIN_MAX_FAILURES: "2",
        LOGIN_WINDOW_MS: "60000",
        REGISTER_MAX: "2",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    limited.stderr.on("data", (chunk) => process.stderr.write(chunk));
    await waitForHealth(limitedBase);
  });

  after(() => {
    limited?.kill();
    fs.rmSync(limitedDataDir, { recursive: true, force: true });
  });

  const post = (path, body) =>
    fetch(`${limitedBase}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("连续登录失败达到上限后返回 429 并带 Retry-After", async () => {
    await post("/api/register", { username: "victim", password: "hunter2" });

    const first = await post("/api/login", { username: "victim", password: "wrong" });
    const second = await post("/api/login", { username: "victim", password: "wrong" });
    assert.equal(first.status, 401);
    assert.equal(second.status, 401);

    const third = await post("/api/login", { username: "victim", password: "wrong" });
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get("retry-after")) > 0);
  });

  it("被限流期间即使口令正确也拒绝（不给爆破窗口留机会）", async () => {
    const res = await post("/api/login", { username: "victim", password: "hunter2" });
    assert.equal(res.status, 429);
  });

  it("注册次数达到上限后返回 429", async () => {
    // 前面已经注册过 1 个（victim），REGISTER_MAX=2
    const second = await post("/api/register", { username: "second", password: "hunter2" });
    assert.equal(second.status, 201);

    const third = await post("/api/register", { username: "third", password: "hunter2" });
    assert.equal(third.status, 429);
  });
});