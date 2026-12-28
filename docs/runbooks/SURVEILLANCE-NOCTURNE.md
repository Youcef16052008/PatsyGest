# Runbook — « qui surveille les workflows à 3 h du matin » (S19-F001 résidu, P3)

## Les veilleurs automatiques (déjà en place)
| Workflow | Déclenchement | Ce qu'il fait | Échec visible où |
|---|---|---|---|
| `cron-connectivite` | cron nocturne | sonde l'app + la base, alerte si KO | e-mail du workflow + `/api/health/stack` |
| `sauvegarde-free` | cron | export pg_dump vers stockage externe | workflow rouge |
| `observabilite-sondes` | cron | sondes métier (schéma, connexion) | workflow rouge |

## Les matinées (ce que le patron fait à l'ouverture)
1. Ouvrir GitHub → Actions → filtrer les exécutions nocturnes : **toute croix
   rouge des 3 veilleurs = incident**, pas une notification optionnelle.
2. Ouvrir `/api/health/stack` (auth CRON_SECRET) : vérifier
   `schema` (doit être ≥ `VERSION_SCHEMA_REQUISE`), `db`, `auth`.
3. Regarder le compteur d'incidents du journal (migration 87) :
   ```sql
   select * from public.journal_incidents order by jour desc limit 7;
   ```
   Toute ligne avec `perdus > 0` = des écritures d'audit perdues ce jour-là :
   non bloquant pour les ventes, mais à noter.

## Si un veilleur est rouge
- `cron-connectivite` rouge seul : l'app ou la base était inaccessible la nuit
  (pause gratuite Supabase ? redémarrer le projet) ;
- `sauvegarde-free` rouge : **relancer immédiatement** et vérifier la dernière
  archive datée — une nuit sans sauvegarde est le seul incident du lot qui ne
  se rattrape pas le lendemain ;
- tout rouge + clients dans la rue : suivre le plan de continuité (caisse
  papier, resynchronisation hors-ligne déjà prévue par la file PWA).

## Ce runbook ne suppose PAS une astreinte
Les veilleurs Workflows ne paguent personne : ils laissent une trace rouge
datée que l'ouverture du jour doit lire. C'est voulu — zéro pager, zéro
dépendance à un service d'alerting tiers non payé.
