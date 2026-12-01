# 打包 Android APK

> 目标：把同一个静态站点装进 Android，方便手机上直接打开，不用每次输网址。
>
> 现状：**能打出来，也能装**。本机实测产物 26.2 MB，`com.softlore.app`，debug 签名，
> v2 签名校验通过，`minSdk 26`（Android 8.0+）。**未做真机/模拟器实测**（本机没有设备）。

## 一条命令

```bash
pnpm build          # 先出静态产物 out/
pnpm android:apk    # Capacitor 同步 → 补回 plugins → Gradle 构建
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`

只想同步不构建：`pnpm android:sync`

## 环境（本机已装好）

| 组件 | 路径 | 版本 |
|---|---|---|
| JDK | `D:\Program_Files2\10_Programming\Java\jdk-21` | 21 |
| Android SDK | `D:\Program_Files2\10_Programming\Android\sdk` | cmdline-tools + platform-tools |
| platforms | 同上 | `android-35`、`android-37.0` |
| build-tools | 同上 | `35.0.0`、`37.0.0` |

> Capacitor 9 的模板要求 `compileSdk 37` / AGP 9.4.1 / Gradle 9.8.2，`platforms;android-37.0`
> 与 `build-tools;37.0.0` 是为它补装的。换机器时按报错补即可。

脚本会自动设置 `JAVA_HOME` / `ANDROID_HOME` / `PATH`，也会读环境变量（若你已设则优先用你的）。

## 装到手机

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

或者把 APK 传到手机手动安装（需要允许"安装未知来源应用"）。

## 两个必须知道的坑

### 1. Capacitor 会删掉我们自己的 `plugins/` 目录

Capacitor 在 sync 时调用 `removePluginFiles()`，把 webDir 下的 `plugins/` 当成
**Cordova 插件目录**整个删掉。本项目的 `out/plugins/`（`plugin-registry.json`、
`dialogue-stats/`）恰好同名 —— 不处理的话 APK 里没有插件目录，
`discoverPlugins()` 返回空列表（不崩，但可选插件功能没了）。

`scripts/build-android.mjs` 在 sync 之后把 `out/plugins` 再拷回
`android/app/src/main/assets/public/plugins`，绕开这个撞名。**APK 里已确认有 6 个插件条目。**

### 2. 路径含非 ASCII 字符时 AGP 会拒绝构建

本仓库路径含中文（`000_蒲博伟_01_个人文件`），AGP 默认报：

```
Your project path contains non-ASCII characters. This will most likely cause the build to fail on Windows.
```

已在 `android/gradle.properties` 里设 `android.overridePathCheck=true` 并加了注释。
**如果哪天把仓库移到纯英文路径，把这一行删掉更稳妥。**

另外老的 `aapt.exe` 读不了中文路径（`Illegal byte sequence`），要在中文路径下 dump APK 信息，
先把 APK 拷到不含中文的目录再执行。

## 上架 / 正式签名（未做）

当前是 **debug** 签名，只适合自己装。要上 Google Play 或长期分发，需要：

1. 生成 keystore：`keytool -genkey -v -keystore softlore.keystore -alias softlore -keyalg RSA -keysize 2048 -validity 10000`
2. 在 `android/app/build.gradle` 里配置 `signingConfigs.release`
3. `.\gradlew.bat assembleRelease`
4. keystore 与口令**绝不能进仓库**

## 与 PWA 的取舍

| | PWA（现在就能用） | APK |
|---|---|---|
| 安装 | 浏览器「添加到主屏幕」 | 装包 |
| 更新 | 刷新即最新 | 需重新打包分发 |
| 需要域名/HTTPS | 需要（TWA 还要 assetlinks） | 不需要，资源都在包里 |
| 体积 | 0 | 26 MB |

日常自用建议先用 PWA；APK 适合"想有个图标、不想每次开浏览器"的场景。
