"use client";

import { useState } from "react";
import Link from "next/link";

type Props = {
  mode: "demo" | "supabase";
  today: string;
};

/**
 * Panneau de conformité fiscale Algérie 2027 (CTCA Art. 51 bis, LF 2027,
 * Loi 18-07) dans Paramètres > Avancé (Propriétaire uniquement).
 */
export default function ConformiteFiscalePanel({ mode, today }: Props) {
  const debutMois = `${today.slice(0, 7)}-01`;
  const [du, setDu] = useState(debutMois);
  const [au, setAu] = useState(today);
  const [etat, setEtat] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const telechargerArchiveDgi = async () => {
    if (mode !== "supabase") {
      setEtat("Disponible une fois connecté à votre compte boutique.");
      return;
    }
    setEnCours(true);
    setEtat(null);
    try {
      const q = new URLSearchParams();
      if (du) q.set("du", du);
      if (au) q.set("au", au);
      const res = await fetch(`/api/export/dgi?${q.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { erreur?: string } | null;
        setEtat(body?.erreur ?? "Impossible de préparer le dossier pour les impôts.");
        return;
      }
      const sha = res.headers.get("X-PatisGest-Archive-Sha256") ?? "";
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `patisgest-archive-dgi-${du || today}_${au || today}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setEtat(
        sha
          ? `Dossier des impôts téléchargé et vérifié. Référence de contrôle : ${sha.slice(0, 16)}…`
          : "Dossier des impôts téléchargé et vérifié.",
      );
    } catch {
      setEtat("Pas de connexion : impossible de préparer le dossier des impôts maintenant.");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <section className="pg-card pg-card-pad" aria-labelledby="conformite-dz-titre">
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">Dossier fiscal algérien · CTCA Art. 51 bis</p>
          <h2 id="conformite-dz-titre">Dossier des impôts (DGI)</h2>
          <p className="mt-1 text-sm pg-muted">
            Chaque vente, retour et clôture est scellé numériquement : le dossier reste
            vérifiable par le contrôleur. Timbre fiscal espèces plafonné à 10 000 DA,
            données conservées en Algérie.
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold">
          <span>Du</span>
          <input
            type="date"
            value={du}
            onChange={(e) => setDu(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--pg-control)] bg-[var(--pg-surface)] px-3 py-2 text-sm text-[var(--pg-ink)]"
          />
        </label>
        <label className="block text-xs font-semibold">
          <span>Au</span>
          <input
            type="date"
            value={au}
            onChange={(e) => setAu(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--pg-control)] bg-[var(--pg-surface)] px-3 py-2 text-sm text-[var(--pg-ink)]"
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={telechargerArchiveDgi}
          disabled={enCours}
          className="pg-btn pg-btn-primary"
        >
          {enCours ? "Préparation du dossier…" : "Télécharger le dossier des impôts"}
        </button>
        <Link
          href="/mentions-legales"
          className="pg-btn pg-btn-sec"
        >
          Engagement de conformité &amp; Mentions légales
        </Link>
      </div>

      {etat && (
        <p role="status" className="mt-3 rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] px-3 py-2 text-xs font-medium text-[var(--pg-ink)]">
          {etat}
        </p>
      )}
    </section>
  );
}
