// Diagnostic local volontairement limité à PGlite. Ne pas utiliser pour déployer.
// Exécution : node --experimental-strip-types tests/audit-sprints-sql.mjs [--candidate]
//
// Vérifie, sur la chaîne active puis les brouillons/candidats 72-75 :
//  1. un vendeur ne peut pas acheter à prix figé inférieur au catalogue sans PIN ;
//  2. la vue vendeur est plafonnée aux 3 derniers tickets ;
//  3. le rejeu des anciennes migrations 68/69 ne crée pas d'ambiguïté d'import ;
//  4. après réapplication des candidats (scénario de déploiement : les migrations
//     s'appliquent dans l'ordre), les protections remise PIN et vue plafonnée
//     sont restaurées.
//
// Note : rejouer seule la migration 68 (ou 69) restaure ses anciennes
// définitions, antérieures aux protections des candidats. Ce n'est pas un
// scénario de déploiement (les migrations s'appliquent une fois, dans l'ordre) ;
// le diagnostic réapplique donc les candidats avant de vérifier les protections.
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

const { db } = await creerChaineActive();
const dir = process.argv.includes('--candidate') ? 'candidats-en-cours' : 'brouillons-sprints-non-valides';
const drafts = ['72-verite-caisse-et-antivol.sql.txt', '73-cakes-labo-stock-couts.sql.txt', '74-terrain-dz-offline-securite.sql.txt', '75-hotfix-pilote-securite-caisse.sql.txt'];
let unsafe = false;
try {
  for (const draft of drafts) {
    await db.exec(await readFile(new URL(`../../audit/${dir}/${draft}`, import.meta.url), 'utf8'));
  }
  const C='31313131-3131-4131-8131-313131313073', SHOP='32323232-3232-4232-8232-323232323001';
  const USER='33333333-3333-4333-8333-333333333002', AUTH='34343434-3434-4434-8434-343434343002';
  const ARTICLE='36363636-3636-4636-8636-363636363001';
  await db.exec(`
    insert into auth.users(id,email) values ('${AUTH}','vendeur-audit@example.test');
    insert into public.clients(id,nom) values ('${C}','Audit local');
    insert into public.sites(id,client_id,nom,type) values ('${SHOP}','${C}','Boutique','boutique');
    insert into public.utilisateurs(id,client_id,auth_user_id,email,nom,role) values ('${USER}','${C}','${AUTH}','vendeur-audit@example.test','Vendeur','vendeur');
    insert into public.equipe_sites(utilisateur_id,site_id) values ('${USER}','${SHOP}');
    insert into public.articles(id,client_id,code,nom,niveau,unite,pv_ht,tva) values ('${ARTICLE}','${C}','AUDIT','Article','produit','pcs',200,0);
    select set_config('test.uid','${AUTH}',false);
    set role authenticated;
  `);
  try {
    const result=await db.query(`select public.vendre_panier_complet($1::uuid,$2::jsonb,'audit-prix','especes',0,0,null,null,null,null,null,null::date) as sale`, [SHOP,JSON.stringify([{articleId:ARTICLE,qte:1,puFige:1}])]);
    const total=Number(result.rows[0].sale.totalTTC);
    if (total < 200) { unsafe=true; console.error(`ÉCHEC sécurité : vente vendeur à ${total} DA pour un catalogue à 200 DA, remise 0 et sans PIN.`); }
    else console.log(`Prix vendeur contrôlé : ${total} DA.`);
  } catch(e) { if (e.code === '42501' && /Prix fige different du catalogue/.test(e.message)) console.log('Prix non autorisé rejeté.'); else { unsafe=true; console.error(`Diagnostic prix non concluant : ${e.code ?? ''} ${e.message}`); } }
  for (let i=0;i<4;i++) await db.query(`select public.vendre_panier_complet($1::uuid,$2::jsonb,$3::text,'especes',0,0,null,null,null,null)`, [SHOP,JSON.stringify([{articleId:ARTICLE,qte:1}]),`audit-vue-${i}`]);
  const before=Number((await db.query('select count(*)::int n from public.vendeur_ventes')).rows[0].n);
  if (before !== 3) { unsafe=true; console.error(`ÉCHEC vue vendeur initiale : ${before} tickets visibles au lieu de 3.`); }
  await db.exec('reset role');

  const reappliquer = async () => {
    for (const draft of drafts) {
      await db.exec(await readFile(new URL(`../../audit/${dir}/${draft}`, import.meta.url), 'utf8'));
    }
  };
  const verifierProtections = async (contexte, ticket) => {
    await db.exec('set role authenticated');
    const n=Number((await db.query('select count(*)::int n from public.vendeur_ventes')).rows[0].n);
    if (n > 3) { unsafe=true; console.error(`ÉCHEC confidentialité ${contexte} : ${n} tickets visibles au lieu de 3 maximum.`); }
    else console.log(`Vue vendeur plafonnée ${contexte} : ${n} tickets.`);
    try {
      const sale = await db.query(`select public.vendre_panier_complet($1::uuid,$2::jsonb,$3::text,'especes',199,0,null,null,null,null) as sale`, [SHOP,JSON.stringify([{articleId:ARTICLE,qte:1}]),ticket]);
      unsafe=true; console.error(`ÉCHEC sécurité ${contexte} : vendeur a appliqué 199 DA de remise sans PIN (total ${sale.rows[0].sale.totalTTC}).`);
    } catch(e) {
      if (e.code === '42501' && /remise/i.test(e.message)) console.log(`Remise vendeur sans PIN rejetée ${contexte}.`);
      else { unsafe=true; console.error(`Contrôle remise ${contexte} non concluant : ${e.code ?? ''} ${e.message}`); }
    }
    await db.exec('reset role');
  };

  await db.exec(await readFile(new URL('../supabase/68-solidification-backend-et-bases.sql', import.meta.url),'utf8'));
  try {
    // EXPLAIN résout les surcharges sans lancer l'import ou muter les données.
    await db.query("explain select public.importer_pack_patisserie_dz('patisserie','normal')");
    console.log('Rejeu migration 68 : appel à deux arguments non ambigu.');
  } catch(e) {
    if(e.code==='42725') { unsafe=true; console.error(`ÉCHEC rejeu : surcharge ambiguë (${e.code}).`); }
    else throw e;
  }
  // La migration 68 est antérieure aux protections des candidats 72-75 : son
  // rejeu restaure ses anciennes définitions (attendu, hors scénario de
  // déploiement). On réapplique les candidats puis on vérifie les protections.
  await reappliquer();
  await verifierProtections('après rejeu 68 + réapplication des candidats', 'audit-rejeu-68');
  let mig69Ok = false;
  try {
    await db.exec(await readFile(new URL('../supabase/69-solidification-integrite-complete.sql', import.meta.url),'utf8'));
    mig69Ok = true;
    console.log('Rejeu 69 sans erreur de vue (autorisations restantes non vérifiées).');
  } catch(e) {
    unsafe=true; console.error(`ÉCHEC rejeu 69 : ${e.code ?? ''} ${e.message}`);
  }
  // La migration 69 redéfinit aussi vendeur_ventes et vendre_panier_complet
  // sans les protections des candidats : on les réapplique et on revérifie.
  // (Si le rejeu 69 a échoué, la session peut être inutilisable : on saute
  // cette vérification, l'échec est déjà comptabilisé.)
  if (mig69Ok) {
    await reappliquer();
    await verifierProtections('après rejeu 69 + réapplication des candidats', 'audit-rejeu-69');
  }
} finally { await db.close(); }
if (unsafe) process.exitCode=1;
