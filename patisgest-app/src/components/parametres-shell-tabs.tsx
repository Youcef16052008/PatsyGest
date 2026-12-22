"use client";

import { useId, useSyncExternalStore, type ReactNode } from "react";
import { Icon, type IconName } from "./workspace-icons";

export type ParametresTab = {
  id: string;
  label: string;
  icon?: IconName;
  content: ReactNode;
};

const TAB_EVENT = "patisgest-parametres-tab";
const ALIASES: Record<string, string> = {
  "guide-interactif": "preferences",
  guide: "preferences",
  logiciel: "preferences",
  "preferences-logiciel": "preferences",
  equipe: "equipe",
  "equipe-acces": "equipe",
  identite: "commerce",
  "securite-caisse": "commerce",
  etablissement: "commerce",
  conformite: "conformite",
  sauvegarde: "conformite",
};

function subscribeTab(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener(TAB_EVENT, callback);
  return () => {
    window.removeEventListener("hashchange", callback);
    window.removeEventListener(TAB_EVENT, callback);
  };
}

function currentHash() {
  return typeof window === "undefined" ? "" : window.location.hash;
}

function resolveTab(hash: string, tabs: readonly ParametresTab[], fallback: string): string {
  const raw = hash.replace(/^#/, "").trim().toLowerCase();
  if (!raw) return fallback;
  const aliased = ALIASES[raw] ?? raw;
  return tabs.some((tab) => tab.id === aliased) ? aliased : fallback;
}

/**
 * Navigation par onglets de la page Paramètres.
 *
 * Propriétaire : quatre espaces (Mon commerce, Équipe & accès, Préférences,
 * Sauvegarde & conformité). Employés : deux espaces (Préférences, Ma boutique).
 * Tous les panneaux restent rendus dans le HTML (attribut `hidden`) : aucun
 * réglage n'est supprimé et les ancres profondes restent indexables.
 */
export default function ParametresShellTabs({
  tabs,
  role,
  commerce,
  equipe,
  preferences,
  conformite,
  boutique,
  defaultTab,
}: {
  tabs?: readonly ParametresTab[];
  role?: "proprietaire" | "labo" | "vendeur";
  commerce?: ReactNode;
  equipe?: ReactNode;
  preferences?: ReactNode;
  conformite?: ReactNode;
  boutique?: ReactNode;
  defaultTab?: string;
}) {
  const id = useId();
  const built: ParametresTab[] =
    tabs && tabs.length > 0
      ? [...tabs]
      : role === "proprietaire"
        ? [
            { id: "commerce", label: "Mon commerce", icon: "box", content: commerce },
            { id: "equipe", label: "Équipe & accès", icon: "store", content: equipe },
            { id: "preferences", label: "Préférences", icon: "settings", content: preferences },
            { id: "conformite", label: "Sauvegarde & conformité", icon: "shield", content: conformite },
          ]
        : [
            { id: "preferences", label: "Préférences", icon: "settings", content: preferences },
            { id: "boutique", label: "Ma boutique", icon: "box", content: boutique },
          ];

  const fallback = defaultTab && built.some((t) => t.id === defaultTab) ? defaultTab : built[0]?.id ?? "preferences";
  const hash = useSyncExternalStore(subscribeTab, currentHash, () => "");
  const active = resolveTab(hash, built, fallback);

  function select(tabId: string) {
    const nextHash = `#${tabId}`;
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", nextHash);
      window.dispatchEvent(new Event(TAB_EVENT));
    }
  }

  return (
    <div className="pg-parametres-shell">
      <div className="pg-tabs pg-parametres-tabs" role="tablist" aria-label="Rubriques des paramètres">
        {built.map((tab) => (
          <button
            key={tab.id}
            id={`${id}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-controls={`${id}-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            className="pg-parametres-tab"
            onClick={() => select(tab.id)}
            onKeyDown={(event) => {
              const index = built.findIndex((t) => t.id === tab.id);
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? built.length - 1
                    : (index + (event.key === "ArrowRight" ? 1 : -1) + built.length) % built.length;
              const target = built[next];
              if (!target) return;
              select(target.id);
              document.getElementById(`${id}-tab-${target.id}`)?.focus();
            }}
          >
            {tab.icon && <Icon name={tab.icon} size={16} />}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {built.map((tab) => (
        <div
          key={tab.id}
          id={`${id}-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${tab.id}`}
          hidden={active !== tab.id}
          className="pg-parametres-panel"
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}

export { ParametresShellTabs };