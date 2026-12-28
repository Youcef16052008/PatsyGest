import Link from "next/link";
import {
  lireIdentiteEditeur,
  PLAFOND_TIMBRE_FISCAL_LF2027_DA,
  SEUIL_EXONERATION_TIMBRE_DA,
} from "@/lib/fiscalite-dz";
import { VERSION_SCHEMA_REQUISE } from "@/lib/schema-version";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mentions légales, Loi 18-07 & Conformité Fiscale DZ — PâtisGest" };

/**
 * Mentions légales, souveraineté des données (Loi 18-07 / Loi 25-11 ANPDP),
 * commerce électronique (Loi 18-05) et Engagement de conformité éditeur
 * (CTCA Art. 51 bis / LF 2026-2027) — hébergement souverain Hostarts Alger.
 */
export default function MentionsLegales() {
  const editeur = lireIdentiteEditeur();

  return (
    <article className="mx-auto max-w-3xl px-5 py-10 text-slate-800 print:max-w-none print:px-0 print:py-4">
      <p className="text-xs font-bold uppercase tracking-widest text-violet-700">
        PâtisGest · Conformité Algérie (Hostarts Alger)
      </p>
      <h1 className="mt-2 text-3xl font-black tracking-tight">
        Mentions légales, protection des données &amp; conformité fiscale
      </h1>

      {!editeur.complet && (
        <div
          role="status"
          className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 print:hidden"
        >
          <p className="font-bold">
            Identité légale de l&apos;éditeur à finaliser dans la configuration serveur (.env)
          </p>
          <p className="mt-1">
            Champs manquants avant mise en production commerciale :{" "}
            <span className="font-semibold">{editeur.champsManquants.join(", ")}</span>.
            Renseignez les variables <code>NEXT_PUBLIC_EDITEUR_*</code> sur votre serveur Hostarts
            et faites relire ce document par votre comptable conseil.
          </p>
        </div>
      )}

      <section className="mt-8 space-y-3 text-sm leading-relaxed">
        <h2 className="text-xl font-bold text-slate-900">1. Éditeur du logiciel</h2>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Raison sociale</dt>
              <dd className="font-semibold text-slate-900">{editeur.raisonSociale}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Statut juridique</dt>
              <dd className="font-semibold text-slate-900">{editeur.statutJuridique}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">RC / Carte ANAE</dt>
              <dd className="font-mono text-xs text-slate-900">{editeur.rc}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">NIF</dt>
              <dd className="font-mono text-xs text-slate-900">{editeur.nif}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">NIS</dt>
              <dd className="font-mono text-xs text-slate-900">{editeur.nis}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Article d&apos;imposition</dt>
              <dd className="font-mono text-xs text-slate-900">{editeur.ai}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Adresse légale</dt>
              <dd className="text-slate-900">{editeur.adresse}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Contact éditeur</dt>
              <dd className="text-slate-900">{editeur.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Téléphone</dt>
              <dd className="text-slate-900">{editeur.telephone}</dd>
            </div>
          </dl>
        </div>

        <h2 className="pt-4 text-xl font-bold text-slate-900">
          2. Hébergement souverain en Algérie (Loi 18-07 &amp; Loi 25-11)
        </h2>
        <p>
          L&apos;application PâtisGest, sa base de données PostgreSQL et son service
          d&apos;authentification sont déployés exclusivement sur le territoire national algérien
          chez <b>{editeur.hebergeur}</b>, sous le domaine <code>{editeur.domaine}</code>.
        </p>
        <p>
          <b>Aucun transfert transfrontalier de données personnelles :</b> les noms, numéros de
          téléphone, ventes, fiches clients et factures fournisseurs ne transitent ni par des
          serveurs européens ni américains. La reconnaissance optique (OCR arabe / français /
          anglais) s&apos;exécute à 100 % localement sur le serveur hébergé en Algérie sans appel à
          une IA externe.
        </p>
        <p>
          <b>Référence ANPDP :</b> {editeur.anpdpRef}.
        </p>

        <h2 className="pt-4 text-xl font-bold text-slate-900">
          3. Fiscalité algérienne &amp; conformité caisse 2027 (CTCA Art. 51 bis)
        </h2>
        <p>
          PâtisGest prend en charge les régimes <b>IFU</b> et <b>Régime Réel (TVA)</b> en dinars
          algériens (DA) avec TVA par article (<b>0 %</b> pain courant / exonéré, <b>9 %</b> taux
          réduit, <b>19 %</b> taux normal) ainsi que le barème légal du <b>droit de timbre sur
          paiements en espèces</b> (exonéré sous {SEUIL_EXONERATION_TIMBRE_DA} DA, 1 % jusqu&apos;à
          30 000 DA, 1,5 % de 30 001 à 100 000 DA, 2 % au-delà, plafonné à{" "}
          <b>{PLAFOND_TIMBRE_FISCAL_LF2027_DA.toLocaleString("fr-DZ")} DA</b> conformément à la
          LF 2027 ; 0 DA sur CIB, Edahabia, BaridiMob, chèque et virement).
        </p>
        <p>
          <b>Inaltérabilité &amp; chaînage cryptographique (Schéma v{VERSION_SCHEMA_REQUISE}) :</b>{" "}
          chaque vente, avoir et clôture journalière est scellé côté PostgreSQL par une empreinte{" "}
          <code>SHA-256</code> chaînée séquentiellement par établissement. Les suppressions et
          modifications rétroactives de pièces scellées sont bloquées au niveau moteur de base de
          données : toute correction passe exclusivement par un avoir tracé et un journal
          d&apos;audit immuable conservé <b>10 ans</b> (Code de commerce algérien).
        </p>
        <p className="font-semibold text-slate-900">
          PâtisGest produit des écritures réconciliées au centime et des archives contrôlables
          DGI/DCP ; la déclaration fiscale finale demeure sous la responsabilité de l&apos;exploitant
          et de son commissaire aux comptes ou comptable agréé.
        </p>

        <h2 className="pt-4 text-xl font-bold text-slate-900">
          4. Commerce électronique &amp; vitrine publique (Loi 18-05)
        </h2>
        <p>
          Les vitrines publiques publiées sous <code>*.{editeur.domaine}</code> respectent la
          Loi 18-05 relative au commerce électronique : hébergement en Algérie, identification claire
          de l&apos;établissement vendeur, prise de commande sur devis/retrait boutique et paiement
          exclusivement via les moyens légalement agréés en Algérie (espèces au comptoir, CIB,
          Edahabia, BaridiMob).
        </p>

        <h2 className="pt-4 text-xl font-bold text-slate-900">
          5. Étiquetage alimentaire &amp; allergènes (Décret exécutif 13-378)
        </h2>
        <p>
          Les étiquettes générées par PâtisGest incluent la dénomination, les ingrédients, la
          quantité nette, la DLC/DDM, les conditions de conservation, l&apos;identification du
          fabricant, le numéro de lot (premier à expirer en premier) et la mise en évidence des <b>14 allergènes</b> à
          déclaration obligatoire. La vérification finale avant mise en rayon reste sous la
          responsabilité de l&apos;exploitant.
        </p>

        <h2 className="pt-4 text-xl font-bold text-slate-900">
          6. Droits des personnes — Loi 18-07
        </h2>
        <p>
          <b>Responsable de traitement :</b> chaque établissement utilisateur (boulangerie,
          pâtisserie, cake shop) est responsable des données de ses clients et employés. PâtisGest
          agit en qualité d&apos;éditeur / sous-traitant technique avec isolation stricte par
          établissement (RLS PostgreSQL).
        </p>
        <p>
          <b>Droit d&apos;accès &amp; d&apos;anonymisation :</b> depuis <i>Paramètres &rarr; Données
          personnelles</i>, le propriétaire peut exporter les données détenues (action journalisée)
          et anonymiser les données identifiantes d&apos;un client tout en préservant l&apos;intégrité
          comptable et fiscale de 10 ans.
        </p>

        <h2 className="pt-4 text-xl font-bold text-slate-900">
          7. Engagement de conformité éditeur (CTCA Art. 51 bis)
        </h2>
        <div className="rounded-2xl border-2 border-slate-900 bg-white p-5 text-slate-900">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-600">
            Attestation technique — Logiciel de gestion et d&apos;encaissement PâtisGest
          </p>
          <p className="mt-2 font-bold">
            Version de schéma certifiée : v{VERSION_SCHEMA_REQUISE} · Chaînage SHA-256 actif
          </p>
          <ul className="mt-3 list-disc space-y-1.5 ps-5 text-xs leading-relaxed">
            <li>
              <b>Inaltérabilité :</b> les tables <code>ventes</code>, <code>avoirs</code>,{" "}
              <code>clotures</code> et <code>journal_audit</code> sont protégées par déclencheurs
              PostgreSQL interdisant toute suppression ou altération financière rétroactive.
            </li>
            <li>
              <b>Sécurisation cryptographique :</b> chaque pièce scellée porte un numéro de séquence
              continu (<code>chaine_seq</code>) et une empreinte <code>SHA-256</code> chaînée sur
              l&apos;empreinte précédente, vérifiable à tout moment via la fonction{" "}
              <code>verifier_chaine_fiscale_dz()</code>.
            </li>
            <li>
              <b>Conservation &amp; archivage :</b> export d&apos;archive de contrôle fiscal signé
              (<code>/api/export/dgi</code>) et journal d&apos;audit inaltérable sur 10 ans.
            </li>
            <li>
              <b>Souveraineté :</b> hébergement physique en Algérie ({editeur.hebergeur}), sans
              service cloud tiers hors du territoire national pour les données personnelles.
            </li>
          </ul>
          <p className="mt-4 text-xs text-slate-600">
            Éditeur : <b>{editeur.raisonSociale}</b> — RC/ANAE : {editeur.rc} — NIF : {editeur.nif}.
            Document imprimable (Ctrl+P) à joindre au dossier fiscal de l&apos;établissement après
            cachet et signature de l&apos;éditeur.
          </p>
        </div>
      </section>

      <div className="mt-10 flex flex-wrap items-center gap-4 text-sm print:hidden">
        <Link href="/tableau-de-bord" className="font-bold text-violet-700 hover:underline">
          &larr; Retour au tableau de bord
        </Link>
        <Link href="/parametres" className="font-semibold text-slate-600 hover:underline">
          Ouvrir les paramètres &amp; l&apos;export DGI
        </Link>
      </div>
    </article>
  );
}
