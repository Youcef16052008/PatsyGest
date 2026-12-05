"use client";

/**
 * Guide Étape 4 — « Retour ou avoir client » (refonte UI/UX).
 *
 * Deux modes de montage :
 * - `sessionMode="demo"` : carte visuelle, stepper tactile horizontal, motifs
 *   rapides, calcul DA en direct, historique local éditable/suppressible
 *   (store `patisgest-store` → addAvoir/updateAvoir/deleteAvoir) ;
 * - `sessionMode="supabase"` : même interface visuelle, mais l'enregistrement
 *   passe par l'action serveur `createAvoir` (RPC `enregistrer_avoir`).
 *
 * Le vendeur choisit toujours explicitement ce que devient la marchandise ;
 * aucune option n'est pré-sélectionnée.
 */
import { useActionState, useMemo, useRef, useState } from "react";
import { createAvoir, type AvoirState } from "@/lib/actions-caisse";
import {
  addAvoir,
  deleteAvoir,
  updateAvoir,
  type AvoirAction,
  type State,
} from "@/lib/patisgest-store";
import { DEMO_STORAGE_KEY } from "@/lib/demo-workspace";
import { dinars, type SaleSummary } from "@/lib/workspace-data";
import { Notice } from "./workspace-ui";
import ConfirmDialog from "./confirm-dialog";
import { Icon, type IconName } from "./workspace-icons";

type Vente = SaleSummary & { articleId?: string };

/**
 * Deux devenirs, pas trois : ce sont exactement les deux modes acceptés par
 * `public.enregistrer_avoir` (migration 41/58, contrainte `avoirs.mode`).
 * Une carte « Échange / Remboursement » existait ici et n'était honorée qu'en
 * démonstration : en mode connecté, la base refusait le mode et l'écran
 * affichait une erreur technique. Un échange se saisit comme une vente puis un
 * avoir de remise en stock — deux opérations tracées, pas un troisième mode.
 */
const ACTIONS: { value: AvoirAction; label: string; detail: string; icon: IconName; tone: string }[] = [
  { value: "remise_stock", label: "Remise en stock", detail: "Le produit redevient vendable (lot de retour tracé).", icon: "box", tone: "emerald" },
  { value: "destruction", label: "Destruction / Perte", detail: "Le produit sort du stock ; la perte est consignée.", icon: "alert", tone: "red" },
];

const MOTIFS_RAPIDES = ["Client a changé d'avis", "Produit tombé au sol", "Erreur de commande", "Produit abîmé", "Gâteau personnalisé non conservé"];

const clampQte = (value: number, max: number) => {
  const safe = Number.isFinite(value) ? value : 0;
  if (max > 0) return Math.min(Math.max(Math.round(safe * 1000) / 1000, 0.001), max);
  return Math.min(Math.max(Math.round(safe * 1000) / 1000, 0.001), 1000);
};

export default function AvoirForm({
  ventes,
  sessionMode = "supabase",
  demoState = null,
  onDemoSave = null,
}: {
  ventes: Vente[];
  sessionMode?: "supabase" | "demo";
  demoState?: State | null;
  onDemoSave?: ((next: State) => boolean) | null;
}) {
  const isDemo = sessionMode === "demo" && demoState !== null && onDemoSave !== null;
  const [actionState, action, pending] = useActionState<AvoirState, FormData>(createAvoir, {});
  const formRef = useRef<HTMLFormElement>(null);
  const [venteId, setVenteId] = useState("");
  // L'avoir se rattache à la vente d'origine ; la boutique affichée est celle
  // du ticket pour que le vendeur ne se trompe pas de site en multi-boutiques.

  const [mode, setMode] = useState<"" | AvoirAction>("");
  const [qte, setQte] = useState("1");
  const [motif, setMotif] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  // Suppression d'un avoir local : confirmation dans le DOM (pas de window.confirm).
  const [avoirASupprimer, setAvoirASupprimer] = useState<string | null>(null);
  // Modification du motif : formulaire en ligne (pas de window.prompt, bloqué en kiosque).
  const [motifEnEdition, setMotifEnEdition] = useState<{ id: string; valeur: string } | null>(null);

  const vente = ventes.find((v) => v.id === venteId) ?? null;
  const produit = vente?.items[0];
  const maxQte = produit?.quantity ?? 0;
  const qteNum = Number(qte.replace(",", ".")) || 0;

  // Historique local (démo uniquement) : avoirs du store + ventes éligibles.
  const historique = useMemo(() => {
    if (!isDemo || !demoState) return [];
    return (demoState.avoirs ?? []).map((a) => {
      const article = demoState.articles.find((x) => x.id === a.articleId);
      const venteOrigine = demoState.sales.find((s) => s.id === a.saleId);
      return {
        id: a.id,
        date: a.date,
        label: `${article?.nom ?? "Article"} × ${a.qty}`,
        motif: a.motif,
        action: a.action,
        montantDa: a.montantDa,
        numero: venteOrigine?.numero ?? venteOrigine?.id ?? "—",
      };
    });
  }, [isDemo, demoState]);

  const montantEstime = vente ? (vente.totalTTC * Math.min(qteNum, maxQte || qteNum)) / Math.max(1, maxQte || 1) : 0;

  function step(delta: number) {
    setQte((current) => String(clampQte((Number(current.replace(",", ".")) || 0) + delta, maxQte || Infinity)));
  }
  function tout() {
    if (maxQte > 0) setQte(String(maxQte));
  }

  function submitDemo() {
    setFeedback(null);
    if (!demoState || !onDemoSave) return;
    if (!vente) {
      setFeedback({ kind: "error", message: "Choisissez la vente concernée." });
      return;
    }
    if (!mode) {
      setFeedback({ kind: "error", message: "Précisez ce que devient la marchandise." });
      return;
    }
    if (motif.trim().length < 3) {
      setFeedback({ kind: "error", message: "Indiquez le motif du retour (au moins 3 caractères)." });
      return;
    }
    try {
      const targetArticle =
        demoState.articles.find((a) => a.id === vente.articleId)?.id ??
        demoState.articles.find((a) => a.niveau === "produit" && a.nom === (produit?.name ?? ""))?.id ??
        null;
      if (!targetArticle) {
        setFeedback({ kind: "error", message: "Article de la vente introuvable dans le stock local." });
        return;
      }
      const next = addAvoir(demoState, {
        saleId: vente.id,
        articleId: targetArticle,
        qty: clampQte(qteNum, maxQte || Infinity),
        motif: motif.trim(),
        action: mode as AvoirAction,
        montantDa: montantEstime,
        recordedBy: "Propriétaire",
      });
      if (onDemoSave(next)) {
        setFeedback({
          kind: "success",
          message: `Avoir enregistré : ${mode === "remise_stock" ? "remis en stock" : "destruction consignée"} — ${dinars(montantEstime)}.`,
        });
        setMode("");
        setQte("1");
        setMotif("");
        setVenteId("");
      } else {
        setFeedback({ kind: "error", message: "Enregistrement local impossible." });
      }
    } catch (error) {
      setFeedback({ kind: "error", message: error instanceof Error ? error.message : "Avoir refusé." });
    }
  }

  function editHistorique(entryId: string, patch: { motif?: string; montantDa?: number }) {
    setFeedback(null);
    if (!demoState || !onDemoSave) return;
    try {
      const next = updateAvoir(demoState, entryId, patch);
      onDemoSave(next);
    } catch (error) {
      setFeedback({ kind: "error", message: error instanceof Error ? error.message : "Modification impossible." });
    }
  }

  function removeHistorique(entryId: string) {
    setFeedback(null);
    if (!demoState || !onDemoSave) return;
    try {
      const next = deleteAvoir(demoState, entryId);
      onDemoSave(next);
    } catch (error) {
      setFeedback({ kind: "error", message: error instanceof Error ? error.message : "Suppression impossible." });
    }
  }

  return (
    <form ref={formRef} action={isDemo ? undefined : action} className="pg-stack">
      {/* Sélecteur de vente */}
      <div className="pg-field">
        <label htmlFor="avoir-vente">Vente concernée</label>
        <select
          id="avoir-vente"
          name={isDemo ? undefined : "venteId"}
          required
          value={venteId}
          onChange={(e) => {
            setVenteId(e.target.value);
            setQte("1");
          }}
        >
          <option value="">— Choisir le ticket —</option>
          {ventes.map((v) => (
            <option key={v.id} value={v.id}>
              {v.numero ?? "Ticket"} · {(v.items[0]?.name ?? "Vente")} · {dinars(v.totalTTC)}
            </option>
          ))}
        </select>
        {isDemo && vente ? <input type="hidden" name="articleId" value={vente.articleId ?? ""} /> : null}
        {vente ? (
          <p className="pg-muted">
            Boutique du ticket : <b>{vente.site || "—"}</b> · le retour réintègre le stock de cette boutique.
          </p>
        ) : null}
      </div>

      {/* Cartes visuelles : que devient la marchandise ? */}
      <fieldset className="pg-avoir-cards" aria-label="Que devient la marchandise ?">
        <legend className="pg-avoir-legend">Que devient la marchandise ?</legend>
        <div className="pg-avoir-card-grid">
          {ACTIONS.map((option) => {
            const active = mode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`pg-avoir-card${active ? " pg-avoir-card-active" : ""}`}
                data-tone={option.tone}
                aria-pressed={active}
                onClick={() => setMode(active ? "" : option.value)}
              >
                <span className="pg-avoir-card-icon"><Icon name={option.icon} size={22} /></span>
                <b>{option.label}</b>
                <small>{option.detail}</small>
                {active && <input type="radio" name="mode" value={option.value} defaultChecked readOnly className="sr-only" tabIndex={-1} />}
              </button>
            );
          })}
        </div>
        {!mode ? <p className="pg-muted">Choisissez explicitement : aucun devenir n’est appliqué par défaut.</p> : null}
        {!isDemo && mode ? <input type="hidden" name="mode" value={mode} /> : null}
      </fieldset>

      {/* Stepper tactile horizontal */}
      {vente ? (
        <div className="pg-field">
          <label htmlFor="avoir-qte">
            Quantité rendue{maxQte > 0 ? ` (vendu : ${maxQte})` : ""}
          </label>
          <div className="pg-stepper" role="group" aria-label="Ajuster la quantité">
            <button type="button" className="pg-stepper-btn" aria-label="Retirer une unité" onClick={() => step(-1)}>−1</button>
            <input
              id="avoir-qte"
              name={isDemo ? undefined : "qte"}
              type="number"
              step="0.001"
              min="0.001"
              max={maxQte > 0 ? maxQte : undefined}
              value={qte}
              onChange={(e) => setQte(e.target.value)}
              required
            />
            <button type="button" className="pg-stepper-btn" aria-label="Ajouter une unité" onClick={() => step(1)}>+1</button>
            <button type="button" className="pg-stepper-btn pg-stepper-wide" disabled={maxQte <= 0} onClick={tout}>Tout</button>
          </div>
          <p className="pg-muted">
            Le serveur refusera toute quantité supérieure à ce qui a été vendu, avoirs déjà enregistrés déduits.
          </p>
        </div>
      ) : (
        <input type="hidden" name="qte" value={qte} />
      )}

      {/* Motif + motifs rapides */}
      <div className="pg-field">
        <label htmlFor="avoir-motif">Motif</label>
        <input
          id="avoir-motif"
          name={isDemo ? undefined : "motif"}
          required
          minLength={3}
          maxLength={500}
          placeholder="Ex. : client a changé d'avis, produit tombé, erreur de saisie…"
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
        />
        <div className="pg-motif-chips" aria-label="Motifs rapides">
          {MOTIFS_RAPIDES.map((m) => (
            <button key={m} type="button" className={`pg-chip${motif === m ? " pg-chip-active" : ""}`} onClick={() => setMotif(m)}>
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Calcul DA en direct */}
      {vente && qteNum > 0 ? (
        <p className="pg-avoir-live" role="status">
          Remboursement estimé : <b>{dinars(montantEstime)}</b> sur {dinars(vente.totalTTC)} vendus
          {maxQte > 0 ? ` · ${Math.min(qteNum, maxQte)} / ${maxQte} article(s)` : ""}
        </p>
      ) : null}

      {isDemo ? (
        <button type="button" className="pg-button pg-button-primary" onClick={submitDemo}>
          Enregistrer l’avoir
        </button>
      ) : (
        <button type="submit" className="pg-button pg-button-primary" disabled={pending}>
          {pending ? "Enregistrement…" : "Enregistrer l'avoir"}
        </button>
      )}

      {isDemo ? (
        feedback ? <Notice kind={feedback.kind}>{feedback.message}</Notice> : null
      ) : (
        <>
          {actionState.erreur ? <Notice kind="error">{actionState.erreur}</Notice> : null}
          {actionState.succes ? (
            <Notice kind="success">
              {actionState.succes}
              {actionState.totalTtc !== undefined ? (
                <> Montant de l’avoir : <b>{dinars(actionState.totalTtc)}</b> (prix de la vente d’origine).</>
              ) : null}
            </Notice>
          ) : null}
        </>
      )}

      {/* Historique éditable / supprimable (démo) */}
      {isDemo && historique.length > 0 ? (
        <details className="pg-disclosure">
          <summary><b>Historique des avoirs</b> <small>({historique.length} enregistrement(s))</small></summary>
          <ul className="pg-avoir-history">
            {historique.map((entry) => (
              <li key={entry.id} className="pg-avoir-history-row">
                <div>
                  <b>{entry.label}</b>
                  <small>
                    {entry.date} · ticket {entry.numero} · {entry.motif} ·{" "}
                    {entry.action === "remise_stock" ? "remis en stock" : entry.action === "destruction" ? "détruit" : "échangé/remboursé"} · {dinars(entry.montantDa)}
                  </small>
                </div>
                {motifEnEdition?.id === entry.id ? (
                  <form
                    className="pg-avoir-history-edit"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const valeur = motifEnEdition.valeur.trim();
                      if (valeur.length < 3) {
                        setFeedback({ kind: "error", message: "Le motif doit contenir au moins 3 caractères." });
                        return;
                      }
                      editHistorique(entry.id, { motif: valeur });
                      setMotifEnEdition(null);
                    }}
                  >
                    <label className="sr-only" htmlFor={`avoir-motif-${entry.id}`}>Nouveau motif</label>
                    <input
                      id={`avoir-motif-${entry.id}`}
                      className="pg-input"
                      maxLength={200}
                      value={motifEnEdition.valeur}
                      onChange={(e) => setMotifEnEdition({ id: entry.id, valeur: e.target.value })}
                      autoFocus
                    />
                    <button type="submit" className="pg-button pg-button-primary">Enregistrer</button>
                    <button type="button" className="pg-button pg-button-secondary" onClick={() => setMotifEnEdition(null)}>Annuler</button>
                  </form>
                ) : null}
                <div className="pg-avoir-history-actions">
                  <button
                    type="button"
                    className="pg-button pg-button-secondary"
                    aria-expanded={motifEnEdition?.id === entry.id}
                    onClick={() =>
                      setMotifEnEdition((current) =>
                        current?.id === entry.id ? null : { id: entry.id, valeur: entry.motif },
                      )
                    }
                  >
                    Modifier
                  </button>
                  <button type="button" className="pg-button pg-button-danger" onClick={() => setAvoirASupprimer(entry.id)}>
                    Supprimer
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <ConfirmDialog
        open={avoirASupprimer !== null}
        destructif
        titre="Supprimer cet avoir local ?"
        message="L’avoir disparaîtra de l’historique de démonstration de cet appareil. En mode connecté, un avoir enregistré au serveur ne se supprime jamais : il se corrige par un nouvel avoir tracé."
        libelleConfirmer="Supprimer l’avoir"
        libelleAnnuler="Conserver"
        onConfirm={() => {
          const cible = avoirASupprimer;
          setAvoirASupprimer(null);
          if (cible) removeHistorique(cible);
        }}
        onCancel={() => setAvoirASupprimer(null)}
      />

      <p className="pg-muted">
        Un avoir ne supprime pas la vente d’origine : il la corrige. C’est ce qui permet de justifier un écart de caisse lors d’un contrôle.
      </p>
      <p className="pg-muted">
        Limite connue : la base ne mémorise pas avec quel moyen un avoir a été remboursé. Seuls les avoirs
        rattachés à une vente en espèces sont donc déduits du tiroir ; un avoir rendu en carte ou en
        BaridiMob n’est pas soustrait du comptage d’espèces.
      </p>
    </form>
  );
}