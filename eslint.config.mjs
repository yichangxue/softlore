import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import next from "@next/eslint-plugin-next";

export default [
  {
    // `next lint` is deprecated and removed in Next 16, so linting runs through
    // the ESLint CLI. That means ignores have to be spelled out: a bare
    // `eslint .` would otherwise lint the static export in out/ (minified
    // service worker included) and report thousands of style errors.
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "dist/**",
      "pwa-dist/**",
      "coverage/**",
      "public/sw.js",
      "public/workbox-*.js",
      "public/plugins/**/main.js",
      "next-env.d.ts",
      // Capacitor 生成的原生工程：里面既有 Java/Kotlin，也有 cap sync 复制进去的
      // 压缩版静态产物（android/app/src/main/assets/public）。我们的 lint 规则管不到，
      // 也不该管。
      "android/**",
      // Electron 桌面端：node_modules 是它自己的依赖树（和根的不是同一套），
      // dist/ 里还嵌着 win-unpacked/resources/webroot（就是我们 out/ 的拷贝）。
      // 不忽略的话 `eslint .` 会去 lint 压缩过的构建产物。
      "desktop/node_modules/**",
      "desktop/dist/**",
      "desktop/webroot/**",
      "desktop/artifacts*/**",
    ],
  },
  {
    files: ["**/*.{js,jsx,ts,tsx}"],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        ecmaVersion: 2020,
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
      "@next/next": next,
    },
    rules: {
      "semi": ["error", "always"],
      "quotes": ["error", "double"],
      "indent": ["error", 2],
      "comma-dangle": ["error", "always-multiline"],
      "object-curly-spacing": ["error", "always"],
      "no-multiple-empty-lines": ["error", { "max": 1 }],
      "eol-last": ["error", "always"],
    },
  },
];
