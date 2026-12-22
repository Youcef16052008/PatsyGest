import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Garde-fou d'isolation des rôles pour le module « Rentabilité & SIG ».
 *
 * Le pilotage financier expose le loyer, les salaires et la marge nette : c'est
 * la donnée la plus sensible de l'établissement. Plutôt que de compter sur une
 * relecture visuelle, ces tests verrouillent statiquement la seule chose qui
 * compte : par quel chemin ce panneau peut être monté, et sous quelles
 * conditions la passerelle vers Recettes & Coûts s'affiche.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lire = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('le panneau Rentabilité & SIG n’est monté que par le hub multi-boutiques', () => {
  const hub = lire('src/components/multi-boutique-hub.tsx');
  assert.match(hub, /import MonthlyFinancePanel from "\.\/monthly-finance-panel"/u);
  assert.match(hub, /<MonthlyFinancePanel\b/u);

  // Aucune page ni aucun autre composant ne doit l'importer directement :
  // toutes les protections du hub (branche propriétaire) seraient contournées.
  for (const fichier of [
    'src/components/pilot-dashboard.tsx',
    'src/components/demo-dashboard.tsx',
    'src/components/dashboard-workspace.tsx',
    'src/app/(app)/tableau-de-bord/page.tsx',
    'src/app/(app)/[module]/page.tsx',
  ]) {
    assert.equal(
      lire(fichier).includes('monthly-finance-panel'),
      false,
      `${fichier} monte le panneau SIG directement`,
    );
  }
});

test('le hub multi-boutiques est monté uniquement dans la branche propriétaire du tableau de bord', () => {
  const pilot = lire('src/components/pilot-dashboard.tsx');
  const montage = pilot.indexOf('<MultiBoutiqueHub');
  assert.ok(montage > 0, 'le hub multi-boutiques n’est plus monté');

  // La branche propriétaire s'ouvre par `{owner && executive && (` ; le hub
  // doit se trouver entre cette ouverture et sa fermeture, jamais avant.
  const ouverture = pilot.lastIndexOf('{owner && executive && (', montage);
  assert.ok(ouverture > 0, 'le hub est sorti de la branche propriétaire');

  // Rien entre l'ouverture et le hub ne doit refermer la branche : la branche
  // « laboratoire » (`{!owner && (`) vient forcément après.
  const entre = pilot.slice(ouverture, montage);
  assert.equal(
    entre.includes('{!owner && ('),
    false,
    'le hub est monté après la fermeture de la branche propriétaire',
  );
  assert.equal(
    entre.includes('</>'),
    false,
    'un fragment se ferme entre l’ouverture de la branche et le hub',
  );
});

test('la passerelle SIG de Recettes & Coûts est réservée au propriétaire qui lit les coûts', () => {
  const recettes = lire('src/components/free-recipes-workspace.tsx');
  assert.match(
    recettes,
    /const isOwnerCosts = canReadCosts && !hidePricingUi && userRole === "proprietaire";/u,
    'la garde isOwnerCosts a changé de définition',
  );
  // Le bandeau passerelle et le coût complet réel sont conditionnés par cette garde.
  assert.match(recettes, /\{isOwnerCosts && \(/u);
  // Le pont n'est même pas désérialisé pour un rôle non propriétaire.
  assert.match(
    recettes,
    /if \(!isOwnerCosts \|\| !rawSigBridge\) return null;/u,
    'le pont SIG est lu sans contrôle de rôle',
  );
});

test('le moteur SIG ne dépend d’aucun module client et reste testable sous Node', () => {
  const moteur = lire('src/lib/monthly-finance.ts');
  for (const interdit of ['"use client"', '"use server"', 'next/link', 'react']) {
    assert.equal(moteur.includes(interdit), false, `le moteur importe ${interdit}`);
  }
  // Un seul import de types : la pureté du moteur est ce qui permet de le
  // tester sans navigateur ni base.
  const imports = moteur.match(/^import .*from .*$/gmu) ?? [];
  assert.deepEqual(imports, ['import type { WorkspaceSite } from "./workspace-data.ts";']);
});

test('les routes serveur ne chargent les ventes pour le hub qu’en tant que propriétaire', () => {
  const page = lire('src/app/(app)/tableau-de-bord/page.tsx');
  // `salesOn` intègre déjà `owner` : sans lui, un compte labo chargerait la
  // totalité des tickets de l'établissement.
  assert.match(page, /salesOn=owner&&!disabled\.has\('caisse'\)/u);
  assert.match(page, /closingOn=owner&&!disabled\.has\('cloture'\)/u);
  // Et le hub n'est alimenté qu'après ce garde-fou.
  assert.match(page, /const multiShopSales: MultiShopSale\[\] = ventes && !ventes\.truncated/u);
});
