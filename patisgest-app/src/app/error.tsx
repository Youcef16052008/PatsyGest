"use client";

// Revue Phase 4 : limite d'erreur par segment. Le message ne montre ni la pile
// ni le détail technique ; l'utilisateur peut réessayer sans recharger l'espace.
//
// S13-F002 : le `digest` — la seule référence que Next.js conserve côté
// serveur pour retrouver l'incident — était ignoré. Sans lui, l'utilisateur dit
// « une erreur est survenue » et le support ne peut rien corréler dans les
// journaux. On l'affiche, sans jamais afficher le message brut (qui peut
// contenir une requête SQL ou un identifiant client).
export default function ErreurSegment({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="pg-card pg-card-pad">
      <h2>Une erreur est survenue</h2>
      <p>Cette page n’a pas pu être affichée. Vos données n’ont pas été modifiées par cette action.</p>
      {error.digest ? (
        <p className="pg-muted text-xs">
          Référence à transmettre au support : <code>{error.digest}</code>
        </p>
      ) : null}
      <button type="button" className="pg-button" onClick={() => reset()}>Réessayer</button>
    </div>
  );
}
