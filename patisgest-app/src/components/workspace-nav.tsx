"use client";

import {readStarterFocusMode,writeStarterFocusMode,STARTER_FOCUS_EVENT,STARTER_FOCUS_HREFS} from "@/lib/dz-terrain-engine";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useSyncExternalStore } from "react";
import { NAV_LABELS_AR, NAV_LABELS_EN } from "@/lib/i18n";
import { splitWorkspaceLinks, type WorkspaceLink } from "@/lib/workspace-nav";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";

function subscribeFocus(cb:()=>void){window.addEventListener(STARTER_FOCUS_EVENT,cb);window.addEventListener("storage",cb);return ()=>{window.removeEventListener(STARTER_FOCUS_EVENT,cb);window.removeEventListener("storage",cb);};}
export default function WorkspaceNav({ links, advancedMode = false }: { links: readonly WorkspaceLink[]; advancedMode?: boolean }) {
  const path = usePathname();
  const more = useRef<HTMLDetailsElement>(null);
  const { locale } = useLocale();
  const focus = useSyncExternalStore(subscribeFocus,readStarterFocusMode,()=>false);
  const { core, extra } = splitWorkspaceLinks(focus ? links.filter(l=>STARTER_FOCUS_HREFS.has(l.href)) : links, advancedMode);
  const secondaryActive = extra.find((link) => link.href === path);

  function item(link: WorkspaceLink) {
    const localized =
      locale === "ar"
        ? NAV_LABELS_AR[link.href]
        : locale === "en"
          ? NAV_LABELS_EN[link.href]
          : undefined;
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
      </Link>
    );
  }

  const caption = locale === "ar" ? "القائمة الرئيسية" : locale === "en" ? "Main menu" : "Menu principal";
  const moreLabel = locale === "ar" ? "المزيد" : locale === "en" ? "More" : "Plus";

  return (
    <nav className="pg-nav" aria-label="Navigation principale" data-tour="workspace-nav">
      <p className="pg-nav-caption">{caption}</p>
      <button type="button" className="pg-button pg-button-secondary" aria-pressed={focus} onClick={()=>writeStarterFocusMode(!focus)}>{locale === "ar" ? "الوضع الأساسي" : locale === "en" ? "Essential mode" : "Mode essentiel"}</button>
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
          <div className="pg-more-links">{extra.map(item)}</div>
        </details>
      )}
    </nav>
  );
}
