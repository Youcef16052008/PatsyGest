"use client";

import { Tr, useLocale } from "./locale-provider";
import SaleOwnerPin from "./sale-owner-pin";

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
  role,
}: {
  creditNom: string;
  creditTelephone: string;
  creditType: "particulier" | "cafe_entreprise";
  onChangeNom: (v: string) => void;
  onChangeTelephone: (v: string) => void;
  onChangeType: (v: "particulier" | "cafe_entreprise") => void;
  regularCustomers?: readonly RegularCreditCustomer[];
  role?: "proprietaire" | "labo" | "vendeur";
}) {
  const { locale } = useLocale();
  const isAr = locale === "ar";

  return (
    <div className="mt-2 space-y-2 rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
      <input type="hidden" name="creditMode" value="1" />
      {regularCustomers.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold pg-muted">
            <Tr fr="Clients habituels :" ar="الزبائن الدائمون :" />
          </span>
          {regularCustomers.map((c) => (
            <button
              key={`${c.nom}-${c.telephone ?? ""}`}
              type="button"
              className="rounded-full border px-2.5 py-1 text-xs font-semibold hover:bg-white/70"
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
          <Tr fr="Nom du client / Café *" ar="اسم الزبون / المقهى *" />
          <input
            type="text"
            name="creditNom"
            required
            placeholder={isAr ? "مثال: مقهى البهجة" : "Ex : Café El Bahdja"}
            value={creditNom}
            onChange={(e) => onChangeNom(e.target.value)}
            className="pg-input"
          />
        </label>
        <label className="pg-field">
          <Tr fr="Téléphone WhatsApp" ar="هاتف واتساب" />
          <input
            type="tel"
            name="creditTelephone"
            required={role === "vendeur"}
            placeholder="0550 00 00 00"
            value={creditTelephone}
            onChange={(e) => onChangeTelephone(e.target.value)}
            className="pg-input"
          />
        </label>
        <label className="pg-field">
          <Tr fr="Type" ar="النوع" />
          <select
            name="creditType"
            value={creditType}
            onChange={(e) => onChangeType(e.target.value === "cafe_entreprise" ? "cafe_entreprise" : "particulier")}
            className="pg-input"
          >
            <option value="particulier">{isAr ? "زبون دائم" : "Client régulier"}</option>
            <option value="cafe_entreprise">{isAr ? "مقهى / مؤسسة" : "Café / Entreprise"}</option>
          </select>
        </label>
      </div>
      {role === "vendeur" && <SaleOwnerPin />}
    </div>
  );
}
