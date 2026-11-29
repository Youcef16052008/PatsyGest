"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  buildOwnerApprovalSmsUrl,
  buildOwnerApprovalWhatsAppUrl,
  evaluateStaffAccess,
  loadStaffAccessState,
  saveStaffAccessState,
  STAFF_ACCESS_EVENT,
  type AccessRequest,
  type StaffAccessState,
  type StaffAccount,
} from "@/lib/staff-access";

export default function StaffAccessGuard({
  scopeKey,
  userEmail,
  userRole,
  actingAsOwner,
  children,
}: {
  scopeKey: string;
  userEmail: string;
  userRole: "proprietaire" | "labo" | "vendeur";
  actingAsOwner?: boolean;
  children: ReactNode;
}) {
  const [state, setState] = useState<StaffAccessState>({ ownerPhone: "", accounts: [], requests: [] });
  const [now, setNow] = useState<Date>(() => new Date());
  const [requestSent, setRequestSent] = useState(false);

  useEffect(() => {
    if (userRole === "proprietaire" || actingAsOwner) return;
    const sync = () => {
      setState(loadStaffAccessState(scopeKey));
      setNow(new Date());
    };
    sync();
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    window.addEventListener("storage", sync);
    window.addEventListener(STAFF_ACCESS_EVENT, sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", sync);
      window.removeEventListener(STAFF_ACCESS_EVENT, sync);
    };
  }, [scopeKey, userRole, actingAsOwner]);

  if (userRole === "proprietaire" || actingAsOwner) {
    return <>{children}</>;
  }

  const normalizedEmail = userEmail.trim().toLowerCase();
  const matched: StaffAccount | undefined = state.accounts.find(
    (a) => a.email.toLowerCase() === normalizedEmail,
  );
  if (!matched) {
    return <>{children}</>;
  }

  const decision = evaluateStaffAccess(matched, now);
  if (decision.allowed) {
    return <>{children}</>;
  }

  const reason = decision.reason === "first_login" ? "first_login" : "off_hours";
  const timeStr = now.toLocaleTimeString("fr-FR", {
    timeZone: "Africa/Algiers",
    hour: "2-digit",
    minute: "2-digit",
  });

  const waUrl = buildOwnerApprovalWhatsAppUrl({
    ownerPhone: state.ownerPhone,
    staffNom: matched.nom,
    role: matched.role,
    boutiqueNom: matched.boutiqueNom,
    reason,
    timeStr,
  });
  const smsUrl = buildOwnerApprovalSmsUrl({
    ownerPhone: state.ownerPhone,
    staffNom: matched.nom,
    role: matched.role,
    boutiqueNom: matched.boutiqueNom,
    reason,
    timeStr,
  });

  function sendApprovalRequest() {
    if (!matched) return;
    const current = loadStaffAccessState(scopeKey);
    const alreadyPending = current.requests.some(
      (r) => r.staffId === matched.id && r.reason === reason && r.status === "pending",
    );
    if (!alreadyPending) {
      const req: AccessRequest = {
        id: crypto.randomUUID(),
        staffId: matched.id,
        staffNom: matched.nom,
        staffEmail: matched.email,
        role: matched.role,
        boutiqueNom: matched.boutiqueNom,
        reason,
        requestedAt: new Date().toISOString(),
        status: "pending",
      };
      saveStaffAccessState(scopeKey, { ...current, requests: [req, ...current.requests] });
    }
    setRequestSent(true);
  }

  return (
    <section className="pg-card pg-card-pad mx-auto my-8 max-w-lg space-y-4 text-center" role="alert">
      <h1 className="text-xl font-extrabold">
        {decision.reason === "first_login"
          ? "Première connexion en attente d’approbation"
          : decision.reason === "off_hours"
            ? "Accès interdit hors horaires autorisés"
            : "Compte suspendu"}
      </h1>
      <p className="text-sm pg-muted">{decision.message}</p>

      {decision.reason !== "inactive" && (
        <div className="space-y-3 pt-2">
          <button type="button" onClick={sendApprovalRequest} className="pg-button w-full justify-center">
            {requestSent
              ? "Demande envoyée au propriétaire ✓"
              : "Demander l’autorisation au propriétaire"}
          </button>

          {(waUrl || smsUrl) && (
            <div className="flex flex-wrap justify-center gap-2">
              {waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={sendApprovalRequest}
                  className="pg-button pg-button-secondary text-xs"
                >
                  Alerter le propriétaire sur WhatsApp
                </a>
              )}
              {smsUrl && (
                <a
                  href={smsUrl}
                  onClick={sendApprovalRequest}
                  className="pg-button pg-button-secondary text-xs"
                >
                  Envoyer un SMS au propriétaire
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
