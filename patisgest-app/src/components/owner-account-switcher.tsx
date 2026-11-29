"use client";

import { returnToOwnerAccount, switchOwnerToAccount } from "@/lib/actions-auth";
import type { Role } from "@/lib/permissions";
import { Icon } from "./workspace-icons";

export type ShopAccountItem = {
  id: string;
  nom: string;
  email: string;
  role: "labo" | "vendeur";
  siteLabel?: string;
};

/**
 * Permet au Propriétaire d'ouvrir et d'utiliser directement les comptes
 * Laboratoire et Vendeur de sa boutique depuis Paramètres, puis de revenir
 * sur son compte Propriétaire en un clic.
 */
export default function OwnerAccountSwitcher({
  shopName,
  activeRole,
  actingAsOwner,
  accounts,
}: {
  shopName: string;
  activeRole: Role;
  actingAsOwner?: { ownerNom: string; ownerEmail: string };
  accounts: ShopAccountItem[];
}) {
  const laboAccounts = accounts.filter((a) => a.role === "labo");
  const vendeurAccounts = accounts.filter((a) => a.role === "vendeur");

  const displayList: ShopAccountItem[] = [
    ...(laboAccounts.length > 0
      ? laboAccounts
      : [{ id: "role-labo", nom: `Laboratoire · ${shopName}`, email: "", role: "labo" as const }]),
    ...(vendeurAccounts.length > 0
      ? vendeurAccounts
      : [{ id: "role-vendeur", nom: `Vendeur · ${shopName}`, email: "", role: "vendeur" as const }]),
  ];

  return (
    <section className="pg-card pg-card-pad pg-stack" aria-label="Accès direct aux comptes de la boutique">
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">CONTRÔLE PROPRIÉTAIRE · {shopName}</p>
          <h2>Accéder aux comptes de vos boutiques</h2>
          <p>
            En tant que propriétaire, vous avez la main sur toute la boutique : ouvrez directement le compte
            <b> Laboratoire</b> ou <b>Vendeur</b> pour travailler ou vérifier leur écran, puis revenez en un clic.
          </p>
        </div>
        <span className="pg-badge" data-tone={actingAsOwner ? "warning" : "success"}>
          {actingAsOwner ? `Vue active : ${activeRole === "labo" ? "Laboratoire" : "Vendeur"}` : "Compte Propriétaire"}
        </span>
      </div>

      {actingAsOwner && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5"
          style={{ background: "var(--pg-warn-bg)", color: "var(--pg-warn-ink)" }}
        >
          <div className="text-sm">
            <b>Vous utilisez actuellement un compte employé.</b> Cliquez pour reprendre immédiatement vos droits complets de propriétaire ({actingAsOwner.ownerNom}).
          </div>
          <form action={returnToOwnerAccount}>
            <button type="submit" className="pg-button">
              Revenir au compte Propriétaire
            </button>
          </form>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {displayList.map((acc) => {
          const isLabo = acc.role === "labo";
          const isCurrent = Boolean(actingAsOwner && activeRole === acc.role);
          return (
            <div
              key={`${acc.role}-${acc.id}`}
              className="flex flex-col justify-between gap-3 rounded-xl border p-4"
              style={{ background: "var(--pg-subtle)" }}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-bold">
                    <Icon name={isLabo ? "layers" : "receipt"} size={18} />
                    {acc.nom}
                  </span>
                  <span className="pg-badge" data-tone={isLabo ? "planned" : "success"}>
                    {isLabo ? "Laboratoire" : "Vendeur"}
                  </span>
                </div>
                {acc.email && <p className="mt-1 text-xs pg-muted">{acc.email}</p>}
                <p className="mt-2 text-xs pg-muted">
                  {isLabo
                    ? "Accès : Production du jour, Stocks & seuils d’alerte, Achats (sans prix), Recettes (sans coûts). Pas d’accès à la caisse ni aux chiffres de ventes."
                    : "Accès : Caisse rapide, Stock produits finis en boutique (lecture seule), Commandes à livrer, Comptage caisse. Pas d’accès à la production, aux recettes ni aux achats."}
                </p>
              </div>

              <form action={switchOwnerToAccount}>
                <input type="hidden" name="targetRole" value={acc.role} />
                {acc.id && !acc.id.startsWith("role-") && (
                  <input type="hidden" name="targetUtilisateurId" value={acc.id} />
                )}
                {acc.email && <input type="hidden" name="targetEmail" value={acc.email} />}
                <button
                  type="submit"
                  className={isCurrent ? "pg-button pg-button-secondary w-full" : "pg-button w-full"}
                  disabled={isCurrent}
                >
                  {isCurrent
                    ? `Déjà sur le compte ${isLabo ? "Laboratoire" : "Vendeur"}`
                    : `Ouvrir le compte ${isLabo ? "Laboratoire" : "Vendeur"}`}
                </button>
              </form>
            </div>
          );
        })}
      </div>
    </section>
  );
}
