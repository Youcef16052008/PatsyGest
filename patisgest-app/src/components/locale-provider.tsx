"use client";

import { logIgnoredError } from "../lib/safe-error";
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactElement,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  LOCALE_COOKIE,
  UI_DICT,
  isArabicTranslatorReady,
  loadArabicTranslator,
  translateUIClient as translateUI,
  type Locale,
} from "@/lib/i18n-client";
import { enregistrerLangueUtilisateur } from "@/lib/actions-locale";

const LocaleContext = createContext<{
  locale: Locale;
  t: (typeof UI_DICT)[Locale];
  setLocale: (next: Locale) => void;
}>({
  locale: "fr",
  t: UI_DICT.fr,
  setLocale: () => {},
});

const ARABE = /[\u0600-\u06FF]/u;
const LATIN = /[A-Za-zÀ-ÿ]/u;

/** Un texte mixte AR + donnée FR reste éligible à la traduction du libellé FR. */
function estDejaArabe(texte: string): boolean {
  return ARABE.test(texte) && !LATIN.test(texte);
}
const ATTRS_TRADUISIBLES = ["title", "placeholder", "aria-label", "alt"] as const;
const BALISES_A_EXCLURE = "script,style,noscript,textarea,input,[data-i18n-skip]";

type EntreeTexte = { fr: string; ar: string; en: string };

/**
 * Filet de sécurité B.2 : les composants enfants rendent leur propre JSX et ne
 * sont pas traversés par un wrapper. Un MutationObserver traduit donc les nœuds
 * texte et les attributs de libellé après hydratation, en conservant le texte
 * français d'origine pour les bascules FR ↔ AR ↔ EN. Les nœuds déjà en arabe
 * (rendus par React via `Tr`/`t`) sont laissés au rendu React.
 */
function useDomTranslation(locale: Locale, arReady: boolean, pathname: string) {
  const textes = useRef(new WeakMap<Text, EntreeTexte>());
  const attributs = useRef(new WeakMap<Element, Record<string, EntreeTexte>>());
  const aTraduitHorsFr = useRef(false);

  useEffect(() => {
    // Sprint 3 (Lot D.2) : 0 MutationObserver et 0 TreeWalker en français par défaut (zéro CPU sur Android entrée de gamme).
    if (locale === "fr" && !aTraduitHorsFr.current) return;
    if (locale === "ar" && !arReady) return;

    function cible(entree: EntreeTexte) {
      if (locale === "ar") return entree.ar;
      if (locale === "en") return entree.en;
      return entree.fr;
    }

    function traiterTexte(noeud: Text) {
      const parent = noeud.parentElement;
      if (!parent || parent.closest(BALISES_A_EXCLURE)) return;
      const courant = noeud.nodeValue ?? "";
      const connu = textes.current.get(noeud);
      if (!connu) {
        if (estDejaArabe(courant)) return;
        const entree: EntreeTexte = {
          fr: courant,
          ar: arReady ? translateUI(courant, "ar") : courant,
          en: translateUI(courant, "en"),
        };
        textes.current.set(noeud, entree);
        const attendu = cible(entree);
        if (attendu !== courant) noeud.nodeValue = attendu;
        return;
      }
      if (locale === "ar" && arReady && connu.ar === connu.fr) {
        connu.ar = translateUI(connu.fr, "ar");
      }
      if (courant === connu.fr || courant === connu.ar || courant === connu.en) {
        const attendu = cible(connu);
        if (courant !== attendu) noeud.nodeValue = attendu;
      } else if (!estDejaArabe(courant)) {
        connu.fr = courant;
        connu.ar = arReady ? translateUI(courant, "ar") : courant;
        connu.en = translateUI(courant, "en");
        noeud.nodeValue = cible(connu);
      }
    }

    function traiterAttributs(element: Element) {
      if (element.closest(BALISES_A_EXCLURE)) return;
      let memoire = attributs.current.get(element);
      if (!memoire) {
        memoire = {};
        attributs.current.set(element, memoire);
      }
      for (const attr of ATTRS_TRADUISIBLES) {
        const courant = element.getAttribute(attr);
        if (courant == null) continue;
        let entree = memoire[attr];
        if (!entree) {
          if (estDejaArabe(courant)) continue;
          entree = {
            fr: courant,
            ar: arReady ? translateUI(courant, "ar") : courant,
            en: translateUI(courant, "en"),
          };
          memoire[attr] = entree;
        } else if (locale === "ar" && arReady && entree.ar === entree.fr) {
          entree.ar = translateUI(entree.fr, "ar");
        }
        const attendu = cible(entree);
        if (courant !== attendu) element.setAttribute(attr, attendu);
      }
    }

    function parcourir(racine: Node) {
      if (racine.nodeType === Node.TEXT_NODE) {
        traiterTexte(racine as Text);
        return;
      }
      if (racine.nodeType !== Node.ELEMENT_NODE && racine.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (racine instanceof Element) traiterAttributs(racine);
      const walker = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let noeud = walker.nextNode();
      while (noeud) {
        if (noeud.nodeType === Node.TEXT_NODE) traiterTexte(noeud as Text);
        else if (noeud instanceof Element) traiterAttributs(noeud);
        noeud = walker.nextNode();
      }
    }

    const racinePrincipale: Element = document.querySelector("main") ?? document.body;

    // Retour en FR après une bascule AR/EN : on restaure une seule fois puis aucun observer n'est attaché.
    if (locale === "fr") {
      parcourir(racinePrincipale);
      document.querySelectorAll('[role="dialog"]').forEach((d) => parcourir(d));
      aTraduitHorsFr.current = false;
      return;
    }

    aTraduitHorsFr.current = true;
    parcourir(racinePrincipale);
    document.querySelectorAll('[role="dialog"]').forEach((d) => parcourir(d));

    // Debounce 100 ms + portée limitée au conteneur principal et modales (évite le freeze sur Android rush)
    const pendingNodes = new Set<Node>();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      debounceTimer = null;
      const batch = [...pendingNodes];
      pendingNodes.clear();
      for (const n of batch) {
        if (n.isConnected) parcourir(n);
      }
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "characterData") pendingNodes.add(mutation.target);
        else if (mutation.type === "attributes" && mutation.target instanceof Element) pendingNodes.add(mutation.target);
        else if (mutation.type === "childList") {
          for (const ajoute of mutation.addedNodes) pendingNodes.add(ajoute);
        }
      }
      if (pendingNodes.size > 0 && debounceTimer === null) {
        debounceTimer = setTimeout(flush, 100);
      }
    });
    observer.observe(racinePrincipale, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTRS_TRADUISIBLES],
    });
    const postNavTimer = setTimeout(() => {
      const activeMain = document.querySelector("main") ?? document.body;
      parcourir(activeMain);
      document.querySelectorAll('[role="dialog"]').forEach((d) => parcourir(d));
    }, 120);
    return () => {
      clearTimeout(postNavTimer);
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      pendingNodes.clear();
      observer.disconnect();
    };
  }, [locale, arReady, pathname]);
}

export function LocaleProvider({
  initialLocale,
  children,
}: {
  initialLocale: Locale;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [arReady, setArReady] = useState<boolean>(() => isArabicTranslatorReady());
  const [, startTransition] = useTransition();
  const router = useRouter();
  const pathname = usePathname() ?? "";

  useEffect(() => {
    if (locale !== "ar" || arReady) return;
    let active = true;
    void loadArabicTranslator().then(() => {
      if (active) setArReady(true);
    });
    return () => {
      active = false;
    };
  }, [locale, arReady]);

  useDomTranslation(locale, arReady, pathname);

  function setLocale(next: Locale) {
    setLocaleState(next);
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.lang = next;
    document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
    if (next === "ar" && !arReady) {
      void loadArabicTranslator().then(() => setArReady(true));
    }
    startTransition(async () => {
      try {
        await enregistrerLangueUtilisateur(next);
      } catch (ignoredErr) {
        // Le cookie garde la préférence même si le profil est indisponible.
        logIgnoredError("locale-provider", ignoredErr);
      }
      router.refresh();
    });
  }

  return (
    <LocaleContext.Provider value={{ locale, t: UI_DICT[locale], setLocale }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  return useContext(LocaleContext);
}

/** Traduit un libellé français exact (ou un fragment dynamique) en arabe. */
export function useTranslator() {
  const { locale } = useLocale();
  return (fr: string) => translateUI(fr, locale);
}

export function Tr({ fr, ar, en }: { fr: string; ar?: string; en?: string }) {
  const { locale } = useLocale();
  if (locale === "ar") return <>{ar ?? translateUI(fr, "ar")}</>;
  if (locale === "en") return <>{en ?? translateUI(fr, "en")}</>;
  return <>{fr}</>;
}

const PROPS_TRADUISIBLES = new Set([
  "title",
  "aria-label",
  "ariaLabel",
  "placeholder",
  "alt",
  "label",
  "description",
  "text",
  "hint",
  "info",
  "subtitle",
  "kicker",
  "emptyText",
  "message",
  "error",
]);

function traduireNoeud(noeud: ReactNode, locale: Locale): ReactNode {
  if (typeof noeud === "string") return translateUI(noeud, locale);
  if (typeof noeud === "number" || typeof noeud === "boolean" || noeud == null) return noeud;
  if (Array.isArray(noeud)) return Children.map(noeud, (enfant) => traduireNoeud(enfant, locale));
  if (!isValidElement(noeud)) return noeud;

  const element = noeud as ReactElement<Record<string, unknown>>;
  if (element.type === "style" || element.type === "script" || element.type === "noscript") return element;

  const suivant: Record<string, unknown> = { ...element.props };
  for (const prop of PROPS_TRADUISIBLES) {
    const valeur = element.props[prop];
    if (typeof valeur === "string") suivant[prop] = translateUI(valeur, locale);
  }
  if ("children" in element.props && typeof element.props.children !== "function") {
    suivant.children = traduireNoeud(element.props.children as ReactNode, locale);
  }
  return cloneElement(element, suivant);
}

/** Traduction récursive des éléments passés en enfants (complète le filet DOM). */
export function AutoTr({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  return <>{traduireNoeud(children, locale)}</>;
}

export function LanguageSelector() {
  const { locale, setLocale } = useLocale();
  const options: { value: Locale; label: string }[] = [
    { value: "fr", label: "Français" },
    { value: "ar", label: "العربية" },
    { value: "en", label: "English" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Langue de l’interface"
      className="pg-lang-segmented"
      data-i18n-skip=""
    >
      {options.map((opt) => {
        const checked = locale === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => setLocale(opt.value)}
            className="pg-lang-option"
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale } = useLocale();
  const options: { value: Locale; short: string; label: string }[] = [
    { value: "fr", short: "FR", label: "Français" },
    { value: "ar", short: "عربي", label: "العربية" },
    { value: "en", short: "EN", label: "English" },
  ];
  const groupLabel =
    locale === "ar"
      ? "لغة الواجهة"
      : locale === "en"
        ? "Interface language"
        : "Langue de l’interface";

  return (
    <div
      role="radiogroup"
      aria-label={groupLabel}
      data-i18n-skip=""
      className={`inline-flex items-center rounded-lg border border-[var(--pg-control)] bg-[var(--pg-subtle)] p-0.5 ${
        compact ? "gap-0.5" : "gap-0.5"
      }`}
    >
      {options.map((opt) => {
        const active = locale === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            title={opt.label}
            onClick={() => setLocale(opt.value)}
            className={`inline-flex items-center justify-center rounded-md px-2 text-xs font-bold leading-none transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              compact ? "min-h-7 min-w-8" : "min-h-8 min-w-9"
            } ${
              active
                ? "bg-[var(--pg-accent)] text-white shadow-xs"
                : "text-[var(--pg-muted)] hover:text-[var(--pg-ink)] hover:bg-[var(--pg-surface)]/70"
            }`}
          >
            {opt.short}
          </button>
        );
      })}
    </div>
  );
}
