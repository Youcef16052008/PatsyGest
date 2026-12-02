"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  DEFAULT_SCHEDULE,
  loadStaffAccessState,
  saveStaffAccessState,
  STAFF_ACCESS_EVENT,
  type AccessRequest,
  type StaffAccessState,
  type StaffAccount,
  type StaffRole,
} from "@/lib/staff-access";
import { enregistrerAccesEquipe } from "@/lib/actions-equipe-acces";
import { Notice } from "./workspace-ui";

export type BoutiqueOption = {
  id: string;
  nom: string;
  type: string;
};

export default function BoutiqueStaffManager({
  scopeKey,
  boutiques,
  defaultOwnerPhone = "",
  initialAccounts,
  mode = "supabase",
}: {
  scopeKey: string;
  boutiques: BoutiqueOption[];
  defaultOwnerPhone?: string;
  initialAccounts?: StaffAccount[] | null;
  mode?: "demo" | "supabase";
}) {
  const boutiqueList = boutiques.filter((b) => b.type === "boutique");
  const effectiveBoutiques = boutiqueList.length > 0 ? boutiqueList : boutiques;

  const [state, setState] = useState<StaffAccessState>(() => ({
    ownerPhone: defaultOwnerPhone,
    accounts: Array.isArray(initialAccounts) ? initialAccounts : [],
    requests: [],
  }));
  const [loaded, setLoaded] = useState(Boolean(Array.isArray(initialAccounts)));
  const [feedback, setFeedback] = useState("");
  const [ownerPhoneInput, setOwnerPhoneInput] = useState(defaultOwnerPhone);

  // Formulaire nouvel employé
  const [selectedBoutiqueId, setSelectedBoutiqueId] = useState(effectiveBoutiques[0]?.id ?? "");
  const [role, setRole] = useState<StaffRole>("vendeur");
  const [nom, setNom] = useState("");
  const [email, setEmail] = useState("");
  const [scheduleEnabled, setScheduleEnabled] = useState(DEFAULT_SCHEDULE.enabled);
  const [startTime, setStartTime] = useState(DEFAULT_SCHEDULE.startTime);
  const [endTime, setEndTime] = useState(DEFAULT_SCHEDULE.endTime);
  const [requireFirstApproval, setRequireFirstApproval] = useState(true);

  useEffect(() => {
    const sync = (fromServer = false) => {
      const local = loadStaffAccessState(scopeKey);
      const hasServerAccounts = mode === "supabase" && Array.isArray(initialAccounts);
      const accounts = fromServer && hasServerAccounts
        ? initialAccounts
        : hasServerAccounts && local.accounts.length === 0
          ? initialAccounts
          : local.accounts;
      const ownerPhone = fromServer && defaultOwnerPhone
        ? defaultOwnerPhone
        : local.ownerPhone || defaultOwnerPhone;
      const next: StaffAccessState = {
        ownerPhone,
        accounts,
        requests: local.requests,
      };
      setState(next);
      setOwnerPhoneInput(ownerPhone);
      if (fromServer && hasServerAccounts) {
        saveStaffAccessState(scopeKey, next);
      }
      setLoaded(true);
    };
    sync(true);
    const onExternal = () => sync(false);
    window.addEventListener("storage", onExternal);
    window.addEventListener(STAFF_ACCESS_EVENT, onExternal);
    return () => {
      window.removeEventListener("storage", onExternal);
      window.removeEventListener(STAFF_ACCESS_EVENT, onExternal);
    };
  }, [scopeKey, defaultOwnerPhone, initialAccounts, mode]);

  /**
   * Enregistre localement (cache d'affichage) PUIS côté base.
   *
   * Le localStorage ne décide plus rien : `patisgest_verifier_acces_equipe()`
   * (migration 59) est la seule autorité, et la migration 63 synchronise aussi
   * la lecture des règles et du téléphone patron sur tous les appareils.
   */
  function persist(next: StaffAccessState, msg?: string, syncPhone = false) {
    setState(next);
    saveStaffAccessState(scopeKey, next);
    if (mode === "supabase") {
      void enregistrerAccesEquipe(
        next.accounts.map((a) => ({
          email: a.email,
          nom: a.nom,
          role: a.role,
          site_id: a.boutiqueId,
          boutique_nom: a.boutiqueNom,
          actif: a.active,
          premiere_connexion_approuvee: a.firstLoginApproved,
          horaire_actif: a.schedule.enabled,
          horaire_debut: a.schedule.startTime,
          horaire_fin: a.schedule.endTime,
          acces_temporaire_jusqu: a.tempAccessUntil ?? null,
        })),
        syncPhone ? next.ownerPhone : undefined,
      ).then((res) => {
        if (!res.ok) {
          setFeedback(
            `Enregistrement serveur impossible (${res.erreur ?? "erreur inconnue"}) : la modification n’est PAS appliquée à l’accès réel.`,
          );
        } else if (res.avertissement) {
          setFeedback(res.avertissement);
        }
      });
    }
    if (msg) setFeedback(msg);
  }

  function handleSaveOwnerPhone(e: FormEvent) {
    e.preventDefault();
    persist(
      { ...state, ownerPhone: ownerPhoneInput.trim() },
      "Numéro du propriétaire enregistré pour les demandes WhatsApp / SMS.",
      true,
    );
  }

  function handleAddStaff(e: FormEvent) {
    e.preventDefault();
    const cleanNom = nom.trim();
    const cleanEmail = email.trim().toLowerCase();
    // S02-F001 : plus aucun mot de passe n'est saisi ni conservé ici. Le
    // compte est créé par le circuit d'invitation ; l'écran ne fait
    // qu'accorder ou retirer l'accès (actif, horaires, première connexion).
    if (!cleanNom || !cleanEmail) {
      setFeedback("Nom et email requis.");
      return;
    }
    if (state.accounts.some((a) => a.email.toLowerCase() === cleanEmail)) {
      setFeedback("Cet email est déjà utilisé par un membre de votre équipe.");
      return;
    }
    const targetBoutique =
      effectiveBoutiques.find((b) => b.id === selectedBoutiqueId) ?? effectiveBoutiques[0];
    const newAccount: StaffAccount = {
      id: crypto.randomUUID(),
      nom: cleanNom,
      email: cleanEmail,
      role,
      boutiqueId: targetBoutique?.id ?? "boutique-1",
      boutiqueNom: targetBoutique?.nom ?? "Boutique principale",
      schedule: {
        enabled: scheduleEnabled,
        startTime,
        endTime,
      },
      firstLoginApproved: !requireFirstApproval,
      active: true,
      createdAt: new Date().toISOString(),
      tempAccessUntil: null,
    };
    persist(
      { ...state, accounts: [...state.accounts, newAccount] },
      `${role === "labo" ? "Laboratoire" : "Vendeur"} « ${cleanNom} » ajouté à ${newAccount.boutiqueNom}.`,
    );
    setNom("");
    setEmail("");
  }

  function updateAccount(id: string, patch: Partial<StaffAccount>, msg: string) {
    persist(
      {
        ...state,
        accounts: state.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      },
      msg,
    );
  }

  function resolveRequest(req: AccessRequest, decision: "approved" | "rejected") {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const twoHoursLater = new Date(nowDate.getTime() + 2 * 60 * 60 * 1000).toISOString();
    const nextAccounts = state.accounts.map((a) => {
      if (a.id !== req.staffId) return a;
      if (decision === "rejected") return a;
      if (req.reason === "first_login") {
        return { ...a, firstLoginApproved: true };
      }
      return { ...a, tempAccessUntil: twoHoursLater };
    });
    const nextRequests = state.requests.map((r) =>
      r.id === req.id ? { ...r, status: decision, resolvedAt: nowIso } : r,
    );
    persist(
      { ...state, accounts: nextAccounts, requests: nextRequests },
      decision === "approved"
        ? `Accès approuvé pour ${req.staffNom} (${req.reason === "first_login" ? "1ère connexion validée" : "accès exceptionnel 2h"}).`
        : `Demande refusée pour ${req.staffNom}.`,
    );
  }

  const pendingRequests = state.requests.filter((r) => r.status === "pending");

  return (
    <section className="pg-card pg-card-pad pg-stack mt-6" aria-label="Équipe par boutique et horaires d'accès">
      <div className="pg-card-head">
        <div>
          <h2>Équipe &amp; horaires par boutique</h2>
          <p>
            Réglez les horaires d’accès, le verrouillage temporaire et votre numéro de contact pour les employés créés dans « Comptes de l’équipe ».
          </p>
        </div>
        {pendingRequests.length > 0 && (
          <span className="pg-badge" data-tone="warning">
            {pendingRequests.length} demande{pendingRequests.length > 1 ? "s" : ""} en attente
          </span>
        )}
      </div>

      {feedback && <Notice kind="info">{feedback}</Notice>}

      {/* Demandes en attente (1ère connexion ou hors horaires) */}
      {pendingRequests.length > 0 && (
        <div className="rounded-xl border p-4 space-y-3" style={{ background: "var(--pg-warn-bg)" }}>
          <h3 className="font-bold text-sm" style={{ color: "var(--pg-warn-ink)" }}>
            Demandes d’autorisation en attente
          </h3>
          <ul className="space-y-2">
            {pendingRequests.map((req) => (
              <li
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-sm border"
              >
                <div>
                  <b>{req.staffNom}</b> ({req.role === "labo" ? "Laboratoire" : "Vendeur"}) ·{" "}
                  <span className="pg-muted">{req.boutiqueNom}</span>
                  <div className="text-xs pg-muted">
                    {req.reason === "first_login"
                      ? "Première connexion à l’application"
                      : "Tentative d’accès hors horaires autorisés"}{" "}
                    · {new Date(req.requestedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="pg-button px-3 py-1.5 text-xs"
                    onClick={() => resolveRequest(req, "approved")}
                  >
                    Approuver
                  </button>
                  <button
                    type="button"
                    className="pg-button pg-button-secondary px-3 py-1.5 text-xs"
                    onClick={() => resolveRequest(req, "rejected")}
                  >
                    Refuser
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Numéro WhatsApp / SMS du propriétaire pour recevoir les demandes hors-horaires */}
      <form onSubmit={handleSaveOwnerPhone} className="flex flex-wrap items-end gap-3 rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
        <label className="pg-field flex-1 min-w-[220px]">
          Téléphone du propriétaire (WhatsApp / SMS pour alertes hors horaires)
          <input
            type="tel"
            value={ownerPhoneInput}
            onChange={(e) => setOwnerPhoneInput(e.target.value)}
            placeholder="Ex : 0550 12 34 56"
            className="pg-input"
          />
        </label>
        <button type="submit" className="pg-button pg-button-secondary">
          Enregistrer le numéro
        </button>
      </form>

      {/* Vue par boutique : Labos & Vendeurs */}
      {loaded && effectiveBoutiques.length > 0 && (
        <div className="space-y-3">
          {effectiveBoutiques.map((b) => {
            const members = state.accounts.filter((a) => a.boutiqueId === b.id);
            const labos = members.filter((m) => m.role === "labo");
            const vendeurs = members.filter((m) => m.role === "vendeur");
            return (
              <div key={b.id} className="rounded-xl border p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <b className="text-base">{b.nom}</b>
                    <div className="text-xs pg-muted">
                      {labos.length} laboratoire{labos.length > 1 ? "s" : ""} · {vendeurs.length} vendeur
                      {vendeurs.length > 1 ? "s" : ""}
                    </div>
                  </div>
                </div>

                {members.length === 0 ? (
                  <p className="text-sm pg-muted">
                    Aucun compte labo ou vendeur affecté à cette boutique pour le moment.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {members.map((m) => (
                      <div
                        key={m.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                        style={{ background: "var(--pg-subtle)" }}
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <b>{m.nom}</b>
                            <span className="pg-badge" data-tone={m.role === "labo" ? "neutral" : "success"}>
                              {m.role === "labo" ? "Laboratoire" : "Vendeur (Caisse)"}
                            </span>
                            {!m.firstLoginApproved && (
                              <span className="pg-badge" data-tone="warning">
                                1ère connexion en attente
                              </span>
                            )}
                            {!m.active && (
                              <span className="pg-badge" data-tone="danger">
                                Suspendu
                              </span>
                            )}
                          </div>
                          <div className="text-xs pg-muted">
                            {m.email} · Horaires :{" "}
                            {m.schedule.enabled
                              ? `${m.schedule.startTime} – ${m.schedule.endTime}`
                              : "24h/24 (sans restriction)"}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-xs flex items-center gap-1">
                            <span>De</span>
                            <input
                              type="time"
                              value={m.schedule.startTime}
                              onChange={(e) =>
                                updateAccount(
                                  m.id,
                                  { schedule: { ...m.schedule, startTime: e.target.value } },
                                  `Horaires mis à jour pour ${m.nom}.`,
                                )
                              }
                              className="pg-input py-1 px-2 text-xs w-24"
                            />
                          </label>
                          <label className="text-xs flex items-center gap-1">
                            <span>à</span>
                            <input
                              type="time"
                              value={m.schedule.endTime}
                              onChange={(e) =>
                                updateAccount(
                                  m.id,
                                  { schedule: { ...m.schedule, endTime: e.target.value } },
                                  `Horaires mis à jour pour ${m.nom}.`,
                                )
                              }
                              className="pg-input py-1 px-2 text-xs w-24"
                            />
                          </label>
                          {!m.firstLoginApproved && (
                            <button
                              type="button"
                              className="pg-button px-2.5 py-1 text-xs"
                              onClick={() =>
                                updateAccount(
                                  m.id,
                                  { firstLoginApproved: true },
                                  `Première connexion approuvée pour ${m.nom}.`,
                                )
                              }
                            >
                              Valider 1ère connexion
                            </button>
                          )}
                          <button
                            type="button"
                            className="pg-button pg-button-secondary px-2.5 py-1 text-xs"
                            onClick={() =>
                              updateAccount(
                                m.id,
                                { tempAccessUntil: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() },
                                `Accès exceptionnel 2h accordé à ${m.nom}.`,
                              )
                            }
                          >
                            Autoriser 2h
                          </button>
                          <button
                            type="button"
                            className="pg-button pg-button-secondary px-2.5 py-1 text-xs"
                            onClick={() =>
                              updateAccount(
                                m.id,
                                { active: !m.active },
                                m.active ? `Compte ${m.nom} suspendu.` : `Compte ${m.nom} réactivé.`,
                              )
                            }
                          >
                            {m.active ? "Suspendre" : "Réactiver"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Formulaire d'ajout d'un Labo ou d'un Vendeur */}
      <details className="rounded-xl border p-4" open={state.accounts.length === 0}>
        <summary className="cursor-pointer font-bold text-sm">
          + Ajouter un laboratoire ou un vendeur à une boutique
        </summary>
        <form onSubmit={handleAddStaff} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="pg-field">
            Boutique
            <select
              value={selectedBoutiqueId}
              onChange={(e) => setSelectedBoutiqueId(e.target.value)}
              className="pg-input"
              required
            >
              {effectiveBoutiques.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nom}
                </option>
              ))}
            </select>
          </label>
          <label className="pg-field">
            Rôle
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as StaffRole)}
              className="pg-input"
              required
            >
              <option value="vendeur">Vendeur (Caisse)</option>
              <option value="labo">Laboratoire (Production &amp; Stock)</option>
            </select>
          </label>
          <label className="pg-field">
            Nom complet
            <input
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              placeholder="Ex : Karim Benali"
              required
              className="pg-input"
            />
          </label>
          <label className="pg-field">
            Email de connexion
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="vendeur1@boutique.dz"
              required
              className="pg-input"
            />
          </label>
          <p className="pg-muted text-xs">
            Aucun mot de passe n’est saisi ni stocké ici : le compte est créé par
            l’invitation, cet écran ne gère que l’autorisation d’accès.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <label className="pg-field">
              Accès dès
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                disabled={!scheduleEnabled}
                className="pg-input"
              />
            </label>
            <label className="pg-field">
              Jusqu’à
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                disabled={!scheduleEnabled}
                className="pg-input"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs sm:col-span-2 lg:col-span-3">
            <input
              type="checkbox"
              checked={scheduleEnabled}
              onChange={(e) => setScheduleEnabled(e.target.checked)}
            />
            Bloquer l’accès en dehors de ces horaires (sauf approbation du propriétaire par WhatsApp / SMS)
          </label>
          <label className="flex items-center gap-2 text-xs sm:col-span-2 lg:col-span-3">
            <input
              type="checkbox"
              checked={requireFirstApproval}
              onChange={(e) => setRequireFirstApproval(e.target.checked)}
            />
            Exiger l’approbation du propriétaire lors de la première connexion
          </label>
          <div className="sm:col-span-2 lg:col-span-3">
            <button type="submit" className="pg-button">
              Créer le compte {role === "labo" ? "Laboratoire" : "Vendeur"}
            </button>
          </div>
        </form>
      </details>
    </section>
  );
}