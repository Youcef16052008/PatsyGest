"use client";

import { useEffect, useRef } from "react";

export default function MaisonPistacheShowcase() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => {
      if (motion.matches) video.pause();
      else void video.play().catch(() => { /* Poster remains visible if autoplay is blocked. */ });
    };
    syncMotion();
    motion.addEventListener("change", syncMotion);
    return () => motion.removeEventListener("change", syncMotion);
  }, []);

  return <aside className="mp-showcase" aria-label="Présentation Maison Pistache">
    <div className="mp-video-layer" aria-hidden="true"><video ref={videoRef} className="mp-hero-video" loop muted playsInline preload="metadata" poster="/maison-pistache/atelier-bakes-poster.jpg"><source src="/maison-pistache/atelier-bakes-10s.webm" type="video/webm" /><source src="/maison-pistache/atelier-bakes-10s.mp4" type="video/mp4" /></video><div className="mp-hero-scrim" /></div>
    <div className="mp-showcase-footer"><h2>L’artisanat pâtissier, piloté avec précision.</h2><p>Fiches techniques, coûts matières, commandes sur-mesure et caisse comptoir synchronisés entre laboratoire et boutiques.</p></div>
  </aside>;
}
