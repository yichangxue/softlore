"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useLanguage } from "../app/i18n";
import UserTour from "@/components/UserTour";
import { useTour } from "@/hooks/useTour";

/**
 * Main content component for the home page
 * Renders the landing page with animations and interactive elements
 *
 * 视觉说明：
 * - 背景用 CSS 渐变打底，樱花图只是叠在上面的一层；图片缺失时自动退化成纯渐变。
 * - 所有颜色走主题变量，浅色 / 深色共用一套结构。
 *
 * @returns {JSX.Element} The rendered home page content
 */
export default function HomeContent() {
  const { t, fontClass, serifFontClass } = useLanguage();
  const [mounted, setMounted] = useState(false);
  const [imagesLoaded, setImagesLoaded] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const { isTourVisible, currentTourSteps, completeTour, skipTour } = useTour();

  useEffect(() => {
    setMounted(true);
    const sakuraImg = new Image();

    sakuraImg.src = "/background_sakura.png";

    // 图片不存在时 onerror 也会走到这里，页面直接退化成 CSS 渐变，不会卡在空白
    Promise.all([
      new Promise((resolve) => { sakuraImg.onload = resolve; sakuraImg.onerror = resolve; }),
    ]).then(() => {
      setImagesLoaded(true);
    });
  }, []);

  if (!mounted) return null;

  return (
    <div className="flex flex-col items-center justify-center h-full login-fantasy-bg relative">
      {/* 樱花背景层：图不在也有渐变兜底 */}
      <div
        className={`absolute inset-0 z-0 transition-opacity duration-700 ${imagesLoaded ? "opacity-40" : "opacity-0"}`}
        style={{
          backgroundImage: "url('/background_sakura.png')",
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
          mixBlendMode: "multiply",
        }}
      />

      {/* 柔光球：粉 → 紫，纯 CSS，不依赖素材 */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <div className="absolute -top-24 left-[8%] h-72 w-72 rounded-full bg-[var(--accent)] opacity-25 blur-3xl" />
        <div className="absolute top-1/3 right-[6%] h-80 w-80 rounded-full bg-[var(--accent-2)] opacity-20 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-[var(--accent-3)] opacity-20 blur-3xl" />
      </div>

      {/* 飘落花瓣：纯 CSS 小点，轻量且不依赖图片 */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {[
          { left: "12%", top: "18%", size: 7, delay: 0 },
          { left: "24%", top: "62%", size: 5, delay: 1.4 },
          { left: "68%", top: "24%", size: 6, delay: 0.8 },
          { left: "82%", top: "58%", size: 4, delay: 2.1 },
          { left: "46%", top: "12%", size: 5, delay: 1.1 },
          { left: "90%", top: "36%", size: 6, delay: 2.6 },
        ].map((petal, index) => (
          <span
            key={index}
            className="absolute rounded-full bg-[var(--accent)] opacity-40 animate-pulse-slow"
            style={{
              left: petal.left,
              top: petal.top,
              width: petal.size,
              height: petal.size,
              animationDelay: `${petal.delay}s`,
            }}
          />
        ))}
      </div>

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease: "easeOut" }}
        className="relative z-20 mx-4 w-full max-w-xl"
      >
        <div className="sl-panel relative overflow-hidden px-6 py-10 sm:px-10 sm:py-12 text-center">
          {/* 顶部一层粉紫渐变高光 */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[var(--accent-soft)] to-transparent" />

          {/* 品牌标：素材缺失时这块渐变圆角就是 logo，缺图也不难看 */}
          <div className="relative mx-auto mb-6 flex h-20 w-20 items-center justify-center">
            <span className="absolute inset-0 rounded-3xl bg-gradient-to-br from-[var(--accent)] via-[var(--accent-2)] to-[var(--accent-3)] opacity-90 blur-[1px]" />
            <span className="absolute inset-0 rounded-3xl bg-gradient-to-br from-[var(--accent)] via-[var(--accent-2)] to-[var(--accent-3)] opacity-80" />
            {logoBroken ? (
              <span className="relative text-2xl font-cinzel font-bold text-white drop-shadow">S</span>
            ) : (
              <img
                src="/logo-softlore.png"
                alt="Softlore"
                width={80}
                height={80}
                className="relative h-16 w-16 object-contain drop-shadow"
                onError={() => setLogoBroken(true)}
              />
            )}
          </div>

          <h1 className="sl-grad-text font-cinzel text-4xl sm:text-5xl font-bold mb-4 tracking-wide">
            Softlore
          </h1>

          <p
            className={`text-base sm:text-lg mb-10 tracking-wide text-[var(--text-muted)] ${serifFontClass}`}
          >
            {t("homePage.slogan")}
          </p>

          <div className="flex flex-col md:flex-row gap-4 justify-center items-center">
            <Link href="/character-cards">
              <motion.div
                className={`sl-btn sl-btn-accent px-7 py-2.5 text-sm tracking-wide ${fontClass}`}
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.98 }}
                transition={{ type: "spring", stiffness: 400, damping: 18 }}
              >
                {t("homePage.immediatelyStart")}
              </motion.div>
            </Link>
          </div>
        </div>
      </motion.div>

      <UserTour
        steps={currentTourSteps}
        isVisible={isTourVisible}
        onComplete={completeTour}
        onSkip={skipTour}
      />
    </div>
  );
}
