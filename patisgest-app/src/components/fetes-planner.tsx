"use client";

/**
 * Guide Étape 7 — « Fêtes & Ramadan » (refonte).
 *
 * - 12 spécialités algériennes authentiques pré-tarifiées (DA 2025–2026) ;
 * - CRUD complet et persistant (localStorage par scope) ;
 * - simulateur financier complet : matières + MO + boîtes + gaz/huile ;
 * - comparaison directe « En stock vs Reste à acheter » ;
 * - copie presse-papier + envoi WhatsApp de la liste de courses.
 */
import { useEffect, useMemo, useState } from "react";
import {
  computeFeteFinancials,
  FETE_OCCASIONS,
  FETE_SPECIALTIES,
  formatMarketListText,
  whatsappTextUrl,
  type FeteStockSnapshot,
} from "@/lib/fetes-dz";
import { useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";
import { dinars } from "@/lib/workspace-data";
import { Icon } from "./workspace-icons";
import ConfirmDialog from "./confirm-dialog";

type OccasionFilter = "toutes" | (typeof FETE_OCCASIONS)[number]["id"];

const OCCASION_LABELS: Record<OccasionFilter, string> = {
  toutes: "Toutes les occasions",
  ...(Object.fromEntries(FETE_OCCASIONS.map((o) => [o.id, o.label])) as Record<Exclude<OccasionFilter, "toutes">, string>),
};

type PlanEntry = { id: string; specialiteId: string; quantite: number };
type CustomSpecialite = {
  id: string;
  nom: string;
  uniteVente: string;
  prixVenteUniteDa: number;
  saison: string;
};

const EMPTY_PLAN: PlanEntry[] = [];
const EMPTY_CUSTOM: CustomSpecialite[] = [];

export default function FetesPlanner({ stockSnapshot = {}, scopeKey = "fetes" }: { stockSnapshot?: FeteStockSnapshot; scopeKey?: string }) {
  const [occasion, setOccasion] = useState<OccasionFilter>("toutes");
  const plan = useSuiteLocal<PlanEntry[]>(`patisgest.fetes_plan.v1.${scopeKey}`, "patisgest-fetes-plan-updated", EMPTY_PLAN);
  const [ajoutOuvert, setAjoutOuvert] = useState(false);
  const [aSupprimer, setASupprimer] = useState<string | null>(null);
  const custom = useSuiteLocal<CustomSpecialite[]>(`patisgest.fetes_custom.v1.${scopeKey}`, "patisgest-fetes-custom-updated", EMPTY_CUSTOM);
  const [buyerPhone, setBuyerPhone] = useState("");
  const [copyFeedback, setCopyFeedback] = useState("");

  const allSpecs = useMemo(() => {
    const base = FETE_SPECIALTIES.map((s) => ({
      id: s.id,
      nom: s.nom,
      uniteVente: s.uniteVente,
      prixVenteUniteDa: s.prixVenteUniteDa,
      saisons: s.saisons as string[],
      custom: false,
    }));
    const extras = custom.map((c) => ({
      id: c.id,
      nom: c.nom,
      uniteVente: c.uniteVente,
      prixVenteUniteDa: c.prixVenteUniteDa,
      saisons: [c.saison],
      custom: true,
    }));
    return [...base, ...extras];
  }, [custom]);

  const visibleSpecs = useMemo(
    () => (occasion === "toutes" ? allSpecs : allSpecs.filter((s) => s.saisons.includes(occasion))),
    [allSpecs, occasion],
  );

  const planForSim = useMemo(() => {
    const qtyById = new Map(plan.map((p) => [p.specialiteId, p.quantite]));
    return allSpecs
      .map((s) => ({ specialiteId: s.id, quantite: qtyById.get(s.id) ?? 0 }))
      .filter((p) => p.quantite > 0);
  }, [plan, allSpecs]);

  const simulation = useMemo(() => computeFeteFinancials(planForSim, stockSnapshot), [planForSim, stockSnapshot]);

  const marketText = useMemo(() => formatMarketListText(simulation), [simulation]);
  const waUrl = useMemo(() => whatsappTextUrl(marketText, buyerPhone), [marketText, buyerPhone]);

  function qtyOf(id: string) {
    return plan.find((p) => p.specialiteId === id)?.quantite ?? 0;
  }

  function setQty(id: string, quantite: number) {
    const clean = Math.max(0, Math.round(quantite * 100) / 100);
    const next: PlanEntry[] =
      clean > 0
        ? [...plan.filter((p) => p.specialiteId !== id), { id: `plan-${id}`, specialiteId: id, quantite: clean }]
        : plan.filter((p) => p.specialiteId !== id);
    try {
      writeSuiteLocal(`patisgest.fetes_plan.v1.${scopeKey}`, "patisgest-fetes-plan-updated", next);
    } catch {
      setCopyFeedback("Plan non enregistré : stockage indisponible.");
    }
  }

  /**
   * Création d'une spécialité : un seul formulaire, pas quatre `window.prompt`
   * enchaînés. La version précédente perdait la saisie dès qu'un champ
   * manquait (un nom vide annulait le prix déjà tapé) et ne répondait pas du
   * tout en PWA/kiosque, où `prompt` est bloqué.
   */
  function ajouterSpecialite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const nom = String(fd.get("nom") ?? "").trim();
    const prix = Number(String(fd.get("prix") ?? "").replace(",", "."));
    const unite = String(fd.get("unite") ?? "").trim() || "kg";
    const saison = String(fd.get("saison") ?? "").trim() || "ramadan";
    if (nom.length < 2) {
      setCopyFeedback("Nom de spécialité trop court (2 caractères minimum).");
      return;
    }
    if (!Number.isFinite(prix) || prix <= 0) {
      setCopyFeedback("Prix de vente invalide.");
      return;
    }
    if (!FETE_OCCASIONS.some((o) => o.id === saison)) {
      setCopyFeedback("Occasion inconnue.");
      return;
    }
    const next: CustomSpecialite[] = [
      ...custom,
      { id: `custom-${crypto.randomUUID().slice(0, 8)}`, nom, uniteVente: unite, prixVenteUniteDa: Math.round(prix), saison },
    ];
    try {
      writeSuiteLocal(`patisgest.fetes_custom.v1.${scopeKey}`, "patisgest-fetes-custom-updated", next);
      setAjoutOuvert(false);
      setCopyFeedback("");
    } catch {
      setCopyFeedback("Spécialité non enregistrée : stockage indisponible.");
    }
  }

  function removeCustom(id: string) {
    const next = custom.filter((c) => c.id !== id);
    try {
      writeSuiteLocal(`patisgest.fetes_custom.v1.${scopeKey}`, "patisgest-fetes-custom-updated", next);
      setQty(id, 0);
    } catch {
      setCopyFeedback("Suppression impossible : stockage indisponible.");
    }
  }

  async function copyMarketList() {
    try {
      await navigator.clipboard.writeText(marketText);
      setCopyFeedback("Liste copiée dans le presse-papier ✓");
    } catch {
      setCopyFeedback("Copie impossible : sélectionnez le texte manuellement.");
    }
    window.setTimeout(() => setCopyFeedback(""), 4000);
  }

  useEffect(() => () => setCopyFeedback(""), []);

  return (
    <div className="pg-stack">
      <section className="pg-card pg-card-pad pg-stack">
        <div className="pg-card-head">
          <div>
            <span className="pg-kicker">SPÉCIAL PÂTISSERIE ALGÉRIENNE · TARIFS 2025–2026</span>
            <h2>Préparer le Ramadan, l’Aïd, les Mariages</h2>
            <p className="text-sm pg-muted">
              12 spécialités authentiques pré-tarifiées. Ajustez les quantités : le simulateur calcule matières,
              main-d’œuvre, boîtes, gaz/huile — et compare votre stock au reste à acheter.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setAjoutOuvert((v) => !v)} className="pg-button pg-button-secondary text-xs">
              <Icon name="plus" size={14} /> Ajouter une spécialité
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  writeSuiteLocal(`patisgest.fetes_plan.v1.${scopeKey}`, "patisgest-fetes-plan-updated", []);
                } catch {
                  setCopyFeedback("Plan non remis à zéro : stockage indisponible.");
                }
              }}
              className="pg-button pg-button-secondary text-xs"
            >
              Tout remettre à zéro
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer par occasion">
          {(Object.keys(OCCASION_LABELS) as OccasionFilter[]).map((key) => (
            <button key={key} type="button" onClick={() => setOccasion(key)} className="pg-segment-btn" data-active={occasion === key ? "true" : undefined}>
              {OCCASION_LABELS[key]}
            </button>
          ))}
        </div>

        {ajoutOuvert ? (
          <form onSubmit={ajouterSpecialite} className="pg-card pg-card-pad pg-stack" aria-label="Nouvelle spécialité">
            <div className="pg-card-head">
              <div>
                <h3>Nouvelle spécialité</h3>
                <p className="text-xs pg-muted">Elle rejoint la liste et le simulateur comme les spécialités pré-tarifées.</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="pg-field">
                Nom
                <input name="nom" className="pg-input" required minLength={2} maxLength={80} placeholder="Baklawa pistache" autoFocus />
              </label>
              <label className="pg-field">
                Prix de vente repère (DA / unité)
                <input name="prix" className="pg-input" type="number" min={1} step={1} required placeholder="4200" inputMode="numeric" />
              </label>
              <label className="pg-field">
                Unité de vente
                <input name="unite" className="pg-input" list="fetes-unites" defaultValue="kg" maxLength={20} />
                <datalist id="fetes-unites">
                  <option value="kg" />
                  <option value="plateau" />
                  <option value="pièce" />
                  <option value="boîte" />
                </datalist>
              </label>
              <label className="pg-field">
                Occasion
                <select name="saison" className="pg-input" defaultValue="ramadan">
                  {FETE_OCCASIONS.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="pg-button pg-button-primary">Ajouter</button>
              <button type="button" className="pg-button pg-button-secondary" onClick={() => setAjoutOuvert(false)}>Annuler</button>
            </div>
          </form>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visibleSpecs.map((spec) => {
            const q = qtyOf(spec.id);
            return (
              <div key={spec.id} className="flex flex-col justify-between gap-3 rounded-xl border p-3.5" style={{ background: q > 0 ? "var(--pg-tint)" : "var(--pg-subtle)" }}>
                <div>
                  <strong className="block text-sm">{spec.nom}</strong>
                  <span className="text-xs pg-muted">
                    Prix vente repère : {dinars(spec.prixVenteUniteDa, false)} / {spec.uniteVente}
                    {spec.custom ? " · personnalisée" : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setQty(spec.id, q - 1)} className="pg-icon-button" aria-label={`Diminuer ${spec.nom}`}>−</button>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={q}
                    onChange={(e) => setQty(spec.id, Number(e.target.value) || 0)}
                    className="pg-input w-24 text-center"
                    aria-label={`Quantité ${spec.nom}`}
                  />
                  <button type="button" onClick={() => setQty(spec.id, q + 1)} className="pg-icon-button" aria-label={`Augmenter ${spec.nom}`}>+</button>
                  <span className="text-xs font-bold pg-muted">{spec.uniteVente}</span>
                  {spec.custom && (
                    <button type="button" onClick={() => setASupprimer(spec.id)} className="pg-button pg-button-danger ml-auto text-xs" aria-label={`Supprimer ${spec.nom}`}>
                      Supprimer
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <ConfirmDialog
        open={aSupprimer !== null}
        destructif
        titre="Supprimer cette spécialité ?"
        message="Elle disparaîtra de la liste et du simulateur. Les spécialités pré-tarifées ne sont jamais supprimées, seulement les vôtres."
        libelleConfirmer="Supprimer"
        libelleAnnuler="Conserver"
        onConfirm={() => {
          const cible = aSupprimer;
          setASupprimer(null);
          if (cible) removeCustom(cible);
        }}
        onCancel={() => setASupprimer(null)}
      />

      {/* Simulateur financier complet */}
      <section className="pg-card pg-card-pad pg-stack">
        <div className="pg-card-head">
          <div>
            <h3>Simulateur financier complet</h3>
            <p className="text-xs pg-muted">Matières + main-d’œuvre + boîtes + gaz/huile, comparé à votre stock</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="pg-badge" data-tone="info">CA estimé : {dinars(simulation.chiffreAffairesDa, false)}</span>
            <span className="pg-badge" data-tone="warning">Coût complet : {dinars(simulation.coutCompletDa, false)}</span>
            <span className="pg-badge" data-tone={simulation.beneficeNetDa >= 0 ? "success" : "danger"}>
              Bénéfice net : {dinars(simulation.beneficeNetDa, false)}
              {simulation.margePct != null ? ` (${simulation.margePct} %)` : ""}
            </span>
          </div>
        </div>

        {simulation.lignes.length === 0 ? (
          <p className="text-sm pg-muted">Sélectionnez au moins une spécialité ci-dessus pour lancer la simulation.</p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-4">
              <div className="rounded-xl border p-3 text-sm" style={{ background: "var(--pg-subtle)" }}><small className="pg-muted">Matières</small><br /><b>{dinars(simulation.totalMatieresDa, false)}</b></div>
              <div className="rounded-xl border p-3 text-sm" style={{ background: "var(--pg-subtle)" }}><small className="pg-muted">Main-d’œuvre</small><br /><b>{dinars(simulation.totalMainOeuvreDa, false)}</b></div>
              <div className="rounded-xl border p-3 text-sm" style={{ background: "var(--pg-subtle)" }}><small className="pg-muted">Boîtes</small><br /><b>{dinars(simulation.totalBoitesDa, false)}</b></div>
              <div className="rounded-xl border p-3 text-sm" style={{ background: "var(--pg-subtle)" }}><small className="pg-muted">Gaz / huile</small><br /><b>{dinars(simulation.totalGazHuileDa, false)}</b></div>
            </div>

            <div className="overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="border-b p-2 text-xs pg-muted">Ingrédient</th>
                    <th className="border-b p-2 text-xs pg-muted">Besoin total</th>
                    <th className="border-b p-2 text-xs pg-muted">En stock</th>
                    <th className="border-b p-2 text-xs pg-muted">Reste à acheter</th>
                    <th className="border-b p-2 text-xs pg-muted text-right">Coût à acheter</th>
                  </tr>
                </thead>
                <tbody>
                  {simulation.ingredients.map((i) => (
                    <tr key={`${i.nom}-${i.unite}`}>
                      <td className="border-b p-2 font-semibold">{i.nom}</td>
                      <td className="border-b p-2">{i.besoinTotal} {i.unite}</td>
                      <td className="border-b p-2">{i.enStock} {i.unite}</td>
                      <td className="border-b p-2 font-bold" style={{ color: i.aAcheter > 0 ? "var(--pg-warn, #b45309)" : "var(--pg-ok, #047857)" }}>
                        {i.aAcheter} {i.unite}
                      </td>
                      <td className="border-b p-2 text-right">{dinars(i.coutAchatDa, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
              <label className="pg-field min-w-52 max-w-xs flex-1">
                WhatsApp acheteur / grossiste (optionnel)
                <input type="tel" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} placeholder="0550 00 00 00" className="pg-input" />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void copyMarketList()} className="pg-button pg-button-secondary">
                  <Icon name="print" size={14} /> Copier la liste
                </button>
                <a href={waUrl} target="_blank" rel="noopener noreferrer" className="pg-button">
                  Envoyer sur WhatsApp →
                </a>
              </div>
            </div>
            {copyFeedback && <p role="status" className="text-sm">{copyFeedback}</p>}
          </>
        )}
      </section>
    </div>
  );
}