"use client";

/**
 * Dernier filet de sécurité : si le layout racine lui-même échoue (police,
 * thème, session, erreur de rendu global), Next.js remplace tout l'arbre par
 * ce composant. Sans lui, l'utilisateur voit une page blanche ou la page
 * d'erreur générique de l'hébergeur, sans moyen de revenir.
 *
 * Contraintes propres à `global-error.tsx` :
 *  - il doit être un composant client et rendre ses propres `<html>`/`<body>` ;
 *  - la feuille de style globale peut ne pas être chargée : les styles sont
 *    donc en ligne, sans dépendance à un fichier CSS ni à une police distante ;
 *  - aucun détail technique (pile, message SQL, identifiant) n'est affiché.
 */
export default function ErreurGlobale({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const reference = typeof error?.digest === "string" ? error.digest.slice(0, 32) : null;
  return (
    <html lang="fr">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          background: "#faf7f2",
          color: "#2b2118",
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        }}
      >
        <main
          role="alert"
          style={{
            maxWidth: "34rem",
            width: "100%",
            background: "#ffffff",
            border: "1px solid #e6ded2",
            borderRadius: "16px",
            padding: "28px",
            boxShadow: "0 10px 30px rgba(43,33,24,0.08)",
          }}
        >
          <h1 style={{ margin: "0 0 12px", fontSize: "1.3rem" }}>L’application n’a pas pu démarrer</h1>
          <p style={{ margin: "0 0 16px", lineHeight: 1.55 }}>
            Une erreur inattendue a interrompu l’affichage. Vos données n’ont pas été modifiées par
            cette action : les écritures qui ont échoué sont annulées en base.
          </p>
          <p style={{ margin: "0 0 20px", lineHeight: 1.55 }}>
            Réessayez. Si le problème persiste, rechargez la page puis contactez votre
            administrateur en indiquant la référence ci-dessous.
          </p>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                border: "none",
                borderRadius: "10px",
                padding: "12px 18px",
                background: "#8a5a2b",
                color: "#ffffff",
                fontSize: "1rem",
                cursor: "pointer",
              }}
            >
              Réessayer
            </button>
            {/* Rechargement complet volontaire : le routeur client peut être
                l'arbre qui vient d'échouer. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/connexion"
              style={{
                borderRadius: "10px",
                padding: "12px 18px",
                border: "1px solid #cbb9a2",
                color: "#2b2118",
                textDecoration: "none",
              }}
            >
              Se reconnecter
            </a>
          </div>
          {reference ? (
            <p style={{ margin: "20px 0 0", fontSize: "0.8rem", color: "#6b5b4a" }}>
              Référence : <code>{reference}</code>
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
