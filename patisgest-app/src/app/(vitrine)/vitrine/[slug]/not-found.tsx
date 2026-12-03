import Link from "next/link";

export default function VitrineIntrouvable() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 p-8">
      <h1 className="text-2xl font-bold">Adresse de boutique invalide</h1>
      <p className="text-slate-600">Cette adresse publique ne correspond pas à une boutique PâtisGest.</p>
      <Link className="text-sm font-semibold text-violet-800 underline" href="/connexion">
        Revenir à l’espace de gestion
      </Link>
    </main>
  );
}
