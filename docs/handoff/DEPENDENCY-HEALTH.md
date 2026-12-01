# 依赖健康 / Dependency Health

> 最后更新：2026-12-01（轮次 26）。数据来自 `pnpm audit --prod --registry=https://registry.npmjs.org`。
>
> ⚠️ 注意：本机默认 registry 是 npmmirror，它**没有审计端点**（`ERR_PNPM_AUDIT_ENDPOINT_NOT_EXISTS`），
> 所以审计必须显式加 `--registry=https://registry.npmjs.org`，否则会误以为"没有漏洞"。

## 1. 先给结论

`pnpm audit` 报 **78 条**（1 critical / 48 high / 22 moderate / 7 low），但**真正会进浏览器产物、
且我们有条件修的很少**。分三类：

| 类别 | 数量级 | 能不能修 | 说明 |
|---|---|---|---|
| **构建期依赖**（不会出现在 `out/` 里） | 大多数 | 需要替换工具链 | 主要来自 `next-pwa@5` 拖进来的 webpack / workbox / rollup / babel 家族 |
| **运行时依赖但已无补丁** | 少数 | 要大版本升级 | 例如 `zod`（见 §3） |
| **误报 / 不进产物** | 少数 | 无需处理 | 例如 `form-data`（见 §2） |

## 2. 已经处理掉的

### `next` 15.2.4 → 15.5.29（React Server Components CVE）

详见 [`SECURITY.md` §1.3](../SECURITY.md)。一句话：CVE-2025-55182 是 CVSS 10.0 的**免认证 RCE**，
我们原先的 15.2.4 受影响。虽然生产是静态导出（没有 RSC 端点）不可利用，但开发服务器是真服务器，
且后续公告要求 ≥15.5.28，所以直接上到 15.5.29。

### `lodash` / `lodash-es` → 4.18.1（overrides）

`react-color` 把 `lodash-es` 带进了**浏览器产物**（已用 `__lodash_hash_undefined__` 特征串在
`out/` 里确认过）。另外 `next-pwa` 的构建链用 `lodash`。

修法是在 `pnpm-workspace.yaml` 里统一覆盖（**pnpm 12 起 `package.json` 的 `pnpm` 字段不再被读取**，
写了也没用，只会得到一条 warning）：

```yaml
overrides:
  lodash: 4.18.1
  lodash-es: 4.18.1
```

效果：重新审计后 `lodash` / `lodash-es` 相关条目归零，且 `react-color` 实际解析到 4.18.1。

### `langchain` 0.3.27 → 0.3.37，`@langchain/core` 0.3.61 → 0.3.80

补丁级升级（同 minor），清掉这两个包自身的 high 级公告以及它们拖进来的部分链条
（`langsmith` / `uuid` / `ws` 等）。升级后 `tsc` / `lint` / `vitest` / `build` 与聊天端到端全部复跑通过。

## 3. 明知有风险但暂不修的

### `zod`（high，`<4.6.6` 受影响）

- 实际安装的是 **zod 3.x**（`@langchain/*` 的 peer 依赖）。
- 公告内容是 "Zod 在校验超大集合时可能耗尽内存"——是 **DoS**，不是 RCE；触发者需要能控制被校验的数据。
- 修复版本是 **4.6.6**，而 3→4 是破坏性升级，`langchain 0.3` 的 peer 依赖要求 3.x。
- **结论**：记录在案，等 `langchain 1.x` 迁移时一并处理。风险等级：可接受。

### `next-pwa@5` 带来的整套构建期工具链

`next-pwa@5.6.0` 已经相当老旧，它拉进来的 `workbox-webpack-plugin` → `webpack@4/5` → `schema-utils` →
`ajv` → `fast-uri`、`rollup-plugin-terser` → `serialize-javascript`、`glob` → `minimatch` 等，
贡献了审计里**大部分 high**。

- 这些都是**构建期**依赖：它们在 `pnpm build` 时跑在 Node 里，**不会出现在 `out/` 中**
  （已用特征串抽查确认 `postcss` / `workbox` 在产物里没有任何实现代码，`sw.js` 是 workbox 生成的运行时，不是 webpack 本身）。
- 真正的修法是**换掉 `next-pwa`**（例如 `@ducanh2912/next-pwa`），这是一次有风险的替换，已记在
  `NEXT-SESSION.md` 的中期清单里，不在本轮动。

### `form-data`（critical）——**误报，不进浏览器**

路径是 `@langchain/openai > openai > @types/node-fetch > form-data`。三个事实：

1. `@types/node-fetch` 是**类型包**，只在编译期存在，不会被 webpack 打进产物；
2. 有漏洞的是 npm 的 `form-data` 包（Node 实现，用 Stream），而产物里出现的
   `Content-Disposition: form-data; name=…` 字串来自**浏览器原生 FormData 的序列化代码**
   （上下文是 `new Blob([...])`），不是那个包；
3. `form-data` 只有在 **Node 环境**调用 openai SDK 上传文件时才会被使用，本项目在浏览器里跑，
   走的是 `fetch` + 浏览器 FormData。

**结论**：不修，但保留记录；如果将来加服务端 Node 代码调用 openai SDK，就要回来重看这条。

## 4. 复查方法

```bash
# 必须显式指定官方 registry，镜像源没有审计端点
pnpm audit --prod --registry=https://registry.npmjs.org

# 看某个包到底是谁带进来的
pnpm why <package>

# 确认某个库是否真的进了浏览器产物（用实现特征串，不要用包名）
grep -r "ZodError" out/ --include=*.js
```

## 5. 待办

- [ ] 迁到 `langchain 1.x`，一并解决 `zod` 与其余 LangChain 链条
- [ ] 评估把 `next-pwa@5` 换成维护中的替代品（可清掉大部分 high）
- [ ] 如果将来引入 Node 侧代码调用 `openai` SDK，重看 `form-data`
