"use client";
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { receive, type State, type Article } from '@/lib/patisgest-store';
import { canAccessModule, type Role } from '@/lib/permissions';
import { PurchaseOperations, ProductionOperations, TransferOperations } from './sprint2-operations';
import { RecipeOperations } from './recipe-operations';
import { ClosingOperations } from './closing-operations';
import { QualityOperations } from './quality-operations';
import { CakeOperations } from './cake-operations';
import { TraceOperations } from './trace-operations';
import { PlanningOperations } from './planning-operations';
import { SimulationOperations } from './simulation-operations';
import DemoCaisse from './demo-caisse';
import { useDemoWorkspace } from './demo-workspace';
import { useTranslator } from './locale-provider';
import StockList from './stock-list';
import FreeRecipesWorkspace from './free-recipes-workspace';
import KitchenLabScreen from './kitchen-lab-screen';
import ProductPhotoPicker from './product-photo-picker';
import InvoicePhotoIntake from './invoice-photo-intake';
import SellerBlindClosing from './seller-blind-closing';
import RestockRequestQuickForm from './restock-request-quick-form';
import {
  DEMO_OWNER_ALERTS_KEY_PREFIX,
  evaluateEmployeePriceSubmission,
  type OwnerPriceAlert,
} from '@/lib/owner-price-guard';
import { DEMO_SITES, demoLots, demoOrders } from '@/lib/demo-workspace';
import { computeUnitPriceFromTotal, generateQuickLotNumber, generateSimpleArticleCode } from '@/lib/dz-simplify';
import { jourLocal, stockArticle, indexLots } from '@/lib/workspace-data';
import { Disclosure, Notice, PageIntro } from './workspace-ui';
import { Icon } from './workspace-icons';

type Module = 'stocks'|'achats'|'recettes'|'caisse'|'production'|'transferts'|'cloture'|'qualite'|'cake-design'|'tracabilite'|'planning'|'simulation';
const field='pg-input';
const btn='pg-button';
const box='pg-card pg-card-pad';
export default function DemoModule({ module, role, filtre, shop }: { module: Module; role: Role; filtre?: string; shop?: string }) {
  const { data, save: persist } = useDemoWorkspace();
  const tx = useTranslator();
  const [message, setMessage] = useState('');
  const [quickPriceMode, setQuickPriceMode] = useState<'total' | 'unit'>('total');
  function save(next: State) {
    if (persist(next)) return true;
    setMessage('Enregistrement local impossible.');
    return false;
  }
  if (!data) return <p role="status">{tx("Chargement de la démo…")}</p>;
  if (!canAccessModule(role, module)) {
    return (
      <Notice kind="warning">
        Ce module n’est pas disponible pour votre rôle.{" "}
        <Link href="/tableau-de-bord" className="font-bold underline">
          Retour au tableau de bord
        </Link>
      </Notice>
    );
  }
  const db=data;
  const isOwner = role === 'proprietaire';
  const isLabo = role === 'labo';
  const isSeller = role === 'vendeur';
  const canEdit = role !== 'vendeur';
  function addArticle(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    const nom=String(f.get('nom')).trim();
    const rawCode=String(f.get('code') ?? '').trim();
    const code=rawCode || generateSimpleArticleCode(nom, db.articles.map(a=>a.code));
    if (!code||!nom||db.articles.some(a=>a.code.toLowerCase()===code.toLowerCase())) {setMessage('Code et nom requis ; le code doit être unique.'); return;}
    const prixTtc=Number(f.get('prix') ?? 0);
    const tva=isOwner ? Number(f.get('tva')??0) : 0;
    if (!Number.isFinite(prixTtc)||prixTtc<0||!Number.isFinite(tva)||tva<0||tva>100) {setMessage('Valeurs invalides.');return;}
    const prixHt = isOwner ? (tva>0?Math.round((prixTtc/(1+tva/100))*100)/100:prixTtc) : 0;
    const a:Article={id:crypto.randomUUID(),code,nom,niveau:String(f.get('niveau') ?? 'produit')==='matiere'?'matiere':'produit',unite:String(f.get('unite') ?? 'pcs').trim()||'pcs',seuil:Number(f.get('seuil') ?? 0),prix:prixHt,tva};
    if (!Number.isFinite(a.seuil)||a.seuil<0) {setMessage('Valeurs invalides.');return;}
    if (save({...db,articles:[...db.articles,a]})) {
      if (isLabo && prixTtc > 0) {
        const alert = evaluateEmployeePriceSubmission({
          cibleType: "article",
          cibleId: a.id,
          nomProduit: a.nom,
          categorie: a.niveau === "produit" ? "gateau_entier" : "autre",
          prixSaisiDa: Math.round(prixTtc * 100) / 100,
          coutEstimeDa: null,
          auteurNom: "Labo",
          auteurRole: "labo",
        });
        if (alert) {
          try {
            const alertKey = `${DEMO_OWNER_ALERTS_KEY_PREFIX}demo`;
            const raw = window.localStorage.getItem(alertKey);
            const list: OwnerPriceAlert[] = raw ? JSON.parse(raw) : [];
            window.localStorage.setItem(alertKey, JSON.stringify([alert, ...(Array.isArray(list) ? list : [])]));
            window.dispatchEvent(new Event("patisgest-owner-alerts"));
          } catch {
            /* ignore */
          }
        }
        setMessage(`Article « ${a.nom} » créé (prix suggéré ${Math.round(prixTtc)} DA transmis au propriétaire pour validation).`);
      } else {
        setMessage(isLabo ? 'Article créé (en attente de prix par le propriétaire pour la caisse).' : 'Article ajouté localement.');
      }
      e.currentTarget.reset();
    }
  }
  function addLot(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    try {
      const qte=Number(f.get('qte'));
      const rawPu=Number(f.get('pu') ?? 0);
      const pu=isOwner ? (quickPriceMode === 'total' ? computeUnitPriceFromTotal(rawPu, qte) : rawPu) : 0;
      const numero=String(f.get('numero') ?? '').trim() || generateQuickLotNumber();
      const site=String(f.get('site') ?? 'Boutique');
      const next=receive(db,{articleId:String(f.get('article')),numero,site,qte,pu,dlc:String(f.get('dlc') ?? '')});
      if (save(next)) {e.currentTarget.reset();setMessage('Achat / lot enregistré localement.');}
    } catch(err){setMessage(err instanceof Error?err.message:'Erreur');}
  }
  const title={stocks:isSeller?'Stocks boutique & Réassort':'Stocks & Achats',achats:'Achats & fournisseurs',recettes:isOwner?'Recettes & Coûts':'Recettes & grammages',caisse:'Caisse rapide',production:'Production',transferts:'Transferts',cloture:isSeller?'Comptage de caisse':'Clôture & pertes',qualite:'HACCP & qualité','cake-design':'Commandes & Gâteaux',tracabilite:'Traçabilité des lots',planning:'Planning de production',simulation:'Simulation de prix'}[module];
  const descriptions: Partial<Record<Module, string>> = {
    stocks: isSeller
      ? "Regardez ce qui reste, et demandez au labo ce qui manque."
      : "Ce qui reste, ce qui manque, et ce qui vient d’arriver.",
    caisse: "Grosses tuiles visuelles pour encaisser vite au comptoir.",
    recettes: isOwner
      ? "Écrivez une recette, voyez son coût et choisissez votre prix."
      : "Notez vos recettes et leurs quantités (sans les coûts).",
    "cake-design": "Mariages, anniversaires, acomptes payés, reste à encaisser et WhatsApp client.",
    cloture: isSeller ? "Comptez les espèces de votre tiroir en fin de journée." : undefined,
  };
  const today = jourLocal();
  const lots = demoLots(db);
  const stockSuggestions = module === 'recettes'
    ? db.articles.filter((a) => a.niveau === 'matiere').map((a) => {
        const latestLot = db.lots.filter((l) => l.articleId === a.id && l.pu > 0).at(-1);
        return { id: a.id, nom: a.nom, unite: a.unite, prixUnitaireDa: latestLot ? latestLot.pu : null };
      })
    : [];
  return <div className="pg-stack"><PageIntro title={title} label={module === "stocks" ? "Inventaire" : module === "caisse" ? "Boutique" : module === "production" ? "Laboratoire" : undefined}
    description={descriptions[module]}
    actions={
      module === "caisse" ? (
        <Link href="/cake-design" className="pg-button pg-button-secondary">Acomptes &amp; commandes →</Link>
      ) : module === "production" ? (
        <Link href="/planning#demain-au-labo" className="pg-button pg-button-secondary">Demain au labo →</Link>
      ) : undefined
    }/>
    {message && <p role="status" className="rounded-lg bg-violet-50 p-3 text-sm text-violet-900">{message}</p>}
    {module === 'stocks' && <>
      {canEdit && <div id="nouvel-article" className="pg-stack">
        <section className="pg-card pg-card-pad pg-stock-actions" aria-label="Entrée de stock">
          <div className="pg-card-head">
            <div>
              <h2>Que voulez-vous faire ?</h2>
              <p>Deux gestes suffisent : ce qui arrive, ou un nouveau produit.</p>
            </div>
          </div>
          <div className="pg-stock-action-buttons">
            <details className="pg-stock-action" id="arrive">
              <summary><span className="pg-emblem"><Icon name="box" size={20}/></span><span><b>Ça vient d’arriver</b><small>Farine, beurre, gâteaux reçus…</small></span></summary>
              <form onSubmit={addLot} className="pg-stock-form">
                <div className="pg-stock-form-row">
                  <label className="pg-field pg-stock-form-wide">Quel article ?
                    <select name="article" className="pg-input" defaultValue="">
                      <option value="">— choisir —</option>
                      {db.articles.map((a) => <option value={a.id} key={a.id}>{a.nom} ({a.unite})</option>)}
                    </select>
                  </label>
                  <label className="pg-field">Combien ?<input name="qte" type="number" inputMode="decimal" min="0.0001" step="any" placeholder="0" required className="pg-input" /></label>
                  {isOwner && <label className="pg-field">Prix d’achat (DA)<input name="pu" type="number" inputMode="decimal" min="0" step="any" placeholder="0" required className="pg-input" /></label>}
                  <label className="pg-field">Où ?<select name="site" className="pg-input"><option>Labo</option><option>Boutique</option></select></label>
                </div>
                <details className="pg-recipe-more">
                  <summary className="pg-stock-plus"><Icon name="plus" size={14}/> Plus d’options (n° de bon, DLC)</summary>
                  <div className="pg-stock-form-row">
                    <label className="pg-field">N° de bon / facture<input name="numero" placeholder={`BON-${today.slice(0, 4)}`} className="pg-input" /></label>
                    <label className="pg-field">À consommer avant <span className="pg-hint">facultatif</span><input name="dlc" type="date" className="pg-input" /></label>
                  </div>
                </details>
                <div className="pg-stock-form-actions"><button className="pg-button">C’est entré en stock</button></div>
              </form>
            </details>

            <details className="pg-stock-action" id="article">
              <summary><span className="pg-emblem"><Icon name="plus" size={20}/></span><span><b>Nouvel article</b><small>Un produit ou un ingrédient à vendre</small></span></summary>
              <form onSubmit={addArticle} className="pg-stock-form">
                <div className="pg-stock-form-row">
                  <label className="pg-field pg-stock-form-wide">Nom<input name="nom" required maxLength={120} placeholder="Ex : Mille-feuille, Farine T45…" className="pg-input" /></label>
                  <label className="pg-field">C’est…<select name="niveau" className="pg-input"><option value="produit">Un gâteau à vendre</option><option value="matiere">Un ingrédient</option></select></label>
                  <label className="pg-field">Unité<select name="unite" defaultValue="pcs" className="pg-input"><option value="pcs">pièces</option><option value="kg">kg</option><option value="g">g</option><option value="L">litres</option><option value="ml">ml</option></select></label>
                  <label className="pg-field">{isLabo ? 'Prix proposé au patron (DA)' : 'Prix de vente (DA)'}<input name="prix" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={0} className="pg-input" /></label>
                </div>
                <details className="pg-recipe-more">
                  <summary className="pg-stock-plus"><Icon name="plus" size={14}/> Plus d’options (code, seuil, TVA)</summary>
                  <div className="pg-stock-form-row">
                    <label className="pg-field">Code article <span className="pg-hint">auto si vide</span><input name="code" maxLength={40} placeholder="PF-005" className="pg-input" /></label>
                    <label className="pg-field">Alerter sous… <span className="pg-hint">0 = jamais</span><input name="seuil" type="number" min="0" step="any" defaultValue={0} className="pg-input" /></label>
                    {isOwner && (
                      <label className="pg-field">TVA
                        <select name="tva" defaultValue="19" className="pg-input">
                          <option value="19">19 % — pâtisserie, gâteaux</option>
                          <option value="9">9 % — farine, lait, œufs</option>
                          <option value="0">0 % — exonéré / artisan</option>
                        </select>
                      </label>
                    )}
                  </div>
                </details>
                <div className="pg-stock-form-actions"><button className="pg-button">Ajouter l’article</button></div>
              </form>
            </details>
          </div>
        </section>
        <Disclosure title="Importer une facture / bon fournisseur (photo)" description="Prenez-la en photo : les lignes sont recopiées, vous vérifiez, puis ça entre en stock." icon="store">
          <InvoicePhotoIntake
            mode="demo"
            canReadCosts={isOwner}
            articles={db.articles.map((a) => ({ id: a.id, nom: a.nom, unite: a.unite }))}
            sites={DEMO_SITES}
            onDemoReceiveLines={(items) => {
              let next = db;
              for (const item of items) {
                next = receive(next, {
                  articleId: item.articleId,
                  numero: item.numero,
                  site: item.site,
                  qte: item.qte,
                  pu: isOwner ? item.pu : 0,
                  dlc: "",
                });
              }
              if (save(next)) {
                setMessage(`${items.length} ligne(s) ajoutée(s) au stock local.`);
              }
            }}
          />
        </Disclosure>
        <Disclosure title="Achat rapide / Dépense" description="3 champs essentiels : article, quantité et prix en DA." icon="store">
          <form onSubmit={addLot} className="grid gap-3 sm:grid-cols-3">
            <label className="pg-field">Article<select name="article" className="pg-input">{db.articles.map(a=><option value={a.id} key={a.id}>{a.nom} ({a.unite})</option>)}</select></label>
            <label className="pg-field">Quantité reçue<input name="qte" type="number" min="0.0001" step="any" placeholder="Quantité" required className="pg-input"/></label>
            {isOwner && (
              <div className="pg-field">
                <div className="flex items-center justify-between gap-2">
                  <span>Prix (DA)</span>
                  <select
                    aria-label="Mode de saisie du prix"
                    value={quickPriceMode}
                    onChange={(e) => setQuickPriceMode(e.target.value === 'unit' ? 'unit' : 'total')}
                    className="rounded border px-1.5 py-0.5 text-[11px]"
                  >
                    <option value="total">Prix total payé (DA)</option>
                    <option value="unit">Prix unitaire (DA)</option>
                  </select>
                </div>
                <input name="pu" type="number" min="0" step="any" placeholder={quickPriceMode === 'total' ? 'Ex : 4500 DA' : 'Ex : 180 DA'} required className="pg-input"/>
              </div>
            )}
            <details className="sm:col-span-3 rounded-lg border p-3">
              <summary className="cursor-pointer text-xs font-semibold">Options avancées (n° de lot auto, destination, péremption)</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="pg-field">N° Lot / Facture (auto si vide)<input name="numero" placeholder="ACH-..." className="pg-input"/></label>
                <label className="pg-field">Destination<select name="site" defaultValue="Boutique" className="pg-input"><option>Boutique</option><option>Labo</option></select></label>
                <label className="pg-field">Date péremption (optionnel)<input name="dlc" type="date" className="pg-input"/></label>
              </div>
            </details>
            <div className="sm:col-span-3"><button className="pg-button">Enregistrer l’achat</button></div>
          </form>
        </Disclosure>
        <Disclosure title="Ajouter un produit (prix direct en DA)" description={isLabo ? "Nom et prix suggéré (transmis au propriétaire)." : "2 champs essentiels : nom et prix de vente en DA (IFU 0 % par défaut)."} icon="plus">
        <form onSubmit={addArticle} className="grid gap-3 sm:grid-cols-2">
          <label className="pg-field">Nom de l’article<input name="nom" required maxLength={120} placeholder="Mille-feuille" className="pg-input"/></label>
          <label className="pg-field">{isLabo ? "Prix suggéré pour validation patron (DA, optionnel)" : "Prix de vente en DA"}<input name="prix" type="number" min="0" step="0.01" defaultValue="0" className="pg-input"/></label>
          <details className="sm:col-span-2 rounded-lg border p-3">
            <summary className="cursor-pointer text-xs font-semibold">Réglages avancés (code auto, type, unité, TVA 9 % / 19 %, seuil)</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="pg-field">Code article (auto si vide)<input name="code" maxLength={40} placeholder="Auto" className="pg-input"/></label>
              <label className="pg-field">Type<select name="niveau" defaultValue="produit" className="pg-input"><option value="produit">Produit fini</option><option value="matiere">Ingrédient</option></select></label>
              <label className="pg-field">Unité<input name="unite" defaultValue="pcs" required maxLength={20} className="pg-input"/></label>
              <label className="pg-field">Seuil d’alerte<input name="seuil" type="number" min="0" step="any" defaultValue="0" className="pg-input"/></label>
              {isOwner && (
                <label className="pg-field">Régime TVA (Algérie · LF 2026)
                  <select name="tva" defaultValue="0" className="pg-input">
                    <option value="0">0 % — Exonéré / IFU (par défaut)</option>
                    <option value="9">9 % — Taux réduit (farine, pain, lait)</option>
                    <option value="19">19 % — Taux normal (pâtisserie, cake)</option>
                  </select>
                </label>
              )}
            </div>
          </details>
          <div className="sm:col-span-2"><button className="pg-button">Ajouter le produit</button></div>
        </form>
      </Disclosure>
      <Disclosure title="Photos des produits (Caisse tactile)" description="Prenez ou choisissez une photo réelle pour chaque gâteau en boutique." icon="cake">
        <ProductPhotoPicker
          mode="demo"
          scopeKey="demo"
          products={db.articles.filter((a) => a.niveau === "produit").map((a) => ({ id: a.id, nom: a.nom }))}
        />
      </Disclosure>
      </div>}
    </>}
    {module==='achats' && <><PurchaseOperations data={db} canEdit={canEdit} canReadCosts={isOwner} save={save} notify={setMessage}/><section className={box}><h2 className="mb-3 font-bold">Fournisseurs de démonstration</h2><div className="grid gap-2 sm:grid-cols-3">{db.suppliers.map(s=><div key={s} className="rounded-lg bg-slate-50 p-3 text-sm">🏭 {s}</div>)}</div></section>{canEdit && <section className={box}><h2 className="mb-3 font-bold">Réceptionner un lot</h2><form onSubmit={addLot} className="grid gap-3 sm:grid-cols-3"><select name="article" aria-label="Article" className={field}>{db.articles.map(a=><option value={a.id} key={a.id}>{a.nom}</option>)}</select><input name="numero" placeholder="Numéro de lot" required className={field}/><select name="site" aria-label="Site" className={field}><option>Labo</option><option>Boutique</option></select><input name="qte" type="number" min="0.0001" step="any" placeholder="Quantité" required className={field}/>{isOwner && <input name="pu" type="number" min="0" step="any" placeholder="Prix unitaire (DA)" required className={field}/>}<label className="text-xs text-slate-500">DLC (facultative)<input name="dlc" type="date" className={field}/></label><button className={btn}>Réceptionner</button></form></section>}</>}
    {module==='production' && (
      <div className="pg-stack">
        <KitchenLabScreen
          mode="demo"
          scopeKey="demo"
          today={today}
          auteurNom={role === 'labo' ? 'Labo' : 'Équipe'}
          auteurRole={role}
          orders={demoOrders(db)}
          cakes={db.cakes.map((c) => ({
            id: c.id,
            numero: c.numero,
            client: c.client,
            eventDate: c.eventDate,
            portions: c.portions,
            statut: c.status,
            notes: c.notes,
          }))}
        />
        <ProductionOperations data={db} canEdit={canEdit} canReadCosts={isOwner} save={save} notify={setMessage}/>
      </div>
    )}
    {module==='transferts' && <TransferOperations data={db} canEdit={canEdit} save={save} notify={setMessage}/>}
    {module==='simulation' && <SimulationOperations data={db}/>}
    {module==='planning' && <PlanningOperations data={db} canEdit={canEdit} save={save} notify={setMessage}/>}
    {module==='tracabilite' && <TraceOperations data={db} canEdit={canEdit} save={save} notify={setMessage}/>}
    {module==='cake-design' && <CakeOperations data={db} save={save} notify={setMessage} canCreateOrEditQuotes={isOwner} role={role}/>}
    {module==='qualite' && <QualityOperations data={db} canEdit={canEdit} save={save} notify={setMessage}/>}
    {module==='cloture' && (
      isSeller
        ? <SellerBlindClosing sites={DEMO_SITES.filter((s) => s.type === 'boutique').map((s) => ({ id: s.id, label: s.label }))} mode="demo" today={today} />
        : <ClosingOperations data={db} save={save} notify={setMessage}/>
    )}
    {module==='recettes' && (
      <FreeRecipesWorkspace
        scopeKey="demo"
        stockSuggestions={stockSuggestions}
        canEdit={canEdit}
        sessionMode="demo"
        canReadCosts={isOwner}
        userRole={role}
        userName={role === 'labo' ? 'Labo' : 'Équipe'}
        stockLinkedNode={<RecipeOperations data={db} canEdit={canEdit} canReadCosts={isOwner} save={save} notify={setMessage}/>}
      />
    )}
    {module === 'caisse' && <DemoCaisse canEdit={isOwner} canManageCreditsAdmin={isOwner} shop={shop}/>}
  </div>;
}
