"use client";

import { LOCALE_COOKIE, UI_DICT, type Locale } from "./i18n-dict";
import { translateToEn } from "./i18n-en";

export { LOCALE_COOKIE, UI_DICT, type Locale };

type TranslateFn = (fr: string, locale: Locale) => string;

let arabicTranslator: TranslateFn | null = null;
let arabicLoader: Promise<TranslateFn> | null = null;

export function loadArabicTranslator(): Promise<TranslateFn> {
  if (arabicTranslator) return Promise.resolve(arabicTranslator);
  if (!arabicLoader) {
    arabicLoader = import("./i18n").then((mod) => {
      arabicTranslator = mod.translateUI;
      return mod.translateUI;
    });
  }
  return arabicLoader;
}

export function isArabicTranslatorReady(): boolean {
  return arabicTranslator !== null;
}

export function translateUIClient(fr: string, locale: Locale): string {
  if (locale === "fr") return fr;
  if (locale === "en") return translateToEn(fr);
  return arabicTranslator ? arabicTranslator(fr, "ar") : fr;
}
