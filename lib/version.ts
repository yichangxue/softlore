/**
 * 应用版本号——**单一来源**。
 *
 * 为什么需要这个文件：版本号散落在 package.json、Android 的 versionName、
 * 下载页文案里，改一处漏一处是常态。这里集中一份，并用
 * `lib/__tests__/version.test.ts` 断言它与 package.json 一致，
 * 漏改会在 `pnpm test` 里直接失败。
 *
 * 发版流程见 `docs/RELEASING.md`。
 */
export const APP_VERSION = "0.11.1";

/** 语义化版本，用于展示，例如 "Softlore v0.2.0"。 */
export const APP_VERSION_LABEL = `Softlore v${APP_VERSION}`;
