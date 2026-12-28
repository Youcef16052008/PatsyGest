import Link from "next/link";

export const metadata = {
  title: "Service momentanément indisponible — PâtisGest",
  robots: { index: false },
};

/**
 * S01-F002 : page de reprise affichée quand le service d'authentification est
 * injoignable (Supabase en pause, latence réseau) — au lieu de renvoyer chaque
 * utilisateur vers `/connexion` comme s'il était déconnecté. La session reste
 * intacte dans les cookies : un simple réessai suffit une fois la base
 * revenue. Page volontairement statique : elle doit se rendre même quand tout
 * le reste est lent.
 */
export default function ServiceIndisponiblePage() {
  return (
    <main style={{ maxWidth: 480, margin: "10vh auto", padding: "0 20px", textAlign: "center", fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: "1.4rem", marginBottom: 8 }}>Service momentanément indisponible</h1>
      <p style={{ lineHeight: 1.6 }}>
        Le service d&apos;authentification ne répond pas pour le moment. Votre
        session n&apos;est pas perdue&nbsp;: réessayez dans quelques instants.
        Si vous utilisez une connexion limitée (réseau mobile), vérifiez votre
        accès Internet.
      </p>
      <p style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 24 }}>
        <Link href="/tableau-de-bord" style={{ padding: "10px 16px", borderRadius: 8, border: "1px solid #ccc" }}>
          Réessayer
        </Link>
        <Link href="/connexion" style={{ padding: "10px 16px", borderRadius: 8, border: "1px solid #ccc" }}>
          Se connecter sur un autre compte
        </Link>
      </p>
    </main>
  );
}
