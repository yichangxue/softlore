import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./styles/theme-legacy.css";
import "./styles/local-fonts.css";
import "./styles/fonts.css";
import MainLayout from "@/components/MainLayout";
import { LanguageProvider } from "@/app/i18n/LanguageProvider";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { SoundProvider } from "@/contexts/SoundContext";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import { Analytics } from "@vercel/analytics/react";
import { Toaster } from "react-hot-toast";

/**
 * react-hot-toast 的全局外观：跟着主题变量走。
 * 这个 Toaster 之前一直没挂载过，编辑器里的 toast.success/error 其实都不显示，
 * 这里补上一个，顺便把配色接进 --surface / --text / --border。
 */
const TOAST_OPTIONS = {
  duration: 3500,
  style: {
    background: "var(--surface)",
    color: "var(--text)",
    border: "1px solid var(--border)",
    borderRadius: "1rem",
    boxShadow: "var(--shadow-lg)",
    fontSize: "0.875rem",
    padding: "0.75rem 1rem",
  },
  success: { iconTheme: { primary: "var(--success)", secondary: "var(--surface)" } },
  error: { iconTheme: { primary: "var(--danger)", secondary: "var(--surface)" } },
  loading: { iconTheme: { primary: "var(--accent-2-strong)", secondary: "var(--surface)" } },
};

/**
 * 首屏防闪烁：在 <body> 最开始同步跑一遍，把 data-theme 定下来。
 * 默认浅色（二次元浅色是主推外观），只有用户显式选过 system 才跟随系统。
 * 这段脚本必须内联、必须早于任何绘制，所以不用 useEffect。
 *
 * ⚠ 这里的主题名列表是 contexts/ThemeContext.tsx 里 THEME_MODES 的副本：
 *   内联脚本不能 import，新增主题时两处都要改，否则新主题在首屏会被打回 light。
 */
const THEME_BOOT_SCRIPT = `
(function(){try{
  var key="softlore_theme";
  var names=["light","sakura","neutral","mint","dark"];
  var mode=localStorage.getItem(key);
  if(names.indexOf(mode)<0&&mode!=="system"){mode="light";}
  var theme=mode;
  if(mode==="system"){
    theme=(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches)?"dark":"light";
  }
  var root=document.documentElement;
  root.setAttribute("data-theme",theme);
  root.style.colorScheme=(theme==="dark")?"dark":"light";
}catch(e){
  document.documentElement.setAttribute("data-theme","neutral");
}})();
`;

// Define viewport configuration
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fdf8fb" },
    { media: "(prefers-color-scheme: dark)", color: "#171423" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"),
  title: "Softlore - Interactive Storytelling Platform",
  description: "Softlore is an innovative interactive storytelling platform that brings your stories to life. Create, share, and experience unique narratives in a fantasy-themed environment.",
  keywords: "interactive storytelling, narrative platform, fantasy stories, creative writing, story creation",
  authors: [{ name: "Softlore Team" }],
  manifest: "/manifest.json",
  openGraph: {
    title: "Softlore - Interactive Storytelling Platform",
    description: "Create and experience unique interactive stories in a fantasy-themed environment",
    type: "website",
    locale: "en_US",
    alternateLocale: "zh_CN",
    siteName: "Softlore",
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Softlore - Interactive Storytelling Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Softlore - Interactive Storytelling Platform",
    description: "Create and experience unique interactive stories in a fantasy-themed environment",
    images: ["/og-image.jpg"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  icons: {
    icon: [
      { url: "/icon.ico", sizes: "any" },
      { url: "/icon.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/icon.png", sizes: "180x180", type: "image/png" },
      { url: "/icon.png", sizes: "152x152", type: "image/png" },
      { url: "/icon.png", sizes: "120x120", type: "image/png" },
    ],
    shortcut: { url: "/icon.ico" },
    other: [
      {
        rel: "mask-icon",
        url: "/icon.png",
      },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Softlore",
  },
};

export default function RootLayout({
  children,
}: { children: React.ReactNode }) {
  return (
    <html lang="zh" className="h-full" data-theme="neutral" suppressHydrationWarning>
      <body className="h-full bg-[var(--page-bg)] text-[var(--text)]">
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <GoogleAnalytics />
        <ThemeProvider>
          <SoundProvider>
            <LanguageProvider>
              <MainLayout>{children}</MainLayout>
            </LanguageProvider>
          </SoundProvider>
        </ThemeProvider>
        <Toaster position="top-center" toastOptions={TOAST_OPTIONS} />
        {/* Vercel Analytics only works when deployed on Vercel; enable it
            explicitly so self-hosted deployments do not emit 404s. */}
        {process.env.NEXT_PUBLIC_VERCEL_ANALYTICS === "enabled" && <Analytics />}
      </body>
    </html>
  );
}

