"use client";

import { useActionState, useId, useMemo, useState } from "react";
import { demanderCommande, type CommandeState } from "@/app/(vitrine)/vitrine/[slug]/commander/actions";
import { jourLocal, plusJours } from "@/lib/workspace-data";
import { Button, FeedbackBanner, Tabs } from "./ui";

const field = "pg-input mt-1 w-full";
const label = "block text-xs font-semibold text-[var(--pg-muted)]";

export type ArticleCommande = {
  cleNom: string;
  nom: string;
  prix: string;
};

/**
 * Formulaire de commande du visiteur.
 *
 * La clé d'idempotence est tirée UNE fois au montage et conservée pour la
 * durée de la page : un double clic, un retour arrière ou une coupure
 * réseau renvoient la même demande au lieu d'en créer une seconde. Si le
 * visiteur modifie sa quantité puis renvoie, c'est toujours la même clé —
 * et donc la même demande : c'est voulu, une demande se corrige par
 * téléphone, elle ne se duplique pas.
 */
export default function VitrineCommande({
  sousDomaine,
  articles,
}: {
  sousDomaine: string;
  articles: ArticleCommande[];
}) {
  const [state, action, pending] = useActionState(demanderCommande, {} as CommandeState);
  const idRef = useId();
  const [cle] = useState(() => {
    // `crypto.randomUUID` n'existe pas partout en contexte non sécurisé ;
    // on retombe sur un identifiant construit, toujours >= 8 caractères.
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
    return `${Date.now().toString(36)}-${idRef}`;
  });

  const [lang, setLang] = useState<"fr" | "ar">("fr");
  const ar = lang === "ar";
  const aujourdhui = useMemo(() => jourLocal(), []);
  const max = useMemo(() => plusJours(jourLocal(), 365), []);

  if (state.succes) {
    return (
      <section
        dir={ar ? "rtl" : "ltr"}
        className="mt-8 rounded-2xl border border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)] p-6 space-y-3"
      >
        <h2 className="text-xl font-bold text-[var(--pg-ok-ink)]" style={{ fontFamily: "var(--ds-font-display)" }}>
          {ar ? "تم إرسال طلبك بنجاح" : "Demande envoyée ✓"}
        </h2>
        <p className="text-sm text-[var(--pg-ink)]">{state.succes}</p>
        {state.codeSuivi && (
          <div className="rounded-xl border border-[var(--pg-ok-line)] bg-[var(--pg-surface)] px-4 py-3 text-sm text-[var(--pg-ink)]">
            <span className="block text-xs font-semibold text-[var(--pg-ok-ink)]">
              {ar ? "رمز تتبع طلبك (احتفظ به) :" : "Votre code de suivi commande (à conserver) :"}
            </span>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <strong className="font-mono text-lg tracking-wider tabular-nums" data-testid="vitrine-code-suivi">
                {state.codeSuivi ?? state.numero}
              </strong>
              <a
                href={`/vitrine/suivi/${encodeURIComponent(state.codeSuivi)}`}
                className="text-xs font-semibold underline text-[var(--pg-accent)] hover:opacity-80"
              >
                {ar ? "تتبع طلبي" : "Suivre ma commande"}
              </a>
            </div>
          </div>
        )}
        <p className="text-xs sm:text-sm text-[var(--pg-muted)]">
          {ar
            ? "لا يوجد دفع عبر الإنترنت : سيتصل بك المحل لتأكيد السعر والتاريخ."
            : "Aucun paiement n’est demandé en ligne : la boutique vous rappelle pour confirmer."}
        </p>
      </section>
    );
  }

  return (
    <section
      dir={ar ? "rtl" : "ltr"}
      className="mt-8 rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5 sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="pg-kicker">{ar ? "طلب مباشر" : "COMMANDE EN LIGNE"}</span>
          <h2 className="text-xl font-bold text-[var(--pg-ink)]" style={{ fontFamily: "var(--ds-font-display)" }}>
            {ar ? "أطلب الآن" : "Passer une demande"}
          </h2>
        </div>
        <Tabs
          variant="segmented"
          idPrefix="vitrine-lang"
          ariaLabel="Langue"
          value={lang}
          onChange={setLang}
          tabs={[
            { id: "fr", label: "FR" },
            { id: "ar", label: "العربية" },
          ]}
        />
      </div>
      <p className="mt-1.5 text-sm text-[var(--pg-muted)]">
        {ar
          ? "اترك رقم هاتفك وسيتصل بك المحل لتأكيد السعر وموعد السحب. لا يوجد دفع عبر الإنترنت."
          : "Laissez vos coordonnées : la boutique vous rappelle pour confirmer le prix et la date. Aucun paiement n’est demandé en ligne."}
      </p>

      <form action={action} className="mt-5 grid gap-3.5 sm:grid-cols-2">
        <input type="hidden" name="sousDomaine" value={sousDomaine} />
        <input type="hidden" name="cleNavigateur" value={cle} />

        <label className={`${label} sm:col-span-2`}>
          {ar ? "الحلوى المطلوبة" : "Pâtisserie souhaitée"}
          <select name="cleRecette" required className={field} defaultValue={articles[0]?.cleNom ?? ""}>
            {articles.map((a) => (
              <option key={a.cleNom} value={a.cleNom}>
                {a.nom} — {a.prix}
              </option>
            ))}
          </select>
        </label>

        <label className={label}>
          {ar ? "الاسم الكامل" : "Votre nom"}
          <input name="nom" required minLength={2} maxLength={100} autoComplete="name" className={field} />
        </label>
        <label className={label}>
          {ar ? "رقم الهاتف" : "Téléphone"}
          <input
            name="telephone"
            required
            minLength={6}
            maxLength={40}
            inputMode="tel"
            autoComplete="tel"
            placeholder="0555 12 34 56"
            className={`${field} tabular-nums`}
          />
        </label>
        <label className={label}>
          {ar ? "تاريخ السحب المطلوب" : "Date souhaitée"}
          <input name="dateEvent" type="date" required min={aujourdhui} max={max} className={field} />
        </label>
        <label className={label}>
          {ar ? "عدد الحصص" : "Nombre de parts"}
          <input name="nbParts" type="number" required min={1} max={10000} defaultValue={8} className={`${field} tabular-nums`} />
        </label>
        <label className={`${label} sm:col-span-2`}>
          {ar ? "ملاحظات (الحساسية، الكتابة على الحلوى، وقت السحب…)" : "Précisions (allergies, décor, retrait…)"}
          <textarea name="note" maxLength={500} rows={3} className={field} />
        </label>

        <div className="sm:col-span-2 pt-1">
          <Button type="submit" variant="primary" size="pos" className="w-full sm:w-auto" loading={pending}>
            {pending ? "Envoi…" : ar ? "إرسال الطلب" : "Envoyer la demande"}
          </Button>
          {state.erreur && (
            <div className="mt-2.5">
              <FeedbackBanner tone="error">{state.erreur}</FeedbackBanner>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}
