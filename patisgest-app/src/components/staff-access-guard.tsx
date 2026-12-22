"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import {
  buildOwnerApprovalSmsUrl,
  buildOwnerApprovalWhatsAppUrl,
  loadStaffAccessState,
  type AccessRequestReason,
  type VerdictAccesEquipe,
} from "@/lib/staff-access";

/**
 * Écran de refus d'accès équipe.
 *
 * S02-F001 : ce composant décidait lui-même l'accès à partir du localStorage et
 * **échouait ouvert** (`if (!matched) return children`). La décision est
 * maintenant prise par le serveur (`patisgest_verifier_acces_equipe`,
 * migration 59) et passée en propriété : ce composant ne décide plus rien, il
 * ne fait qu'afficher le refus et proposer de prévenir le propriétaire.
 */
export default function StaffAccessGuard({
  verdict,
  scopeKey,
  staffNom,
  role,
  boutiqueNom,
  ownerPhoneServer = "",
  children,
}: {
  verdict: VerdictAccesEquipe;
  scopeKey: string;
  staffNom: string;
  role: "proprietaire" | "labo" | "vendeur";
  boutiqueNom: string;
  ownerPhoneServer?: string;
  children: ReactNode;
}) {
  // Priorité au téléphone lu côté serveur (migration 63) afin que les boutons
  // WhatsApp/SMS fonctionnent sur le téléphone de l'employé, avec repli local
  // pour le mode démo. Ce numéro n'accorde aucun droit.
  const localOwnerPhone = useSyncExternalStore(
    () => () => {},
    () => loadStaffAccessState(scopeKey).ownerPhone || "",
    () => "",
  );
  const ownerPhone = ownerPhoneServer.trim() || localOwnerPhone;

  if (verdict.autorise) return <>{children}</>;

  const timeStr = new Date().toLocaleTimeString("fr-FR", {
    timeZone: "Africa/Algiers",
    hour: "2-digit",
    minute: "2-digit",
  });
  const raisonLien: AccessRequestReason =
    verdict.raison === "hors_horaires" ? "off_hours" : "first_login";
  const parametres = {
    ownerPhone,
    staffNom,
    role: role === "labo" ? ("labo" as const) : ("vendeur" as const),
    boutiqueNom,
    reason: raisonLien,
    timeStr,
  };
  const waUrl = verdict.raison === "inactif" || verdict.raison === "indisponible"
    ? null
    : buildOwnerApprovalWhatsAppUrl(parametres);
  const smsUrl = verdict.raison === "inactif" || verdict.raison === "indisponible"
    ? null
    : buildOwnerApprovalSmsUrl(parametres);

  const titre =
    verdict.raison === "premiere_connexion"
      ? "Première connexion en attente d’approbation"
      : verdict.raison === "hors_horaires"
        ? "Accès interdit hors horaires autorisés"
        : verdict.raison === "inactif"
          ? "Compte suspendu"
          : verdict.raison === "indisponible"
            ? "Vérification d’accès impossible"
            : "Accès refusé";

  return (
    <section className="pg-card pg-card-pad mx-auto my-8 max-w-lg space-y-4 text-center" role="alert">
      <h1 className="text-xl font-extrabold">{titre}</h1>
      <p className="text-sm pg-muted">{verdict.message}</p>

      {(waUrl || smsUrl) && (
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pg-button pg-button-secondary text-xs"
            >
              Alerter le propriétaire sur WhatsApp
            </a>
          )}
          {smsUrl && (
            <a href={smsUrl} className="pg-button pg-button-secondary text-xs">
              Envoyer un SMS au propriétaire
            </a>
          )}
        </div>
      )}

      <div className="pt-1">
        <button
          type="button"
          className="pg-button pg-button-secondary text-xs"
          onClick={() => window.location.reload()}
        >
          Réessayer
        </button>
      </div>
    </section>
  );
}