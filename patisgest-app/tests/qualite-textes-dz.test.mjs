import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Garde-fou « qualité des textes DZ ».
 *
 * Un commerçant algérien ne doit jamais lire du vocabulaire d’ERP, de
 * développeur ou de comptabilité anglais. Ces tests figent les règles de
 * langue du handoff : français de boutique, arabe commercial algérien
 * (وصل / الكاسة / دج) et anglais simple avec DA.
 *
 * Ils ne testent que des textes visibles : aucune contrainte de base de
 * données, de RPC ou de nom de champ n’est verrouillée ici.
 */

const racine = fileURLToPath(new URL('..', import.meta.url));
const lire = (chemin) => readFileSync(join(racine, chemin), 'utf8');
/** Le code source brut contient des commentaires techniques : on ne teste que le visible. */
const lireVisible = (chemin) =>
  lire(chemin)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const FICHIERS_ARABES = [
  'src/lib/i18n.ts',
  'src/lib/i18n-dict.ts',
  'src/lib/i18n-ar-clean.ts',
  'src/lib/i18n-ar-complement.ts',
  'src/lib/ui-text-ar-complet.ts',
  'src/lib/guided-tour.ts',
];

const JARGON_FR = /\b(RC-0\d|RawBT|ESC\/POS|GS v 0|HMAC|PWA|FEFO|CUMP|PU HT|Colisage|SIG|EBE|DLC)\b/;

function fichiersSource(dossier) {
  const sortie = [];
  for (const nom of readdirSync(dossier)) {
    const complet = join(dossier, nom);
    if (statSync(complet).isDirectory()) {
      sortie.push(...fichiersSource(complet));
    } else if (/\.(ts|tsx)$/.test(nom)) {
      sortie.push(complet);
    }
  }
  return sortie;
}

test('DZ-01 : la navigation parle de boutique, sans sigle technique', () => {
  const nav = lire('src/lib/workspace-nav.ts');
  assert.ok(nav.includes('{ href: "/cloture"'), 'la clôture doit rester une entrée de premier niveau');
  const titres = [...nav.matchAll(/title:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(titres.length >= 10, 'les liens de navigation doivent être titrés');
  for (const titre of titres) {
    assert.ok(!JARGON_FR.test(titre), `sigle technique dans la navigation : ${titre}`);
    assert.ok(titre.length <= 32, `titre de navigation trop long : ${titre}`);
  }
  assert.ok(titres.includes('Fermer la caisse'), 'la clôture doit s’appeler « Fermer la caisse »');
});

test('DZ-02 : l’arabe de boutique impose وصل et الكاسة, jamais تذكرة', () => {
  for (const fichier of FICHIERS_ARABES) {
    const source = lire(fichier);
    assert.ok(!/تذكرة|تذاكر/u.test(source), `« تذكرة » interdit dans ${fichier} : utiliser وصل / وصولات`);
  }
  const arabe = FICHIERS_ARABES.map(lire).join('\n');
  assert.ok(arabe.includes('وصل المطبخ'), 'le bon cuisine doit être « وصل المطبخ »');
  assert.ok(lire('src/lib/i18n-dict.ts').includes('الكاسة'), 'la caisse doit être « الكاسة »');
});

test('DZ-03 : la monnaie s’écrit دج en arabe et DA en français/anglais', () => {
  for (const fichier of FICHIERS_ARABES) {
    const source = lire(fichier);
    assert.ok(!source.includes('د.ج'), `« د.ج » interdit dans ${fichier} : écrire دج`);
    assert.ok(!source.includes('DZD'), `« DZD » interdit dans ${fichier} : écrire دج`);
  }
  const en = lire('src/lib/i18n-en.ts');
  assert.ok(!en.includes('DZD'), 'l’anglais doit écrire DA');
});

test('DZ-04 : les messages d’erreur restent humains et sans marque technique', () => {
  const erreurs = lireVisible('src/lib/erreurs-db.ts').replace(/const MOTIFS_TECHNIQUES_P0001 = .*?;\n/s, '');
  assert.ok(!erreurs.includes('Supabase'), 'inutile de nommer la base de données dans un message');
  const messages = [...erreurs.matchAll(/"([^"]{20,})"/g)].map((m) => m[1]);
  for (const message of messages) {
    assert.ok(!/\b(SQL|RPC|RLS|PGRST\d|constraint|trigger)\b/i.test(message), `message technique visible : ${message}`);
  }
  assert.match(erreurs, /internet/i, 'une coupure réseau doit être expliquée simplement');
});

test('DZ-05 : les écrans du quotidien n’affichent plus de codes internes', () => {
  const interdits = [
    ['src/components/cost-sheet-form.tsx', /RC-0\d/],
    ['src/components/thermal-print-controls.tsx', /RawBT|ESC\/POS|GS v 0/],
    ['src/components/conformite-fiscale-panel.tsx', /SHA-256|Hostarts|PostgreSQL/],
    ['src/components/storage-mode-settings.tsx', /Supabase/],
  ];
  for (const [fichier, motif] of interdits) {
    assert.ok(!motif.test(lireVisible(fichier)), `vocabulaire technique visible dans ${fichier}`);
  }
});

test('DZ-06 : l’écran de connexion porte la marque PâtisGest, sans badge prématuré', () => {
  const page = lire('src/app/(auth)/connexion/page.tsx');
  const formulaire = lire('src/app/(auth)/connexion/login-form.tsx');
  assert.ok(/PâtisGest/.test(page), 'la marque PâtisGest doit être visible');
  assert.ok(!/Maison Pistache/.test(page), 'la marque de démonstration ne doit plus apparaître');
  assert.ok(!/VÉRIFIÉ · PRÊT POUR L’ATELIER/.test(formulaire), 'pas de badge de vérification avant connexion');
  const motsCles = [...page.matchAll(/<LanguageToggle/g)].length;
  assert.ok(motsCles <= 1, 'un seul sélecteur de langue sur la page de connexion');
});

test('DZ-07 : les pluriels arabes utilisent des emplacements {n} valides', () => {
  for (const fichier of FICHIERS_ARABES) {
    const source = lire(fichier);
    assert.ok(!/\{عدد\}|\{نوع\}|\{مزود\}|\{مبلغ\}/u.test(source), `emplacement arabe invalide dans ${fichier} : utiliser {n}`);
  }
  const dict = lire('src/lib/i18n-dict.ts');
  assert.ok(!/\{nombre\}|\{count\}/.test(dict), 'les emplacements doivent rester {n} côté arabe');
});

test('DZ-08 : la clôture reste accessible au vendeur sans mode avancé', () => {
  const nav = lire('src/lib/workspace-nav.ts');
  const bloc = nav.slice(nav.indexOf('{ href: "/cloture"'));
  assert.ok(bloc.includes('primary: true'), 'la clôture doit être primaire');
  assert.ok(!bloc.slice(0, 240).includes('advanced: true'), 'la clôture ne doit jamais être avancée');
  const engine = lire('src/lib/four-trades-engine.ts');
  assert.ok(engine.includes('"/cloture"'), 'les essentiels du vendeur incluent la clôture');
});

test('DZ-09 : aucun écran du quotidien ne parle « tickets » en arabe', () => {
  for (const fichier of fichiersSource(join(racine, 'src/components'))) {
    const source = readFileSync(fichier, 'utf8');
    assert.ok(!/تذكرة|تذاكر/u.test(source), `« تذكرة » restant dans ${fichier}`);
  }
});

test('DZ-10 : les montants restent lisibles de gauche à droite en arabe', () => {
  const money = lire('src/components/money-text.tsx');
  assert.match(money, /dir="ltr"/, 'MoneyText doit forcer le sens gauche → droite');
  assert.match(money, /unicodeBidi:\s*"isolate"/, 'MoneyText doit isoler le montant dans la phrase RTL');
  for (const ecran of ['src/components/cloture-form.tsx', 'src/components/dashboard-workspace.tsx']) {
    assert.match(lireVisible(ecran), /MoneyText/, `${ecran} doit isoler ses montants`);
  }
});

test('DZ-11 : l’assistant parle comme un boulanger, pas comme un développeur', () => {
  for (const fichier of ['src/lib/assistant/read-response.ts', 'src/lib/assistant/analysis.ts']) {
    const visible = lireVisible(fichier);
    assert.ok(!/FEFO|PU HT|\bSIG\b|\bEBE\b|idempotent|atomique/.test(visible), `jargon restant dans ${fichier}`);
  }
  const reponse = lireVisible('src/lib/assistant/read-response.ts');
  assert.match(reponse, /Ventes d’aujourd’hui/, 'le chiffre du jour doit s’appeler « ventes »');
  assert.match(reponse, /الكريدي/, 'l’arabe doit dire « الكريدي » pour les crédits');
});

test('DZ-12 : la marque de démonstration a disparu des fichiers', () => {
  const restes = fichiersSource(join(racine, 'src')).filter((f) => /maison-pistache/i.test(readFileSync(f, 'utf8')));
  assert.deepEqual(restes, [], 'aucun fichier ne doit plus porter « maison-pistache »');
  const page = lire('src/app/(auth)/connexion/page.tsx');
  assert.match(page, /patisgest-showcase/, 'le showcase porte le nom PâtisGest');
  assert.ok(!/maison-pistache/i.test(page), 'plus de référence à l’ancien nom');
});

test('DZ-13 : aucune migration ni clé serveur ne s’affiche dans l’interface', () => {
  const dossierApi = join(racine, 'src/app/api');
  const fichiers = [
    ...fichiersSource(dossierApi),
    ...fichiersSource(join(racine, 'src/lib')).filter((f) => /\/actions-[^/]+\.ts$/.test(f)),
    ...fichiersSource(join(racine, 'src/components')),
  ];
  const interdits = /(?:Migration|migration)(?:\s+SQL)?\s+\d+|signature HMAC|migration SQL/;
  for (const fichier of fichiers) {
    const visible = readFileSync(fichier, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    assert.ok(!interdits.test(visible), `jargon technique visible dans ${fichier}`);
  }
});

test('DZ-14 : l’assistant répond en anglais simple et refuse toujours les actions destructrices', async () => {
  const { answerReadQuestion } = await import('../src/lib/assistant/read-response.ts');
  const resume = {
    todayRevenueDa: 1200, yesterdayRevenueDa: 725, weekRevenueDa: 1925, monthRevenueDa: 1925,
    openCreditsDa: 0, debtors: [], allDebtors: [], alerts: [], cakes: [], stock: [],
    supplierItems: [], cashVarianceDa: null, analysis: undefined,
  };
  const t = (q) => answerReadQuestion(q, resume, 'en');
  assert.match(t('what did I sell today'), /Today’s sales/);
  assert.match(t('who owes me money'), /Money owed by customers|Nobody owes/);
  assert.match(t('do I still have butter'), /Name one product only/);
  assert.doesNotMatch(t('what did I sell today'), /Ventes|Argent chez/);
  assert.match(t('delete all sales'), /Not allowed from here/);
  assert.match(t('wipe the stock'), /Not allowed from here/);
});

test('DZ-15 : ouvrir une commande exige toujours une recette liée (contrat intact)', () => {
  const commandes = lireVisible('src/components/cake-forms.tsx');
  const champ = commandes.slice(commandes.indexOf('name="versionId"'), commandes.indexOf('name="versionId"') + 120);
  assert.match(champ, /required/, 'versionId reste obligatoire : le serveur l’attend');
  assert.ok(!/value="libre"|sans recette liée/.test(commandes), 'aucune option « gâteau libre » sans décision de contrat');
});

test('DZ-16 : les options de caisse restent montées, jamais démontées', () => {
  const caisse = lireVisible('src/components/sale-composer.tsx');
  assert.match(caisse, /<details/, 'les options secondaires vivent dans un tiroir');
  assert.match(caisse, /<summary[^>]*>[\s\S]{0,120}Options/, 'le tiroir est nommé « + Options »');
  for (const champ of ['name: "packagingId"', 'name: "packagingDa"', 'loyaltyTelephone']) {
    assert.ok(caisse.includes(champ), `${champ} doit rester dans le formulaire`);
  }
});
