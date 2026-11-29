"use client";

import { useActionState, useState, type FormEvent } from "react";
import { sauverEtablissement, type EtablissementState } from "@/lib/actions-etablissement";
import { type Etablissement } from "@/lib/etablissement";

const DEMO_ETABLISSEMENT_KEY = "patisgest.demo_etablissement.v1";
const field = "pg-input";
const label = "pg-field";

export default function EtablissementForm({
  etablissement,
  mode = "supabase",
}: {
  etablissement: Etablissement;
  mode?: "demo" | "supabase";
}) {
  const [state, action, pending] = useActionState(sauverEtablissement, {} as EtablissementState);
  const [demoLocal, setDemoLocal] = useState<Etablissement>(() => {
    if (mode !== "demo" || typeof window === "undefined") return etablissement;
    try {
      const raw = window.localStorage.getItem(DEMO_ETABLISSEMENT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Etablissement>;
        return {
          nom: parsed.nom?.trim() || etablissement.nom,
          adresse: parsed.adresse ?? etablissement.adresse,
          telephone: parsed.telephone ?? etablissement.telephone,
          nif: null,
          nis: null,
          rc: null,
        };
      }
    } catch {
      /* ignore */
    }
    return etablissement;
  });
  const [demoState, setDemoState] = useState<EtablissementState>({});

  const courant = mode === "demo" ? demoLocal : etablissement;
  const displayState = mode === "demo" ? demoState : state;

  function onDemoSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const nom = String(fd.get("nom") ?? "").trim();
    const adresse = String(fd.get("adresse") ?? "").trim();
    const telephone = String(fd.get("telephone") ?? "").trim();
    if (!nom) {
      setDemoState({ erreur: "Nom de la boutique requis." });
      return;
    }
    const next: Etablissement = {
      nom,
      adresse: adresse || null,
      telephone: telephone || null,
      nif: null,
      nis: null,
      rc: null,
    };
    try {
      window.localStorage.setItem(DEMO_ETABLISSEMENT_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event("patisgest-demo-etablissement"));
      setDemoLocal(next);
      setDemoState({ succes: "Informations enregistrées." });
    } catch {
      setDemoState({ erreur: "Enregistrement impossible." });
    }
  }

  return (
    <section className="pg-card pg-card-pad">
      <div className="pg-card-head">
        <div>
          <h2>Ma boutique</h2>
          <p>Nom et coordonnées affichés sur vos tickets.</p>
        </div>
      </div>

      <form
        action={mode === "demo" ? undefined : action}
        onSubmit={mode === "demo" ? onDemoSubmit : undefined}
        className="grid gap-3 sm:grid-cols-2"
      >
        <label className={`${label} sm:col-span-2`}>
          Nom de la boutique
          <input name="nom" required maxLength={100} defaultValue={courant.nom} className={field} />
        </label>
        <label className={label}>
          Adresse <span className="font-normal pg-muted">(facultatif)</span>
          <input name="adresse" maxLength={200} defaultValue={courant.adresse ?? ""} className={field} />
        </label>
        <label className={label}>
          Téléphone <span className="font-normal pg-muted">(facultatif)</span>
          <input name="telephone" maxLength={40} defaultValue={courant.telephone ?? ""} className={field} />
        </label>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
          <button disabled={pending} className="pg-button">
            {pending ? "Enregistrement…" : "Enregistrer"}
          </button>
          {displayState.erreur && <p role="alert" className="text-xs text-red-700">{displayState.erreur}</p>}
          {displayState.succes && <p role="status" className="text-xs text-emerald-700">{displayState.succes}</p>}
        </div>
      </form>
    </section>
  );
}
