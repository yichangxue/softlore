#!/usr/bin/env node
/**
 * 一条命令打出 Android APK：`pnpm android:apk`
 *
 * 为什么需要这个脚本，而不是直接 `npx cap sync && gradlew assembleDebug`：
 *
 * Capacitor 在 sync 时会调用 `removePluginFiles()`，把 webDir 下的 `plugins/` 目录
 * 当成 **Cordova 插件目录**整个删掉。而本站自己的 `out/plugins/`（`plugin-registry.json`、
 * `dialogue-stats/`）恰好同名 —— 结果打出来的 APK 里没有插件目录，应用启动时
 * `discoverPlugins()` 只能返回空列表（不崩，但功能没了）。
 *
 * 所以：sync 之后必须把 `out/plugins` 再拷回 `assets/public/plugins`。
 *
 * 另外机器路径含中文时 AGP 会拒绝构建，`android/gradle.properties` 里已按官方开关
 * 关掉该检查（`android.overridePathCheck=true`）。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "out");
const ANDROID = path.join(ROOT, "android");
const ASSETS = path.join(ANDROID, "app", "src", "main", "assets", "public");
const isWindows = process.platform === "win32";

const ANDROID_SDK = process.env.ANDROID_HOME || "D:\\Program_Files2\\10_Programming\\Android\\sdk";
const JAVA_HOME = process.env.JAVA_HOME || "D:\\Program_Files2\\10_Programming\\Java\\jdk-21";

function run(command, args, options = {}) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: options.cwd || ROOT,
    stdio: "inherit",
    shell: isWindows && !command.endsWith(".exe"),
    env: { ...process.env, ...options.env },
  });
  if (result.status !== 0) {
    console.error(`\n❌ 失败（exit ${result.status}）：${command} ${args.join(" ")}`);
    process.exit(result.status ?? 1);
  }
}

// 1) 静态产物必须是最新的：APK 里装的是 out/ 的副本
if (!fs.existsSync(path.join(OUT, "index.html"))) {
  console.error("❌ out/index.html 不存在。先运行 `pnpm build`。");
  process.exit(1);
}

// 2) Capacitor 同步（这一步会删掉 out/plugins 的副本）
run("npx", ["cap", "sync", "android"]);

// 3) 把本站自己的 plugins 目录补回去
const sourcePlugins = path.join(OUT, "plugins");
const targetPlugins = path.join(ASSETS, "plugins");
if (fs.existsSync(sourcePlugins)) {
  fs.rmSync(targetPlugins, { recursive: true, force: true });
  fs.cpSync(sourcePlugins, targetPlugins, { recursive: true });
  const count = fs.readdirSync(targetPlugins).length;
  console.log(`\n✔ 已补回 out/plugins → assets/public/plugins（${count} 项）`);
} else {
  console.log("\nℹ out/plugins 不存在（没有启用任何插件），跳过补回");
}

// 4) Gradle 构建（--sync-only 时到此为止）
if (process.argv.includes("--sync-only")) {
  console.log("\\n✔ 已同步（--sync-only，跳过 Gradle）");
  process.exit(0);
}

run(isWindows ? "gradlew.bat" : "./gradlew", ["assembleDebug"], {
  cwd: ANDROID,
  env: {
    JAVA_HOME,
    ANDROID_HOME: ANDROID_SDK,
    ANDROID_SDK_ROOT: ANDROID_SDK,
    PATH: `${path.join(JAVA_HOME, "bin")}${path.delimiter}${path.join(ANDROID_SDK, "platform-tools")}${path.delimiter}${process.env.PATH}`,
  },
});

// 5) 报告产物
const apk = path.join(ANDROID, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
if (!fs.existsSync(apk)) {
  console.error("❌ 构建声称成功，但没找到 APK");
  process.exit(1);
}
const size = fs.statSync(apk).size;
console.log(`\n🎉 APK: ${apk}`);
console.log(`   大小: ${(size / 1024 / 1024).toFixed(1)} MB`);
