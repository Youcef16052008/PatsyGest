# Note de schéma — ce que la version 66 ajoute

**Migration** : `patisgest-app/supabase/66-durcissement-zero-papier-dz.sql` (47 668 octets en UTF-8, 47 491 caractères)
**Rattrapage** : `patisgest-app/supabase/67-charges-factures-rattrapage.sql`
**Empreinte 66** : `6ea540bc9294b870031618b3225d6c34ba4fb252800eff20999432377edecfe1`

La 66 est **strictement additive** : elle ne supprime aucune colonne, ne change aucun type, ne
retire aucune donnée. Une application d'avant la 66 continue de fonctionner sur une base en 66.

---

## 1. Colonnes ajoutées

### `clients` — fiscalité algérienne

| Colonne | Type | Rôle |
|---|---|---|
| `rc` | text | registre de commerce |
| `nif` | text | numéro d'identification fiscale |
| `nis` | text | numéro d'identification statistique |
| `ai` | text | article d'imposition |
| `regime_fiscal` | text not null default `'IFU'` | contrainte `IN ('IFU','REEL','AUTO_ENTREPRENEUR')` |
| `profil_metier_json` | jsonb | profil métier partagé (secteur, activités) |

### `ventes` — caisse DZ

| Colonne | Type | Rôle |
|---|---|---|
| `remise_da` | numeric(12,2) not null default 0 | remise anti-gaspillage, plafonnée à 90 % du ticket |
| `emballage_da` | numeric(12,2) not null default 0 | supplément boîte / emballage |
| `emballage_libelle` | text | libellé libre, 80 caractères max |
| `paiements_detail` | jsonb not null default `'[]'` | ventilation des paiements mixtes : `[{mode, amountDa}]` |

Ces quatre colonnes existaient dans le code d'écriture bien avant la 66 ; sans elles, les
paiements mixtes n'étaient **pas persistés**.

### `clotures` — créneau de service

| Colonne | Type | Rôle |
|---|---|---|
| `shift_label` | text not null default `'journee'` | `journee`, `matin`, `soir`, `ramadan_nuit` |

Contrainte : `clotures_shift_label_check`. Valeurs normalisées côté application par
`normaliserShiftCloture` (`src/lib/dz-date.ts`).

> La colonne existait dans la 66 depuis le début, mais **personne ne l'écrivait** : elle est
> restée à `'journee'` pour toutes les clôtures jusqu'à ce que `valider_tiroir_jour` et
> `saisir_cloture` soient patchés (voir §3).

## 2. Tables créées ou complétées

| Table | Origine | Note |
|---|---|---|
| `charges_factures` | migration 64, **rattrapée par 67** | factures gaz / électricité / eau / loyer, isolées par `client_id`, 4 policies |
| `sorties_tiroir` | 65 | suppression réservée au propriétaire (`canDeleteDrawerCashOut`) |
| `cake_dz_metadata` | 65 | brief gâteau |
| `pricing_hub_configs` | 65 | configuration de la tarification |
| `pointages_express` | 65 | pointage rapide |
| `dettes_grossistes` | 65 | dettes fournisseurs en mode terrain |

## 3. Fonctions modifiées (patches, pas réécritures)

La 66 **ne réécrit pas** les fichiers historiques. Elle patche les corps installés en lisant
`pg_get_functiondef`, avec des **gardes** qui lèvent si le corps ne correspond pas à ce qui est
attendu. Autrement dit : soit le patch s'applique exactement, soit la migration échoue — jamais
un patch à moitié.

| Fonction | Ce qui change | Garde |
|---|---|---|
| `valider_tiroir_jour` | calcule l'attendu côté serveur (ventes espèces mixtes + crédits − avoirs − sorties − avances) ; écrit `shift_label` | refus si le corps ne correspond pas |
| `saisir_cloture` | écrit `shift_label` sur le second chemin de clôture | `raise` si `insert into public.clotures (…)` ou `values (…)` introuvable |
| `vendre_panier` | renommée `_vendre_panier_coeur` ; nouvelle signature 8 arguments qui applique remise / emballage / paiements | refus si la garde des modes de paiement est absente ou ambiguë |
| `importer_pack_patisserie_dz` | deux littéraux fiscaux alignés (baguette 10 DA, farine 20 DA/kg) | refus si le pack de la 57 est inattendu |
| `patisgest_verifier_references_tenant_dump` | liste de tables étendue à 44 | — |
| `patisgest_restaurer_sauvegarde_interne` | filtre `v_presentes` sur `to_regclass` | — |

### Le cas `vendre_panier`

Il existe désormais **deux** signatures, volontairement :

```
vendre_panier(uuid, jsonb, text, text)                                   → relais de 55 caractères
vendre_panier(uuid, jsonb, text, text, numeric, numeric, text, jsonb)    → logique réelle
_vendre_panier_coeur(uuid, jsonb, text, text)                            → métier (stock FEFO)
```

La 4-arguments **appelle le cœur directement**, jamais la 8-arguments : sinon récursion. Aucun
appelant existant n'est cassé ; l'application tente la 8-arguments et retombe sur la
4-arguments si la base est plus ancienne (`PGRST202` / `42883`).

### Fonctions créées

| Fonction | Rôle |
|---|---|
| `enregistrer_ajustement_inventaire(p_article_id, p_site_id, p_delta, p_pu, p_motif)` | ajustement d'inventaire atomique |
| `enregistrer_paiement_dette_grossiste(p_dette_id, p_montant_da, p_mode, p_note)` | règlement de dette fournisseur |
| `patisgest_site_text_autorise(text)` | contrôle de site sur identifiant textuel |
| `patisgest_audit_terrain_dz()` | déclencheur d'audit terrain DZ |

## 4. Ce que la 66 ne touche pas

- **La Loi 18-07 et la piste d'audit** : `journal_audit` reste immuable, la 66 n'y ajoute aucune
  écriture directe.
- **Les policies existantes** : aucune policy n'est supprimée ; les nouvelles tables reçoivent les
  leurs.
- **Les migrations 01 à 65** : aucun fichier n'est réécrit. C'est vérifiable par les empreintes du
  manifeste.

## 5. Chiffres de contrôle après application (production, 2026-12-05)

| Indicateur | Valeur |
|---|---|
| `app_schema_version` | 66 |
| Tables `public` | 68 |
| Fonctions `public` | 142 |
| `charges_factures` | 1 table, 4 policies, 0 ligne |
| `clotures.shift_label` | présente |
| Colonnes POS / fiscales | 4/4 et 6/6 |
| Données métier | 3 clients, 14 ventes, 50 articles, 7 sites, 23 lots, 32 mouvements |

Preuves fonctionnelles (transaction annulée, tenant jetable) : les deux chemins de clôture
écrivent `shift_label`, et une vente 2 × 10 DA avec remise 5 et emballage 15 donne
`total_ttc = 30` avec un paiement mixte persisté. Détail : `audit/RAPPORT-PILOTE-66.md`.
