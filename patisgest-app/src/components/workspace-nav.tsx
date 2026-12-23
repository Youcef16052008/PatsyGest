"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useSyncExternalStore } from "react";
import { NAV_LABELS_AR } from "@/lib/i18n-dict";
import { NAV_LABELS_EN } from "@/lib/i18n-en";
import { splitWorkspaceLinks, type WorkspaceLink } from "@/lib/workspace-nav";
import {
  readStarterFocusMode,
  STARTER_FOCUS_EVENT,
  writeStarterFocusMode,
} from "@/lib/dz-terrain-engine";
import { useLocale } from "./locale-provider";
import { useShopProfile } from "./shop-profile-provider";
import { Icon } from "./workspace-icons";

function subscribeStarterFocus(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STARTER_FOCUS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STARTER_FOCUS_EVENT, cb);
  };
}

export default function WorkspaceNav({ links, advancedMode = false, scopeKey = "demo" }: { links: readonly WorkspaceLink[]; advancedMode?: boolean; scopeKey?: string }) {
  const path = usePathname();
  const more = useRef<HTMLDetailsElement>(null);
  const { locale } = useLocale();
  const { presets } = useShopProfile(scopeKey);
  const starterFocus = useSyncExternalStore(subscribeStarterFocus, readStarterFocusMode, () => true);
  const split = splitWorkspaceLinks(links, advancedMode);
  const isOwnerNav = links.some((link) => link.href === "/simulation");
  const applyEssential = starterFocus && isOwnerNav;
  // Geste quotidien non négociable : compter la caisse reste dans le menu
  // principal, quel que soit le mode de navigation ou le rôle.
  const ALWAYS_CORE = new Set(["/tableau-de-bord", "/caisse", "/cloture"]);
  const core = applyEssential
    ? split.core.filter((link) => presets.essentialHrefs.has(link.href) || ALWAYS_CORE.has(link.href))
    : split.core;
  const extra = applyEssential
    ? [...split.core.filter((link) => !presets.essentialHrefs.has(link.href) && !ALWAYS_CORE.has(link.href)), ...split.extra]
    : split.extra;
  const secondaryActive = extra.find((link) => link.href === path);

  const extraSet = new Set(extra.map((l) => l.href));
  function domainLabel(href: string): string | null {
    const ar = locale === "ar";
    const en = locale === "en";
    if (["/caisse", "/cloture", "/vitrine"].includes(href)) return ar ? "البيع" : en ? "Sales" : "Vente";
    if (["/production", "/cake-design", "/recettes"].includes(href)) return ar ? "الإنتاج" : en ? "Lab" : "Production";
    if (["/stocks", "/achats", "/transferts"].includes(href)) return ar ? "المخزون" : en ? "Stock" : "Stock";
    if (["/simulation", "/finances", "/fetes"].includes(href)) return ar ? "المالية" : en ? "Finance" : "Finance";
    if (["/parametres", "/equipe"].includes(href)) return ar ? "الإعدادات" : en ? "Settings" : "Réglages";
    return null;
  }

  function item(link: WorkspaceLink) {
    const localized =
      locale === "ar"
        ? NAV_LABELS_AR[link.href]
        : locale === "en"
          ? NAV_LABELS_EN[link.href]
          : undefined;
    const tag = extraSet.has(link.href) ? domainLabel(link.href) : null;
    return (
      <Link
        key={link.href}
        href={link.href}
        className="pg-nav-link"
        aria-label={localized ?? link.title}
        title={localized ?? link.title}
        aria-current={link.href === path ? "page" : undefined}
        onClick={() => {
          if (more.current) more.current.open = false;
        }}
      >
        <Icon name={link.icon} size={18} />
        <span className="pg-nav-full">{localized ?? link.title}</span>
        <span className="pg-nav-short">{localized ?? link.short}</span>
        {tag && (
          <span className="ms-auto text-[11px] font-medium text-[var(--pg-muted)]">
            {tag}
          </span>
        )}
      </Link>
    );
  }

  const caption = locale === "ar" ? "القائمة الرئيسية" : locale === "en" ? "Main menu" : "Menu principal";
  const moreLabel = locale === "ar" ? "المزيد" : locale === "en" ? "More" : "Plus";
  const navAriaLabel = locale === "ar" ? "التنقل الرئيسي" : locale === "en" ? "Main navigation" : "Navigation principale";

  return (
    <nav className="pg-nav" aria-label={navAriaLabel} data-tour="workspace-nav">
      <p className="pg-nav-caption">{caption}</p>
      <div className="pg-nav-primary">{core.map(item)}</div>
      {extra.length > 0 && (
        <details
          className="pg-more"
          ref={more}
          onKeyDown={(event) => {
            if (event.key === "Escape" && more.current?.open) {
              more.current.open = false;
              more.current.querySelector("summary")?.focus();
            }
          }}
        >
          <summary title={moreLabel} data-current={Boolean(secondaryActive)}>
            <Icon name="dots" size={18} />
            <span>{moreLabel}</span>
            <Icon name="down" size={13} />
          </summary>
          <div className="pg-more-links">
            {extra.map(item)}
            {isOwnerNav && (
              <button
                type="button"
                onClick={() => {
                  const next = !starterFocus;
                  writeStarterFocusMode(next);
                  if (more.current) more.current.open = false;
                }}
                className="pg-nav-link w-full text-start border-t pt-2 mt-1 text-xs opacity-85"
              >
                <Icon name="layers" size={16} />
                <span>
                  {starterFocus
                    ? locale === "ar" ? "أدوات إضافية للورشة" : locale === "en" ? "More shop tools" : "Plus d’outils atelier"
                    : locale === "ar" ? "القائمة المبسّطة" : locale === "en" ? "Simple menu" : "Menu simplifié"}
                </span>
              </button>
            )}
          </div>
        </details>
      )}
    </nav>
  );
}
