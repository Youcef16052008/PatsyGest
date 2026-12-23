"use client";

import { Tr, useLocale } from "./locale-provider";

export type RegularCreditCustomer = {
  nom: string;
  telephone?: string | null;
  type?: "particulier" | "cafe_entreprise";
};

export default function SaleCreditFields({
  creditNom,
  creditTelephone,
  creditType,
  onChangeNom,
  onChangeTelephone,
  onChangeType,
  regularCustomers = [],
  showVendorPin = false,
  ownerPin = "",
  onChangeOwnerPin,
}: {
  creditNom: string;
  creditTelephone: string;
  creditType: "particulier" | "cafe_entreprise";
  onChangeNom: (v: string) => void;
  onChangeTelephone: (v: string) => void;
  onChangeType: (v: "particulier" | "cafe_entreprise") => void;
  regularCustomers?: readonly RegularCreditCustomer[];
  showVendorPin?: boolean;
  ownerPin?: string;
  onChangeOwnerPin?: (v: string) => void;
}) {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-3">
      <input type="hidden" name="creditMode" value="1" />
      {regularCustomers.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold pg-muted">
            <Tr fr="Clients habituels :" ar="الزبائن الدائمون :" en="Regular customers:" />
          </span>
          {regularCustomers.map((c) => (
            <button
              key={`${c.nom}-${c.telephone ?? ""}`}
              type="button"
              className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--pg-ink)] transition-colors hover:border-[var(--pg-accent)]"
              onClick={() => {
                onChangeNom(c.nom);
                onChangeTelephone(c.telephone ?? "");
                if (c.type) onChangeType(c.type);
              }}
            >
              {c.nom}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="pg-field">
          <Tr fr="Nom du client / Café *" ar="اسم الزبون / المقهى *" en="Customer / Café name *" />
          <input
            type="text"
            name="creditNom"
            required
            placeholder={pick("Ex : Café El Bahdja", "مثال: مقهى البهجة", "e.g. Café El Bahdja")}
            value={creditNom}
            onChange={(e) => onChangeNom(e.target.value)}
            className="pg-input"
          />
        </label>
        <label className="pg-field">
          <Tr fr="Téléphone WhatsApp" ar="هاتف واتساب" en="WhatsApp phone" />
          <input
            type="tel"
            name="creditTelephone"
            placeholder="0550 00 00 00"
            value={creditTelephone}
            onChange={(e) => onChangeTelephone(e.target.value)}
            className="pg-input"
          />
        </label>
        <label className="pg-field">
          <Tr fr="Type" ar="النوع" en="Type" />
          <select
            name="creditType"
            value={creditType}
            onChange={(e) => onChangeType(e.target.value === "cafe_entreprise" ? "cafe_entreprise" : "particulier")}
            className="pg-input"
          >
            <option value="particulier">{pick("Client régulier", "زبون دائم", "Regular customer")}</option>
            <option value="cafe_entreprise">{pick("Café / Entreprise", "مقهى / مؤسسة", "Café / Business")}</option>
          </select>
        </label>
      </div>
      {showVendorPin && onChangeOwnerPin && (
        <div className="rounded-lg border border-[var(--pg-warn-line)] bg-[var(--pg-warn-bg)] p-2.5 text-xs space-y-1.5 text-[var(--pg-warn-ink)]">
          <p className="font-semibold">
            {pick(
              "Crédit vendeur : téléphone client obligatoire (validation patron par PIN si nouveau client ou montant au-dessus du plafond).",
              "بيع بالكريدي للبائع: رقم هاتف الزبون إجباري (يتطلب رمز المالك PIN لزبون جديد أو عند تجاوز السقف).",
              "Cashier credit: customer phone required (owner PIN required for a new customer or above the limit).",
            )}
          </p>
          <label className="pg-field">
            {pick("Code PIN patron (si requis)", "رمز المالك PIN (عند الطلب)", "Owner PIN (if required)")}
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={12}
              value={ownerPin}
              onChange={(e) => onChangeOwnerPin(e.target.value)}
              placeholder={pick("PIN patron", "رمز PIN", "Owner PIN")}
              className="pg-input py-1 text-xs w-40 tabular-nums"
            />
          </label>
        </div>
      )}
    </div>
  );
}
