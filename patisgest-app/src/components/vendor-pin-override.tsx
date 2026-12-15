"use client";

import { useState } from "react";
import { useLocale } from "./locale-provider";

/**
 * Bloc de sortie de garde : au-delà du plafond de remise attribué au vendeur,
 * le caissier doit saisir le code propriétaire pour autoriser l'opération.
 * La vérification effective reste côté serveur (action de caisse) ; ici on
 * ne fait que collecter le code et rendre l'état visible.
 */
export default function VendorPinOverride({
  effectiveDiscountPct,
  maxVendorDiscountPct,
  ownerPin,
  onChangePin,
}: {
  effectiveDiscountPct: number;
  maxVendorDiscountPct: number;
  ownerPin: string;
  onChangePin: (value: string) => void;
}) {
  const { locale } = useLocale();
  const [error, setError] = useState("");
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pin = ownerPin.replace(/\D/g, "");
  const tooShort = pin.length > 0 && pin.length < 4;

  return (
    <div
      role="group"
      aria-label={isAr ? "تأكيد مالك العمل" : isEn ? "Owner confirmation" : "Confirmation propriétaire"}
      className="mt-2 rounded-lg border border-[var(--pg-warn-line)] bg-[var(--pg-warn-bg)] p-2.5"
    >
      <p className="text-xs font-semibold text-[var(--pg-warn-ink)]">
        {isAr
          ? `تخفيض يتجاوز حد ${maxVendorDiscountPct}% — أدخل رمز المالك.`
          : isEn
            ? `Discount above ${maxVendorDiscountPct}% — enter the owner PIN.`
            : `Remise au-delà du plafond vendeur (${maxVendorDiscountPct} %) — saisissez le code propriétaire.`}
      </p>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={8}
        value={pin}
        onChange={(event) => {
          onChangePin(event.target.value.replace(/\D/g, "").slice(0, 8));
          setError("");
        }}
        aria-label={isAr ? "رمز المالك" : isEn ? "Owner PIN" : "Code propriétaire"}
        placeholder={isAr ? "••••" : isEn ? "••••" : "••••"}
        className="pg-input mt-1 w-28 tabular-nums"
      />
      {tooShort && (
        <p className="mt-1 text-[11px] text-[var(--pg-warn-ink)]">
          {isAr ? "رمز غير complet." : isEn ? "PIN incomplete." : "Code incomplet."}
        </p>
      )}
      {error && <p className="mt-1 text-[11px] text-[var(--pg-bad-ink)]">{error}</p>}
      <p className="mt-1 text-[10px] text-[var(--pg-muted)]">
        {isAr ? "الشفرة لا تُرسَل إلا عند تسجيل البيع." : isEn ? "The PIN is only sent when the sale is recorded." : "Le code n'est transmis qu'au moment de l'enregistrement du ticket."}
      </p>
    </div>
  );
}
