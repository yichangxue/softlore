import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION } from "../version";

/**
 * 版本号只有一个来源（package.json），`lib/version.ts` 是它在浏览器里的副本。
 * 两者不一致就说明有人改了一处忘了另一处——直接测试失败，别等到发布才发现。
 */
describe("版本号一致性", () => {
  it("lib/version.ts 与 package.json 的 version 相同", () => {
    const pkgPath = path.resolve(__dirname, "../../package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });

  it("版本号是合法的 semver（MAJOR.MINOR.PATCH）", () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });
});
