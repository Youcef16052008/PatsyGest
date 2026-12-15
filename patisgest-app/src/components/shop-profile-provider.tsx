"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  ALL_SHOP_TRADES,
  DEFAULT_SHOP_PROFILE,
  formatShopTradesTagline,
  resolveSecondaryLabel,
  resolveTradePresets,
  sanitizeShopProfile,
  saveShopProfile,
  SHOP_PROFILE_EVENT,
  SHOP_PROFILE_STORAGE_PREFIX,
  SHOP_TRADE_META,
  type SecondaryLabelLang,
  type ShopProfileConfig,
  type ShopTrade,
} from "@/lib/four-trades-engine";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";

function subscribeShopProfile(cb: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", cb);
  window.addEventListener(SHOP_PROFILE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(SHOP_PROFILE_EVENT, cb);
  };
}

function readSnapshot(scopeKey: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(`${SHOP_PROFILE_STORAGE_PREFIX}${scopeKey}`) ?? "";
  } catch {
    return "";
  }
}

export function useShopProfile(scopeKey = "demo") {
  const raw = useSyncExternalStore(
    subscribeShopProfile,
    () => readSnapshot(scopeKey),
    () => "",
  );
  const profile: ShopProfileConfig = useMemo(() => {
    if (!raw) return DEFAULT_SHOP_PROFILE;
    try {
      return sanitizeShopProfile(JSON.parse(raw));
    } catch {
      return DEFAULT_SHOP_PROFILE;
    }
  }, [raw]);

  const presets = useMemo(() => resolveTradePresets(profile.trades), [profile.trades]);

  function updateProfile(patch: Partial<ShopProfileConfig>) {
    return saveShopProfile(scopeKey, { ...profile, ...patch });
  }

  return { profile, presets, updateProfile };
}

/** Renders an optional subtle secondary-language label below a product/item name. */
export function SecondaryLabel({
  name,
  scopeKey = "demo",
  className = "block text-[11px] font-normal text-[var(--pg-muted)] leading-tight",
}: {
  name: string;
  scopeKey?: string;
  className?: string;
}) {
  const { locale } = useLocale();
  const { profile } = useShopProfile(scopeKey);
  const sub = resolveSecondaryLabel(name, locale, profile.secondaryLabel, profile.customLabels);
  if (!sub) return null;
  return (
    <span
      className={className}
      dir={profile.secondaryLabel === "ar" ? "rtl" : "ltr"}
      data-i18n-skip=""
    >
      {sub}
    </span>
  );
}

export function ShopTradeProfileCard({ scopeKey = "demo", canEditTrades = true }: { scopeKey?: string; canEditTrades?: boolean }) {
  const { locale } = useLocale();
  const { profile, presets, updateProfile } = useShopProfile(scopeKey);
  const [notice, setNotice] = useState<string | null>(null);

  function toggleTrade(trade: ShopTrade) {
    if (!canEditTrades) return;
    const exists = profile.trades.includes(trade);
    if (exists && profile.trades.length === 1) {
      setNotice(
        locale === "ar"
          ? "يجب إبقاء نشاط واحد على الأقل مفعّلاً."
          : locale === "en"
            ? "Keep at least one shop trade selected."
            : "Gardez au moins un métier sélectionné.",
      );
      return;
    }
    const next = exists
      ? profile.trades.filter((t) => t !== trade)
      : [...profile.trades, trade];
    updateProfile({ trades: next });
    setNotice(
      locale === "ar"
        ? "تم تحديث ملف المحل وتكييف الصندوق والإنتاج تلقائياً ✓"
        : locale === "en"
          ? "Shop profile updated — POS & production presets adapted ✓"
          : "Profil boutique mis à jour — raccourcis caisse et production adaptés ✓",
    );
  }

  function setSecondaryLang(lang: SecondaryLabelLang) {
    updateProfile({ secondaryLabel: lang });
    setNotice(
      lang === "none"
        ? locale === "ar"
          ? "تم إخفاء التسميات الثانوية."
          : locale === "en"
            ? "Secondary labels turned off."
            : "Sous-titres multilingues désactivés."
        : locale === "ar"
          ? `تم تفعيل التسميات الثانوية (${lang.toUpperCase()}) على الصندوق والمخبز ✓`
          : locale === "en"
            ? `Secondary ${lang.toUpperCase()} labels enabled on POS & Lab ✓`
            : `Sous-titres ${lang.toUpperCase()} activés sur la caisse et la production ✓`,
    );
  }

  const secOptions: { value: SecondaryLabelLang; label: string }[] = [
    { value: "none", label: locale === "ar" ? "بدون" : locale === "en" ? "Off" : "Désactivé" },
    { value: "fr", label: "Français" },
    { value: "ar", label: "العربية" },
    { value: "en", label: "English" },
  ];

  return (
    <section
      className="pg-card pg-card-pad pg-stack"
      aria-label="Profil multi-métiers et étiquettes secondaires"
      data-testid="shop-trade-profile-card"
    >
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">
            {locale === "ar"
              ? "ملف النشاط التكيّفي"
              : locale === "en"
                ? "Adaptive Shop Profile"
                : "Profil boutique adaptatif"}
          </p>
          <h2>
            {locale === "ar"
              ? "نوع المحل (مخبزة، معجنات، حلويات، كيك)"
              : locale === "en"
                ? "Your Shop Trades (Multi-Select)"
                : "Vos métiers actifs (multi-sélection)"}
          </h2>
          <p>
            {locale === "ar"
              ? "اختر نشاطاً واحداً أو أكثر لتكييف أزرار الصندوق، دفعات الفرن، والوصفات تلقائياً."
              : locale === "en"
                ? "Pick one or more trades to adapt POS bills, production batches, B2B routes, and cake tools automatically."
                : "Cochez un ou plusieurs métiers : la caisse, les fournées (+50/+100/+200), les tournées et le Cake Design s’adaptent instantanément."}
          </p>
        </div>
        <span className="text-xs font-medium text-[var(--pg-muted)]">
          {formatShopTradesTagline(profile.trades, locale)}
        </span>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2" role="group" aria-label="Métiers de la boutique">
        {ALL_SHOP_TRADES.map((trade) => {
          const active = profile.trades.includes(trade);
          const meta = SHOP_TRADE_META[trade];
          const label = meta[locale];
          const desc = locale === "ar" ? meta.descAr : locale === "en" ? meta.descEn : meta.descFr;
          return (
            <button
              key={trade}
              type="button"
              role="checkbox"
              aria-checked={active}
              data-testid={`trade-toggle-${trade}`}
              onClick={() => toggleTrade(trade)}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-start transition-colors cursor-pointer ${
                active
                  ? "border-[var(--pg-accent)] bg-[var(--pg-tint)] text-[var(--pg-ink)]"
                  : "border-[var(--pg-line)] bg-[var(--pg-surface)] text-[var(--pg-muted)] hover:text-[var(--pg-ink)]"
              }`}
            >
              <span className="flex w-full items-center justify-between gap-2 text-sm font-bold text-[var(--pg-ink)]">
                <span>{label}</span>
                {active && <Icon name="check" size={16} />}
              </span>
              <span className="text-xs leading-snug">{desc}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--pg-line)] pt-3">
        <div>
          <p className="text-sm font-bold text-[var(--pg-ink)]">
            {locale === "ar"
              ? "تسميات ثانية اختيارية (FR / AR / EN)"
              : locale === "en"
                ? "Optional Secondary Labels (FR / AR / EN)"
                : "Sous-titres produits optionnels (FR / AR / EN)"}
          </p>
          <p className="text-xs text-[var(--pg-muted)]">
            {locale === "ar"
              ? "إظهار اسم المنتج بلغة ثانية تحت الاسم الرئيسي لمساعدة الفريق في المخبز والصندوق."
              : locale === "en"
                ? "Show a quiet second-language product label underneath names on POS tiles and Lab sheets."
                : "Affiche un sous-titre discret dans une 2e langue sur les tuiles Caisse et Production pour les équipes mixtes."}
          </p>
        </div>
        <div
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-1"
          role="radiogroup"
          aria-label="Langue des sous-titres produits"
          data-i18n-skip=""
        >
          {secOptions.map((opt) => {
            const selected = profile.secondaryLabel === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`secondary-label-${opt.value}`}
                onClick={() => setSecondaryLang(opt.value)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selected
                    ? "bg-[var(--pg-accent)] text-white"
                    : "text-[var(--pg-muted)] hover:text-[var(--pg-ink)]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <p className="text-xs text-[var(--pg-muted)] tabular-nums">
        {locale === "ar"
          ? `أزرار الإنتاج النشطة: +${presets.productionPresets.join(" / +")} · فئات الصندوق: ${presets.cashBills.join(" / ")} دج`
          : locale === "en"
            ? `Active batch presets: +${presets.productionPresets.join(" / +")} · Quick bills: ${presets.cashBills.join(" / ")} DA`
            : `Fournées rapides actives : +${presets.productionPresets.join(" / +")} · Billets caisse : ${presets.cashBills.join(" / ")} DA`}
      </p>

      {notice && (
        <p role="status" className="pg-notice" data-kind="success">
          {notice}
        </p>
      )}
    </section>
  );
}