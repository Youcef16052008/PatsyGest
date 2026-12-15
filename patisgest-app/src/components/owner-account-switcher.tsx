"use client";

import { switchOwnerToAccount } from "@/lib/actions-auth";
import { oublierDonneesLocalesDeSession } from "@/lib/deconnexion-locale";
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
 * Laboratoire et Vendeur de sa boutique depuis Paramètres. La session doit
 * être authentifiée à nouveau pour revenir au compte Propriétaire.
 */
export default function OwnerAccountSwitcher({
  shopName,
  accounts,
  isDemo = false,
}: {
  shopName: string;
  accounts: ShopAccountItem[];
  isDemo?: boolean;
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
          <p className="pg-kicker">{`CONTRÔLE PROPRIÉTAIRE · ${shopName}`}</p>
          <h2>Accéder aux comptes de vos boutiques</h2>
          <p>{isDemo ? "Ouvrez le compte Laboratoire ou Vendeur de démonstration pour vérifier leur écran." : "Par sécurité anti-vol, ouvrir un compte employé déconnecte totalement votre session Propriétaire et ouvre l’écran de connexion de l’employé."}</p>
        </div>
        <span className="pg-badge" data-tone="success">
          Compte Propriétaire
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {displayList.map((acc) => {
          const isLabo = acc.role === "labo";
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
                    ? "Accès : Production, Stocks et Recettes (sans coûts ni caisse)."
                    : "Accès : Caisse, Commandes et Stock boutique (lecture seule)."}
                </p>
              </div>

              <form action={switchOwnerToAccount} onSubmit={() => { oublierDonneesLocalesDeSession(); }}>
                <input type="hidden" name="targetRole" value={acc.role} />
                {acc.id && !acc.id.startsWith("role-") && (
                  <input type="hidden" name="targetUtilisateurId" value={acc.id} />
                )}
                {acc.email && <input type="hidden" name="targetEmail" value={acc.email} />}
                <button
                  type="submit"
                  className="pg-button w-full"
                >
                  {isDemo ? `Ouvrir le compte ${isLabo ? "Laboratoire" : "Vendeur"}` : `Déconnecter et connecter ${isLabo ? "Laboratoire" : "Vendeur"}`}
                </button>
              </form>
            </div>
          );
        })}
      </div>
    </section>
  );
}
