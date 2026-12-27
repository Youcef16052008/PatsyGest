# Runbook — GC des OF orphelins (S06-F005, P3)

## Problème
Un ordre de fabrication (`creer_of`) dont le client ou l'article lié a été
supprimé ensuite (ou dont la transaction d'écriture du lot a échoué) laisse
une ligne `of` sans lot de production associé : un « OF orphelin ». Il ne casse
pas les ventes (FEFO ignore les OF sans lots) mais pollue les écrans de
production et les KPI de rendement.

## Détection (à lancer chaque semaine, Supabase SQL Editor)
```sql
select o.id, o.client_id, o.article_id, o.date_production, o.qte_prevue,
       (select count(*) from public.lots l where l.ref = o.ref) as lots_lies
from public.of o
where o.statut <> 'annule'
  and not exists (select 1 from public.lots l where l.ref = o.ref)
order by o.date_production desc
limit 100;
```

## Traitement
- **OF du jour, campagne en cours** : ne rien faire — la production finit de
  s'écrire ; re-détecter demain.
- **OF > 48 h sans lot** : `update public.of set statut='annule' where id=…;`
  puis noter l'incident dans `journal_incidents` (une ligne manuelle suffit :
  `select public.patisgest_journaliser('<client>', 'gc_of_orphelin', 'of', '<id>', '{}');`).
- **Récurrent sur un même client/article** : ouvrir une mission — la cause est
  un crash d'écriture de lot (rollback partiel), pas une donnée sale.

## Ce qu'il ne faut JAMAIS faire
- Supprimer la ligne `of` (le journal d'audit et les KPI de rendement la
  référencent) ;
- Créer un lot à la main pour « réparer » (fausserait le CUMP et le FEFO).
