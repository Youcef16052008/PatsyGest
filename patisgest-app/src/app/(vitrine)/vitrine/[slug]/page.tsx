import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { decodeSlug } from "@/lib/vitrine-slug";
import { libellePrix, lireVitrinePublique } from "@/lib/vitrine";
import VitrineCommande from "@/components/vitrine-commande";
import { resoudreHote, DOMAINE_SERVICE_PAR_DEFAUT } from "@/lib/domaines";

/**
 * Vitrine publique d'une boutique : `/vitrine/<slug>` sur le domaine de
 * l'application, ou `/` sur `slug.patisgest.dz` après réécriture par le
 * middleware (qui produit justement `/vitrine/<slug>`).
 *
 * Le segment `vitrine` est STATIQUE et obligatoire : un `/[slug]` à la
 * racine entrerait en collision avec `/[module]` côté application (Next
 * refuse le build : « Ambiguous app routes »).
 *
 * Cette page est rendue SANS session : elle ne lit que la vue publique
 * `vitrine_catalogue` (migration 26), qui ne porte aucun coût. Ne jamais
 * y importer une lecture interne (`workspace-read`, `auth`, `actions-*`) :
 * cela ferait fuiter des marges ou forcerait une redirection de connexion.
 *
 * `dynamic = "force-dynamic"` : une vitrine doit refléter immédiatement
 * une recette dépubliée ou un prix changé. Le coût est nul (2 visiteurs
 * par jour au démarrage), et le cache viendra avec le routage CDN.
 */
export const dynamic = "force-dynamic";

type Params = { slug: string };

/**
 * Slug demandé, décodé SANS jamais lever : `decodeSlug` renvoie `null` sur
 * une séquence `%` malformée, ce qui produira un 404 au lieu d'un 500 sur
 * une URL publique que n'importe qui peut fabriquer.
 */
async function resoudreSlug(params: Promise<Params>, entetes: Headers): Promise<string | null> {
  const { slug } = await params;
  const valeur = decodeSlug(slug ?? "");
  if (valeur) return valeur;

  // Réécriture interne du middleware : la boutique vient de l'en-tête Host.
  const hote = resoudreHote(entetes.get("host"), DOMAINE_SERVICE_PAR_DEFAUT, []);
  if (hote.type === "boutique") return decodeSlug(hote.sousDomaine);
  return null;
}

/**
 * `generateMetadata` et la page lisent la même vitrine. `cache()` mémoïse
 * l'appel pour la durée d'une requête : une seule lecture de la vue
 * publique par visite au lieu de deux (et un seul message d'erreur).
 */
const lireVitrineUneFois = cache(async (slug: string) => lireVitrinePublique(slug));

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const entetes = await headers();
  const slug = await resoudreSlug(params, entetes);
  if (!slug) return { title: "Vitrine — PâtisGest" };

  const vitrine = await lireVitrineUneFois(slug);
  if (vitrine.indisponible) return { title: "Vitrine — PâtisGest" };

  return {
    title: `${vitrine.boutique} — ${vitrine.etablissement}`,
    description: `Les pâtisseries de ${vitrine.etablissement}, commandables en ligne.`,
    robots: { index: true, follow: true },
  };
}

export default async function VitrinePage({ params }: { params: Promise<Params> }) {
  const entetes = await headers();
  const slug = await resoudreSlug(params, entetes);
  if (!slug) notFound();

  const vitrine = await lireVitrineUneFois(slug);

  if (vitrine.indisponible) {
    return (
      <main className="min-h-screen bg-[var(--pg-bg)] text-[var(--pg-ink)]">
        <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6 sm:p-10">
          <div className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-6 sm:p-8 space-y-3">
            <span className="pg-kicker">VITRINE PÂTISSERIE</span>
            <h1 className="text-2xl font-bold tracking-tight" style={{ fontFamily: "var(--ds-font-display)" }}>
              Boutique indisponible
            </h1>
            <p className="text-sm text-[var(--pg-muted)] leading-relaxed">{vitrine.indisponible}</p>
            <p className="text-xs text-[var(--pg-muted)] leading-relaxed pt-2 border-t border-[var(--pg-border)]">
              Si vous êtes le gérant, la vitrine se règle depuis l&apos;espace de
              gestion, page « Paramètres », encart « Vitrine » : réserver une
              adresse, cocher « Publiée » sur au moins une recette, puis « Mettre
              en ligne ».
            </p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--pg-bg)] text-[var(--pg-ink)]">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-10">
        <header className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-widest text-[var(--pg-accent)]">
              {vitrine.etablissement}
            </p>
            <span className="pg-badge" data-tone="success">
              Sur commande · Confirmation par téléphone
            </span>
          </div>
          <h1
            className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-[var(--pg-ink)]"
            style={{ fontFamily: "var(--ds-font-display)" }}
          >
            {vitrine.boutique}
          </h1>
          <p className="mt-2.5 max-w-2xl text-sm sm:text-base text-[var(--pg-muted)] leading-relaxed">
            {vitrine.articles.length} création{vitrine.articles.length > 1 ? "s" : ""} préparée{vitrine.articles.length > 1 ? "s" : ""} à la
            commande. Chaque demande est confirmée par la boutique avant fabrication — aucun paiement en ligne.
          </p>
        </header>

        <section aria-label="Carte des pâtisseries" className="mt-6">
          <ul className="grid gap-4 sm:grid-cols-2">
            {vitrine.articles.map((a) => (
              <li
                key={a.cleNom}
                className="group overflow-hidden rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] transition-colors hover:border-[var(--pg-accent)]"
              >
                {a.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={a.photo}
                    alt={a.nom}
                    className="h-48 w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-44 w-full flex-col items-center justify-center gap-1.5 bg-[var(--pg-subtle)] px-4 text-center border-b border-[var(--pg-border)]">
                    <span
                      className="text-lg font-semibold text-[var(--pg-ink)] opacity-75"
                      style={{ fontFamily: "var(--ds-font-display)" }}
                    >
                      {a.nom}
                    </span>
                    <span className="text-xs uppercase tracking-widest text-[var(--pg-muted)]">
                      Fait maison sur commande
                    </span>
                  </div>
                )}
                <div className="p-4 sm:p-5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <h2
                      className="text-lg font-bold text-[var(--pg-ink)] leading-snug"
                      style={{ fontFamily: "var(--ds-font-display)" }}
                    >
                      {a.nom}
                    </h2>
                    <p className="shrink-0 rounded-lg bg-[var(--pg-subtle)] px-2.5 py-1 text-sm font-extrabold text-[var(--pg-accent)] tabular-nums">
                      {libellePrix(a)}
                    </p>
                  </div>
                  {a.description && (
                    <p className="text-sm text-[var(--pg-muted)] leading-relaxed">{a.description}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <VitrineCommande
          sousDomaine={vitrine.sousDomaine}
          articles={vitrine.articles.map((a) => ({
            cleNom: a.cleNom,
            nom: a.nom,
            prix: libellePrix(a),
          }))}
        />

        <footer className="mt-10 border-t border-[var(--pg-border)] pt-6 text-xs sm:text-sm text-[var(--pg-muted)]">
          <p>
            Pour commander, utilisez le formulaire ci-dessus ou contactez directement la boutique.
            Aucun paiement n&apos;est demandé sur cette page.
          </p>
        </footer>
      </div>
    </main>
  );
}
