# 发版流程 / Releasing

> 目标：**每次改动都有版本号**，发出去的包能对上号。

## 1. 改版本号（三处，必须一起改）

| 位置 | 改成什么 |
|---|---|
| `package.json` → `version` | 例如 `0.2.1` |
| `lib/version.ts` → `APP_VERSION` | 与上面**完全一致** |
| `android/app/build.gradle` → `versionName` / `versionCode` | `versionName` 同上；`versionCode` **加 1**（Android 不允许重复，也不允许回退） |

漏改 `lib/version.ts` 会被 `lib/__tests__/version.test.ts` 拦下来：

```bash
pnpm test    # 失败信息里会同时给出两个版本号
```

## 2. 写更新日志

在 `CHANGELOG.md` 顶部加一节，写清**改了什么、为什么**。只写"优化了一些细节"这种话
等于没写——半年后自己也看不懂。

## 3. 跑门禁

```bash
npx tsc --noEmit
pnpm lint
pnpm test
pnpm server:test
pnpm build
```

浏览器端回归（可选但推荐，改到交互时必跑）：

```bash
npx serve out -l 3120
NODE_PATH="$TEMP/verify/node_modules" BASE=http://localhost:3120 node scripts/verify-user-journey.mjs
```

## 4. 打 APK

```bash
pnpm build
pnpm android:apk
# 产物: android/app/build/outputs/apk/debug/app-debug.apk
```

## 5. 发 GitHub Release

下载页固定指向这个地址：

```
https://github.com/yichangxue/softlore/releases/latest/download/softlore-debug.apk
```

所以**每次发版必须把 APK 以 `softlore-debug.apk` 这个名字**传到最新 release 上，
下载页就不用改代码。用 API 一次性完成（token 已在 `~/.dsh/github-token.txt`）：

```bash
# 1) 建 release（tag 用 v<版本号>）
curl -X POST https://api.github.com/repos/yichangxue/softlore/releases \
  -H "Authorization: Bearer <token>" \
  -d '{"tag_name":"v0.2.0","name":"v0.2.0","body":"见 CHANGELOG.md"}'

# 2) 传资产（内容类型用 octet-stream，否则浏览器可能直接打开而不是下载）
curl -X POST "<upload_url去掉{?name,label}>?name=softlore-debug.apk" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/octet-stream" \
  --data-binary @android/app/build/outputs/apk/debug/app-debug.apk
```

脚本化版本：`node scripts/publish-release.mjs --tag v0.2.0`（如果存在）。

## 6. 收尾

- 确认 `git tag v<版本> && git push origin --tags`
- 若改了前端：按 `docs/DEPLOYMENT.md` §11 的策略**手动**发布一次（自动部署默认关着）
