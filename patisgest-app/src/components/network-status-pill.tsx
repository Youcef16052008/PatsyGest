"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { EMPTY_OFFLINE_OPS_SNAPSHOT, snapshotOfflineOpsNavigateur, subscribeOfflineOps } from "@/lib/offline-ops-queue";
import { useOptionalSuitePro } from "./suite-pro-provider";
import {
  ATTENTE_SERVEUR,
  snapshotAttenteClotureNavigateur,
} from "@/lib/file-attente-cloture";

export default function NetworkStatusPill({ inline = false }: { inline?: boolean }) {
  const suite = useOptionalSuitePro();
  const online = useSyncExternalStore(
    (cb) => {
      window.addEventListener("online", cb);
      window.addEventListener("offline", cb);
      return () => {
        window.removeEventListener("online", cb);
        window.removeEventListener("offline", cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );

  // H10-06/H11-09 : plus de balayage JSON maison qui renvoyait 0 sur une
  // valeur corrompue. Le snapshot est stable et signale toute file illisible.
  const attente = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("online", cb);
      window.addEventListener("patisgest-sale-queue", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("online", cb);
        window.removeEventListener("patisgest-sale-queue", cb);
      };
    },
    () => suite ? snapshotAttenteClotureNavigateur(suite.identity) : ATTENTE_SERVEUR,
    () => ATTENTE_SERVEUR,
  );
  const ops = useSyncExternalStore(subscribeOfflineOps, snapshotOfflineOpsNavigateur, () => EMPTY_OFFLINE_OPS_SNAPSHOT);
  const operations = suite?.pending ?? 0;
  const queuedCount = attente.tickets + operations;
  const fileAVerifier = Boolean(suite) && (attente.illisible || Boolean(ops.error));

  if (online && queuedCount === 0 && !fileAVerifier) {
    if (!inline) return null;
    return (
      <span className="pg-badge" data-tone="success" title="Internet fonctionne">
        Connecté ✓
      </span>
    );
  }

  if (inline) return <span role="status" className="pg-badge" data-tone="warning">{!online ? "Sans internet" : "En attente d’envoi"}{queuedCount ? ` · ${queuedCount}` : ""}{fileAVerifier ? " · file à vérifier" : ""}</span>;

  if (!online) {
    return (
      <div
        role="status"
        className="pg-notice flex flex-wrap items-center justify-between gap-2"
        data-kind="warning"
      >
        <span>
          <strong>Mode hors-ligne actif</strong> · Les opérations validées localement restent
          sauvegardées sur cet appareil{queuedCount > 0 ? ` (${queuedCount} élément${queuedCount > 1 ? "s" : ""} en attente)` : ""}.
          {fileAVerifier ? " Une file locale est illisible : ne l’effacez pas, faites-la vérifier." : ""}
        </span>
        <Link href="/hors-ligne" className="pg-text-link text-xs">
          Voir l’espace hors-ligne →
        </Link>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="pg-notice flex flex-wrap items-center justify-between gap-2"
      data-kind={fileAVerifier ? "warning" : "success"}
    >
      <span>
        <strong>Internet est revenu</strong> ·{" "}
        {queuedCount > 0
          ? `${queuedCount} élément${queuedCount > 1 ? "s" : ""} enregistré${queuedCount > 1 ? "s" : ""} hors-ligne prêt${queuedCount > 1 ? "s" : ""} à synchroniser.`
          : "une file locale est illisible. Ne l’effacez pas : faites-la vérifier avant de synchroniser."}
        {fileAVerifier && queuedCount > 0
          ? " Une autre file locale est illisible : ne l’effacez pas, faites-la vérifier."
          : ""}
      </span>
      <div className="flex flex-wrap gap-2">{operations > 0 && suite && <button type="button" className="pg-button text-xs" disabled={suite.syncing} onClick={() => void suite.sync()}>{suite.syncing ? "Envoi en cours…" : `Envoyer ${operations} opération(s) en attente`}</button>}{attente.tickets > 0 && <Link href="/caisse" className="pg-button text-xs">Envoyer les ventes en attente →</Link>}</div>
    </div>
  );
}
