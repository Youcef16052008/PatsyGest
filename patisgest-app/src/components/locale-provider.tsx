"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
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
import { useRouter } from "next/navigation";
import {
  LOCALE_COOKIE,
  UI_DICT,
  isArabicTranslatorReady,
  loadArabicTranslator,
  translateUIClient,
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
function useDomTranslation(locale: Locale, arReady: boolean) {
  const textes = useRef(new WeakMap<Text, EntreeTexte>());
  const attributs = useRef(new WeakMap<Element, Record<string, EntreeTexte>>());
  const aTraduitHorsFr = useRef(false);

  useEffect(() => {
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
        if (estDejaArabe(courant)) return; // déjà traduit par React, ne pas mémoriser comme FR
        const entree: EntreeTexte = {
          fr: courant,
          ar: translateUIClient(courant, "ar"),
          en: translateUIClient(courant, "en"),
        };
        textes.current.set(noeud, entree);
        const attendu = cible(entree);
        if (attendu !== courant) noeud.nodeValue = attendu;
        return;
      }
      if (courant === connu.fr || courant === connu.ar || courant === connu.en) {
        const attendu = cible(connu);
        if (courant !== attendu) noeud.nodeValue = attendu;
      } else if (!estDejaArabe(courant)) {
        // Mise à jour naturelle d'un libellé français par l'application.
        connu.fr = courant;
        connu.ar = translateUIClient(courant, "ar");
        connu.en = translateUIClient(courant, "en");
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
            ar: translateUIClient(courant, "ar"),
            en: translateUIClient(courant, "en"),
          };
          memoire[attr] = entree;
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

    const racinePrincipale = document.querySelector("main") ?? document.body;
    parcourir(racinePrincipale);
    document.querySelectorAll('[role="dialog"]').forEach(d => parcourir(d));
    if (locale === "fr") { aTraduitHorsFr.current = false; return; }
    aTraduitHorsFr.current = true;
    const pendingNodes = new Set<Node>();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      debounceTimer = null;
      const batch = [...pendingNodes]; pendingNodes.clear();
      for (const node of batch) if (node.isConnected) parcourir(node);
    };
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "characterData") pendingNodes.add(mutation.target);
        else if (mutation.type === "attributes" && mutation.target instanceof Element) pendingNodes.add(mutation.target);
        else if (mutation.type === "childList") {
          for (const ajoute of mutation.addedNodes) pendingNodes.add(ajoute);
        }
      }
      if (pendingNodes.size > 0 && debounceTimer === null) debounceTimer = setTimeout(flush, 100);
    });
    observer.observe(racinePrincipale, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTRS_TRADUISIBLES],
    });
    return () => { if (debounceTimer !== null) clearTimeout(debounceTimer); pendingNodes.clear(); observer.disconnect(); };
  }, [locale, arReady]);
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

  useEffect(() => {
    if (locale === "ar" && !arReady) {
      loadArabicTranslator().then(() => {
        setArReady(true);
      });
    }
  }, [locale, arReady]);

  useDomTranslation(locale, arReady);

  function setLocale(next: Locale) {
    if (next === "ar" && !isArabicTranslatorReady()) {
      loadArabicTranslator().then(() => {
        setArReady(true);
      });
    }
    setLocaleState(next);
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.lang = next;
    document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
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

/** Traduit un libellé français exact (ou un fragment dynamique) en langue active. */
export function useTranslator() {
  const { locale } = useLocale();
  return (fr: string) => translateUIClient(fr, locale);
}

export function Tr({ fr, ar, en }: { fr: string; ar?: string; en?: string }) {
  const { locale } = useLocale();
  if (locale === "ar") return <>{ar ?? translateUIClient(fr, "ar")}</>;
  if (locale === "en") return <>{en ?? translateUIClient(fr, "en")}</>;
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
  if (typeof noeud === "string") return translateUIClient(noeud, locale);
  if (typeof noeud === "number" || typeof noeud === "boolean" || noeud == null) return noeud;
  if (Array.isArray(noeud)) return Children.map(noeud, (enfant) => traduireNoeud(enfant, locale));
  if (!isValidElement(noeud)) return noeud;

  const element = noeud as ReactElement<Record<string, unknown>>;
  if (element.type === "style" || element.type === "script" || element.type === "noscript") return element;

  const suivant: Record<string, unknown> = { ...element.props };
  for (const prop of PROPS_TRADUISIBLES) {
    const valeur = element.props[prop];
    if (typeof valeur === "string") suivant[prop] = translateUIClient(valeur, locale);
  }
  if ("children" in element.props && typeof element.props.children !== "function") {
    suivant.children = traduireNoeud(element.props.children as ReactNode, locale);
  }
  return cloneElement(element, suivant);
}

/** Alias historique pour translateUIClient */
const translateUI = translateUIClient;

/** Traduction récursive des éléments passés en enfants (complète le filet DOM). */
export function AutoTr({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  if (locale === "fr") return <>{children}</>;
  return <>{traduireNoeud(children, locale)}</>;
}

export const TrScope = AutoTr;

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

export function LanguageToggle() {
  const { locale, setLocale } = useLocale();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === "fr" ? "ar" : "fr")}
      className="pg-icon-button"
      title={locale === "fr" ? "Passer en arabe (العربية)" : "Passer en français"}
      aria-label={locale === "fr" ? "Langue : Français — basculer en arabe" : "اللغة: العربية — التبديل للفرنسية"}
      style={{ width: "auto", paddingInline: "10px", fontWeight: 800, fontSize: "0.78rem" }}
    >
      {locale === "fr" ? "عربي" : "FR"}
    </button>
  );
}
