"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { importerPackPatisserieDz, sauverBoutiqueExpress } from "@/lib/actions-onboarding";
import {
  filterPackByActivityAndVat,
  type StarterDzActivity,
  type StarterVatRegime,
} from "@/lib/pack-patisserie-dz";

import {
  ALGERIAN_CLASSICS_15,
  computeClassicShock,
  readStarterFocusMode,
  STARTER_FOCUS_EVENT,
  writeStarterFocusMode,
} from "@/lib/dz-terrain-engine";
import { useSyncExternalStore } from "react";

function subscribeStarterFocus(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STARTER_FOCUS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STARTER_FOCUS_EVENT, cb);
  };
}

export default function ExpressOnboarding({
  initialShopName,
  mode,
  onDemoImportPack,
}: {
  initialShopName: string;
  mode: "supabase" | "demo";
  onDemoImportPack?: (activity: StarterDzActivity, tvaRegime: StarterVatRegime) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [shopName, setShopName] = useState(initialShopName);
  const [phone, setPhone] = useState("");
  const [activity, setActivity] = useState<StarterDzActivity>("mixte");
  const [tvaRegime, setTvaRegime] = useState<StarterVatRegime>("ifu_0");
  const [feedback, setFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const starterFocus = useSyncExternalStore(subscribeStarterFocus, readStarterFocusMode, () => true);

  const eclairShock = computeClassicShock(
    ALGERIAN_CLASSICS_15.find((c) => c.id === "dz-eclair") ?? ALGERIAN_CLASSICS_15[0],
    26,
  );

  function toggleStarterFocus() {
    const next = !starterFocus;
    writeStarterFocusMode(next);
    setFeedback({
      kind: "success",
      text: next
        ? "Mode Essentiel activé : le menu reste focalisé sur Tableau de bord, Caisse, Commandes gâteaux et Calcul & Prix."
        : "Mode Atelier complet activé : Stocks, Recettes, Production, Multi-boutiques et SIG sont maintenant visibles.",
    });
  }

  function saveStep1() {
    setFeedback(null);
    if (shopName.trim().length < 2) {
      setFeedback({ kind: "error", text: "Entrez le nom de votre boutique." });
      return;
    }
    if (mode === "demo") {
      setStep(2);
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      fd.set("nom", shopName.trim());
      fd.set("telephone", phone.trim());
      const res = await sauverBoutiqueExpress({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setStep(2);
      }
    });
  }

  function importPack() {
    setFeedback(null);
    if (mode === "demo") {
      onDemoImportPack?.(activity, tvaRegime);
      setFeedback({
        kind: "success",
        text: `${selectedPack.length} produits et ingrédients ajoutés !`,
      });
      setStep(3);
      return;
    }
    startTransition(async () => {
      const res = await importerPackPatisserieDz(activity, tvaRegime);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({ kind: "success", text: res.succes ?? "Pack importé !" });
        setStep(3);
      }
    });
  }

  const selectedPack = filterPackByActivityAndVat(activity, tvaRegime);
  const produitsPack = selectedPack.filter((p) => p.niveau === "produit");

  return (
    <section className="pg-card pg-card-pad pg-stack" aria-label="Démarrage rapide en 10 minutes">
      <div className="pg-card-head">
        <div>
          <p className="text-xs font-medium pg-muted">
            Mode Essentiel actif par défaut · Étape {step} / 3 · Données privées &amp; exportables
          </p>
          <h2>Démarrez simplement avec les 4 repères essentiels</h2>
          <p>
            Pas besoin de tout saisir aujourd’hui : votre atelier démarre en vue légère (<strong>Tableau de bord</strong>,{" "}
            <strong>Caisse</strong>, <strong>Commandes gâteaux</strong> et <strong>Calcul &amp; Prix</strong>).
          </p>
        </div>
        <button
          type="button"
          onClick={toggleStarterFocus}
          className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
        >
          {starterFocus ? "Afficher tout l’atelier" : "Revenir au Mode Essentiel"}
        </button>
      </div>

      {/* Déclic Rentabilité en 5 secondes */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 text-sm"
        style={{ background: "var(--pg-subtle)" }}
      >
        <div className="space-y-0.5">
          <strong className="block">Exemple réel · Déclic rentabilité en 5 minutes</strong>
          <span className="pg-muted tabular-nums">
            {eclairShock.item.name} vendu {eclairShock.item.typicalSellingPriceDa} DA : avec matières ({eclairShock.item.typicalRawCostDa} DA) + caissette ({eclairShock.packagingDa} DA) + charges fixes/équipe ({eclairShock.overheadDa} DA), coût complet ={" "}
            <strong>{eclairShock.fullCostDa} DA</strong> (marge nette{" "}
            <strong>{eclairShock.netMarginDa} DA</strong>).
          </span>
        </div>
        <Link href="/simulation" className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0">
          Vérifier mes 15 classiques DZ →
        </Link>
      </div>

      {feedback && (
        <div className="pg-notice" data-kind={feedback.kind}>
          {feedback.text}
        </div>
      )}

      {step === 1 && (
        <div className="grid gap-3 sm:grid-cols-2 items-end">
          <label className="pg-field">
            Nom de votre boutique
            <input
              type="text"
              className="pg-input"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="Ex : Pâtisserie El Bahdja"
            />
          </label>
          <label className="pg-field">
            Téléphone WhatsApp (optionnel)
            <input
              type="tel"
              className="pg-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0550 00 00 00"
            />
          </label>
          <div className="sm:col-span-2 flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={saveStep1} className="pg-button">
              {pending ? "Enregistrement…" : "Continuer →"}
            </button>
            <button type="button" onClick={() => setStep(2)} className="pg-button pg-button-secondary">
              Passer cette étape
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="pg-stack">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="pg-field">
              Votre activité
              <select
                className="pg-input"
                value={activity}
                onChange={(e) => setActivity(e.target.value as StarterDzActivity)}
              >
                <option value="mixte">Tout : Boulangerie + Viennoiserie + Pâtisserie + Cake</option>
                <option value="viennoiserie">Viennoiserie</option>
                <option value="boulangerie">Boulangerie</option>
                <option value="patisserie">Pâtisserie &amp; Orientale</option>
                <option value="cake_shop">Cake Shop &amp; Gâteaux sur mesure</option>
              </select>
            </label>
            <label className="pg-field">
              Régime TVA (Algérie · LF 2026)
              <select
                className="pg-input"
                value={tvaRegime}
                onChange={(e) => setTvaRegime(e.target.value as StarterVatRegime)}
              >
                <option value="ifu_0">Artisan IFU — 0 % TVA (prix direct en DA)</option>
                <option value="reel_dz">Régime Réel — TVA Algérie (0 % pain / 9 % / 19 %)</option>
              </select>
            </label>
          </div>
          <p className="text-xs pg-muted leading-relaxed tabular-nums">
            <strong>Inclus ({produitsPack.length} produits) :</strong>{" "}
            {produitsPack
              .map((p) => `${p.nom} (${p.prixDa} DA${tvaRegime === "reel_dz" ? `, TVA ${p.tva}%` : ""})`)
              .join(" · ")}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={importPack} className="pg-button">
              {pending ? "Import en cours…" : "Importer ce pack en 1 clic"}
            </button>
            <Link href="/simulation" className="pg-button pg-button-secondary">
              Calculer mes prix d’abord
            </Link>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4" style={{ background: "var(--pg-subtle)" }}>
          <div>
            <strong className="block">Votre atelier est prêt !</strong>
            <span className="text-sm pg-muted">
              Encaissez au comptoir, prenez une commande WhatsApp ou vérifiez vos marges réelles dans Calcul &amp; Prix.
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/caisse" className="pg-button">
              Ouvrir la caisse →
            </Link>
            <Link href="/cake-design" className="pg-button pg-button-secondary">
              Commandes gâteaux
            </Link>
            <Link href="/simulation" className="pg-button pg-button-secondary">
              Calcul &amp; Prix
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
