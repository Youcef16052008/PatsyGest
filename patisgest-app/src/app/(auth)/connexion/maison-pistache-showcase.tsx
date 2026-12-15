"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLocale } from "@/components/locale-provider";

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

function subscribeAmbientVideoPreference(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const wideQuery = window.matchMedia("(min-width: 900px)");
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  wideQuery.addEventListener("change", callback);
  motionQuery.addEventListener("change", callback);
  return () => {
    wideQuery.removeEventListener("change", callback);
    motionQuery.removeEventListener("change", callback);
  };
}

function getAmbientVideoSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  // Avoid downloading ambient video on mobile/tablet viewports (Algerian 4G optimization).
  if (!window.matchMedia("(min-width: 900px)").matches) return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType && ["slow-2g", "2g", "3g"].includes(conn.effectiveType)) return false;
  return true;
}

const getAmbientVideoServerSnapshot = () => false;

export default function MaisonPistacheShowcase() {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const enableVideo = useSyncExternalStore(
    subscribeAmbientVideoPreference,
    getAmbientVideoSnapshot,
    getAmbientVideoServerSnapshot,
  );

  useEffect(() => {
    if (!enableVideo) return;
    const video = videoRef.current;
    if (!video) return;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        // Autoplay blocked by browser policy; WebP poster frame stays visible.
      });
    }
  }, [enableVideo]);

  return (
    <aside
      className="mp-showcase"
      aria-label={isAr ? "تقديم دار الفستق" : isEn ? "Maison Pistache Showcase" : "Présentation Maison Pistache"}
    >
      <div className="mp-video-layer" aria-hidden="true">
        {enableVideo ? (
          <video
            ref={videoRef}
            className="mp-hero-video"
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            poster="/maison-pistache/atelier-bakes-poster.webp"
          >
            <source src="/maison-pistache/atelier-bakes-10s.webm" type="video/webm" />
            <source src="/maison-pistache/atelier-bakes-10s.mp4" type="video/mp4" />
          </video>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src="/maison-pistache/atelier-bakes-poster.webp"
            alt=""
            className="mp-hero-video"
            decoding="async"
            fetchPriority="high"
          />
        )}
        <div className="mp-hero-scrim" />
      </div>

      <div className="mp-showcase-inner">
        <footer className="mp-showcase-footer">
          <h2 className="mp-showcase-headline">
            {isAr
              ? "حرفية الحلويات، بإدارة دقيقة ومتكاملة."
              : isEn
                ? "Artisan pastry craft, run with precision."
                : "L’artisanat pâtissier, piloté avec précision."}
          </h2>

          <p className="mp-showcase-sub">
            {isAr
              ? "البطاقات التقنية، تكاليف المواد، طلبيات الكيك وكاشير البيع متزامنة بين المخبر والمحلات."
              : isEn
                ? "Technical recipes, ingredient costing, custom cake orders, and counter POS synced between kitchen lab and retail shops."
                : "Fiches techniques, coûts matières, commandes sur-mesure et caisse comptoir synchronisés entre laboratoire et boutiques."}
          </p>
        </footer>
      </div>
    </aside>
  );
}
