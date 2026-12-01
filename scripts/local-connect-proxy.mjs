#!/usr/bin/env node
/**
 * 一个只为解决"某个域名被针对性阻断"而存在的最小 CONNECT 代理。
 *
 * 背景：这台机器上 `api.vercel.com` 解析到 76.76.21.21，该 IP 不通；但同域名的
 * 其它 anycast IP（以及 vercel.com 的 CDN IP）是通的。系统 hosts 需要管理员权限改不了，
 * 于是起一个本地代理，把这个域名重定向到可用 IP，其余域名原样透传。
 *
 * 用法：
 *   node scripts/local-connect-proxy.mjs --port 8899
 *   然后让工具走代理：HTTPS_PROXY=http://127.0.0.1:8899 <命令>
 *
 * 注意：**只在当前会话用**，不要设成系统代理。它不做任何鉴权，只监听 127.0.0.1。
 */
import net from "node:net";
import dns from "node:dns";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "8899" },
    verbose: { type: "boolean", default: false },
  },
});

/** 需要重定向的域名 → 候选 IP 列表（按顺序尝试）。 */
const OVERRIDES = {
  "api.vercel.com": ["64.239.123.1", "64.239.123.193"],
};

const quiet = !values.verbose;

function log(...args) {
  if (!quiet) console.log("[proxy]", ...args);
}

/** 把 hostname 解析成 IP：命中覆盖表就用覆盖值，否则走真实 DNS。 */
async function resolveTarget(hostname) {
  const override = OVERRIDES[hostname];
  if (override && override.length > 0) {
    // 轮换使用，避免单个 IP 波动
    const ip = override[Math.floor(Math.random() * override.length)];
    log(`override ${hostname} -> ${ip}`);
    return ip;
  }
  const { address } = await dns.promises.lookup(hostname, { family: 4 });
  return address;
}

const server = net.createServer((client, req) => {
  client.on("error", () => {});
  client.once("data", async (chunk) => {
    const header = chunk.toString("utf8");
    const firstLine = header.split("\r\n")[0] || "";
    const [method, target] = firstLine.split(" ");

    if (method !== "CONNECT") {
      // 只处理 CONNECT；普通请求一律拒绝（我们只用它做 TLS 隧道）
      client.end("HTTP/1.1 405 Method Not Allowed\r\n\r\n");
      return;
    }

    const [hostname, portRaw] = target.split(":");
    const port = Number(portRaw || 443);

    let upstream;
    try {
      const ip = await resolveTarget(hostname);
      upstream = net.connect(port, ip, () => {
        log(`tunnel ${hostname}:${port} -> ${ip}`);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.pipe(client);
        client.pipe(upstream);
      });
    } catch (error) {
      log(`fail ${hostname}: ${error.message}`);
      client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      return;
    }

    upstream.on("error", () => client.end());
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
  });
});

const port = Number(values.port);
server.listen(port, "127.0.0.1", () => {
  console.log(`本地 CONNECT 代理已启动：http://127.0.0.1:${port}`);
  console.log("重定向：", Object.keys(OVERRIDES).join(", "));
  console.log(`\n用法：HTTPS_PROXY=http://127.0.0.1:${port} <命令>\n`);
});
