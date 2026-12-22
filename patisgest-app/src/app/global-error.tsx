"use client";

/**
 * Dernier filet du rendu (S13-F002).
 *
 * Sans `global-error.tsx`, une exception levée dans le layout racine — donc
 * avant `error.tsx` — rend l'écran blanc par défaut de Next : en boutique, cela
 * ressemble à une tablette morte, et l'incident n'a aucune référence
 * exploitable. Ce composant remplace `<html>`/`<body>`, il ne peut donc pas
 * utiliser les styles de l'application.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="fr">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "1.5rem",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
          background: "#fdfbf7",
          color: "#1f1b16",
        }}
      >
        <main style={{ maxWidth: 480, textAlign: "center" }}>
          <h1 style={{ fontSize: "1.35rem", marginBottom: ".5rem" }}>
            PâtisGest n’a pas pu démarrer cette page
          </h1>
          <p style={{ lineHeight: 1.5 }}>
            Aucune donnée n’a été modifiée par cette tentative. Réessayez ; si le
            message revient, transmettez la référence ci-dessous au support.
          </p>
          {error.digest ? (
            <p style={{ fontSize: ".8rem", color: "#6b6257" }}>
              Référence : <code>{error.digest}</code>
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => reset()}
            style={{
              marginTop: "1rem",
              padding: ".6rem 1.1rem",
              borderRadius: ".5rem",
              border: "1px solid #1f1b16",
              background: "#1f1b16",
              color: "#fff",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Réessayer
          </button>
        </main>
      </body>
    </html>
  );
}
