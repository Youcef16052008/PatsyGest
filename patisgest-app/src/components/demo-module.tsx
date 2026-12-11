"use client";
import { logIgnoredError } from "../lib/safe-error.ts";
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { recipeCost, deleteExpenseBill, addExpenseBill, deleteArticle, deleteLot, discardBoutiqueStock, receive, recordDailyProduction, todayLocal, updateArticle, updateArticleAlert, updateLot, addSupplier, updateSupplier, deleteSupplier, type State, type Article } from '@/lib/patisgest-store';
import { EditPanel } from './demo-crud';
import { canAccessModule, type Role } from '@/lib/permissions';
import { useDemoWorkspace } from './demo-workspace';
import { useTranslator } from './locale-provider';
import StockList from './stock-list';
import { convertStockUnitQuantityAndPrice } from '@/lib/document-photo-normalizer';
import {
  DEMO_OWNER_ALERTS_KEY_PREFIX,
  evaluateEmployeePriceSubmission,
  type OwnerPriceAlert,
} from '@/lib/owner-price-guard';
import { DEMO_SITES, demoLots, demoOrders } from '@/lib/demo-workspace';
import { isProducibleInLab } from '@/lib/recipe-linkage';
import type { CleOnboarding } from '@/lib/onboarding';
import { jourLocal, plusJours } from '@/lib/workspace-data';
import { Disclosure, Notice, PageIntro } from './workspace-ui';
import { Icon } from './workspace-icons';

// Performance : les ateliers pèsant plusieurs dizaines de Ko sont chargés à la demande
// (Next.js Client-side Code Splitting — réduction de 30 à 50 % du JS de démonstration).
const ModuleLoadingFallback = () => <p role="status" className="p-4 text-sm">Chargement du module…</p>;

const PurchaseOperations = dynamic(() => import('./sprint2-operations').then((m) => m.PurchaseOperations), { ssr: false, loading: ModuleLoadingFallback });
const ProductionOperations = dynamic(() => import('./sprint2-operations').then((m) => m.ProductionOperations), { ssr: false, loading: ModuleLoadingFallback });
const TransferOperations = dynamic(() => import('./sprint2-operations').then((m) => m.TransferOperations), { ssr: false, loading: ModuleLoadingFallback });
const ClosingOperations = dynamic(() => import('./closing-operations').then((m) => m.ClosingOperations), { ssr: false, loading: ModuleLoadingFallback });
const QualityOperations = dynamic(() => import('./quality-operations').then((m) => m.QualityOperations), { ssr: false, loading: ModuleLoadingFallback });
const CakeOperations = dynamic(() => import('./cake-operations').then((m) => m.CakeOperations), { ssr: false, loading: ModuleLoadingFallback });
const TraceOperations = dynamic(() => import('./trace-operations').then((m) => m.TraceOperations), { ssr: false, loading: ModuleLoadingFallback });
const PlanningOperations = dynamic(() => import('./planning-operations').then((m) => m.PlanningOperations), { ssr: false, loading: ModuleLoadingFallback });
const SimulationOperations = dynamic(() => import('./simulation-operations').then((m) => m.SimulationOperations), { ssr: false, loading: ModuleLoadingFallback });
const PricingHubWorkspace = dynamic(() => import('./pricing-hub-workspace').then((m) => m.PricingHubWorkspace), { ssr: false, loading: ModuleLoadingFallback });
const DemoCaisse = dynamic(() => import('./demo-caisse'), { ssr: false, loading: ModuleLoadingFallback });
const SignedTransferSlipsPanel = dynamic(() => import('./signed-transfer-slips-panel'), { ssr: false, loading: ModuleLoadingFallback });
const StockAlertManager = dynamic(() => import('./stock-alert-manager'), { ssr: false, loading: ModuleLoadingFallback });
const DailyProductionPanel = dynamic(() => import('./daily-production-panel'), { ssr: false, loading: ModuleLoadingFallback });
const BakeryViennoiserieHub = dynamic(() => import('./bakery-viennoiserie-hub'), { ssr: false, loading: ModuleLoadingFallback });
const FreeRecipesWorkspace = dynamic(() => import('./free-recipes-workspace'), { ssr: false, loading: ModuleLoadingFallback });
const KitchenLabScreen = dynamic(() => import('./kitchen-lab-screen'), { ssr: false, loading: ModuleLoadingFallback });
const ProductPhotoPicker = dynamic(() => import('./product-photo-picker'), { ssr: false, loading: ModuleLoadingFallback });
const InvoicePhotoIntake = dynamic(() => import('./invoice-photo-intake'), { ssr: false, loading: ModuleLoadingFallback });
const SellerBlindClosing = dynamic(() => import('./seller-blind-closing'), { ssr: false, loading: ModuleLoadingFallback });
const RestockRequestQuickForm = dynamic(() => import('./restock-request-quick-form'), { ssr: false, loading: ModuleLoadingFallback });
const StockColisageInventoryPanel = dynamic(() => import('./stock-colisage-inventory-panel'), { ssr: false, loading: ModuleLoadingFallback });
const OvenTimerPanel = dynamic(() => import('./recipe-weighing-modal').then((m) => m.OvenTimerPanel), { ssr: false, loading: ModuleLoadingFallback });
const DemoModuleGuide = dynamic(() => import('./demo-module-guide'), { ssr: false, loading: ModuleLoadingFallback });
const HaccpOneTapPanel = dynamic(() => import('./haccp-one-tap-panel'), { ssr: false, loading: ModuleLoadingFallback });
const CakeZeroPaperTools = dynamic(() => import('./cake-zero-paper-tools'), { ssr: false, loading: ModuleLoadingFallback });

type Module = 'stocks'|'achats'|'recettes'|'caisse'|'production'|'transferts'|'cloture'|'qualite'|'cake-design'|'tracabilite'|'planning'|'simulation';
const field='pg-input';
const btn='pg-button';
const box='pg-card pg-card-pad';
export default function DemoModule({ module, role, filtre, shop, guideStep }: { module: Module; role: Role; filtre?: string; shop?: string; guideStep?: CleOnboarding }) {
  const { data, save: persist } = useDemoWorkspace();
  const tx = useTranslator();
  const [message, setMessage] = useState('');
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
  if (guideStep && role === 'proprietaire') {
    return <DemoModuleGuide cle={guideStep} modulePath={module} />;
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
    const code=rawCode || `ART-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    if (!nom||db.articles.some(a=>a.code.toLowerCase()===code.toLowerCase())) {setMessage('Nom requis ; le code doit être unique.'); return;}
    const prixTtc=Number(f.get('prix') ?? 0);
    const tva=isOwner ? Number(f.get('tva')??0) : 0;
    if (!Number.isFinite(prixTtc)||prixTtc<0||!Number.isFinite(tva)||tva<0||tva>100) {setMessage('Valeurs invalides.');return;}
    const prixHt = isOwner ? (tva>0?Math.round((prixTtc/(1+tva/100))*100)/100:prixTtc) : 0;
    const a:Article={id:crypto.randomUUID(),code,nom,niveau:String(f.get('niveau'))==='produit'?'produit':'matiere',unite:String(f.get('unite')).trim()||'pcs',seuil:Number(f.get('seuil') ?? 0),alerteJours:7,prix:prixHt,tva,...(String(f.get('niveau'))==='produit'?{origine:'revente' as const}:{})};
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
          } catch (ignoredErr) {
            /* ignore */
            logIgnoredError("demo-module", ignoredErr);
          }
        }
        setMessage(`Article « ${a.nom} » créé (prix suggéré ${Math.round(prixTtc)} DA transmis au propriétaire pour validation).`);
      } else {
        setMessage(isLabo ? 'Article créé (en attente de prix par le propriétaire pour la caisse).' : 'Article ajouté localement.');
      }
      e.currentTarget.reset();
    }
  }
  function handleUpdateAlert(articleId: string, seuil: number, alerteJours: number) {
    try {
      const next = updateArticleAlert(db, articleId, seuil, alerteJours);
      save(next);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erreur de mise à jour du seuil.');
    }
  }
  function handleDailyProduction(input: { articleId: string; qty: number; date: string; dlcDays?: number; wave?: string; deductRawMaterials?: boolean }) {
    try {
      const next = recordDailyProduction(db, {
        articleId: input.articleId,
        qty: input.qty,
        date: input.date,
        recordedBy: isOwner ? 'Propriétaire' : 'Laboratoire',
        dlcDays: input.dlcDays,
        wave: input.wave,
        deductRawMaterials: input.deductRawMaterials,
      });
      save(next);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Production non enregistrée.');
    }
  }
  function addLot(e:FormEvent<HTMLFormElement>) {e.preventDefault(); const f=new FormData(e.currentTarget); try {const next=receive(db,{articleId:String(f.get('article')),numero:String(f.get('numero')).trim(),site:String(f.get('site')),qte:Number(f.get('qte')),pu:isOwner?Number(f.get('pu')):0,dlc:String(f.get('dlc'))});if (save(next)) {e.currentTarget.reset();setMessage('Lot réceptionné localement.');}} catch(err){setMessage(err instanceof Error?err.message:'Erreur');}}
  const title={stocks:isSeller?'Stock produits boutique':'Mes stocks',achats:'Achats & fournisseurs',recettes:'Mes recettes',caisse:'Caisse rapide',production:'Production du jour',transferts:'Transferts',cloture:isSeller?'Comptage de caisse':'Clôture & pertes',qualite:'HACCP & qualité','cake-design':'Commandes & Gâteaux',tracabilite:'Traçabilité des lots',planning:'Planning de production',simulation:'Calcul & Prix'}[module];
  const descriptions: Partial<Record<Module, string>> = {
    stocks: isSeller
      ? "Produits finis disponibles en boutique pour la caisse (lecture seule)."
      : "Ce qui reste, vos seuils d’alerte minimums, et ce qui vient d’arriver.",
    caisse: "Grosses tuiles visuelles avec quantité en stock en direct pour encaisser vite au comptoir.",
    production: "Gâteaux, tartes et viennoiseries du jour — renouvelé chaque matin et envoyé aussitôt en caisse.",
    recettes: isOwner
      ? "Écrivez vos recettes, grammages et étapes de préparation. Les prix se fixent dans Calcul & Prix."
      : "Notez vos recettes et leurs quantités (sans les coûts).",
    "cake-design": "Mariages, anniversaires, acomptes payés, reste à encaisser et WhatsApp client.",
    cloture: isSeller ? "Comptez les espèces de votre tiroir en fin de journée." : undefined,
  };
  const today = jourLocal();
  const lots = demoLots(db);
  const stockSuggestions = (module === 'recettes' || module === 'simulation')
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
        <section className="pg-card pg-card-pad pg-stock-actions" aria-label="Entrée de stock" data-tour="stock-actions">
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
                  <input type="hidden" name="pu" value="0" />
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
                  <label className="pg-field">C’est…<select name="niveau" className="pg-input"><option value="produit">Achat-revente (produit reçu prêt à vendre)</option><option value="matiere">Un ingrédient</option></select></label>
                  <label className="pg-field">Unité<select name="unite" defaultValue="pcs" className="pg-input"><option value="pcs">pièces</option><option value="kg">kg</option><option value="g">g</option><option value="L">litres</option><option value="ml">ml</option></select></label>
                  <input type="hidden" name="prix" value="0" /><input type="hidden" name="tva" value="0" />
                  <label className="pg-field">Seuil d’alerte min.<input name="seuil" type="number" min="0" step="any" defaultValue={0} className="pg-input" /></label>
                </div>
                <details className="pg-recipe-more">
                  <summary className="pg-stock-plus"><Icon name="plus" size={14}/> Plus d’options (code)</summary>
                  <div className="pg-stock-form-row">
                    <label className="pg-field">Code article <span className="pg-hint">auto si vide</span><input name="code" maxLength={40} placeholder="PF-005" className="pg-input" /></label>

                  </div>
                </details>
                <div className="pg-stock-form-actions"><button className="pg-button">Ajouter l’article</button></div>
              </form>
            </details>
          </div>
        </section>
        <Disclosure
          title="Scanner OCR local : bons fournisseurs, contrats & factures"
          description="100 % local (téléphone & PC, sans IA) : lit le texte exact de vos bons ou contrats même abîmés et ajoute automatiquement vos produits au stock."
          icon="store"
          open
        >
          <InvoicePhotoIntake
            mode="demo"
            hidePricingAndBills
            catalog={db.articles.map((a) => ({ id: a.id, nom: a.nom, unite: a.unite }))}
            sites={DEMO_SITES.map((s) => ({ id: s.id, label: s.label }))}
            onDemoAutoStock={(items) => {
              let next = db;
              let createdCount = 0;
              for (const item of items) {
                let targetId = item.matchedArticleId;
                if (!targetId || item.shouldCreateArticle) {
                  const existing = next.articles.find(
                    (a) => a.nom.toLocaleLowerCase('fr') === item.designation.toLocaleLowerCase('fr'),
                  );
                  if (existing) {
                    targetId = existing.id;
                  } else {
                    const newArtId = crypto.randomUUID();
                    const code = `MAT-${String(next.articles.length + 1).padStart(3, '0')}`;
                    next = {
                      ...next,
                      articles: [
                        ...next.articles,
                        {
                          id: newArtId,
                          code,
                          nom: item.designation,
                          niveau: 'matiere',
                          unite: item.unit === 'g' ? 'kg' : item.unit === 'ml' ? 'L' : item.unit,
                          seuil: item.unit === 'kg' || item.unit === 'L' ? 5 : 10,
                          alerteJours: 7,
                          prix: 0,
                          tva: 19,
                        },
                      ],
                    };
                    targetId = newArtId;
                    createdCount++;
                  }
                }
                const targetArticle = next.articles.find((a) => a.id === targetId);
                const converted = convertStockUnitQuantityAndPrice(
                  item.quantity,
                  item.unit,
                  targetArticle?.unite,
                  isOwner ? item.unitPriceDa : 0,
                );
                next = receive(next, {
                  articleId: targetId,
                  numero: item.numero,
                  site: item.siteId,
                  qte: converted.quantity,
                  pu: converted.unitPriceDa,
                  dlc: item.dlc,
                });
                if (item.supplierName && !next.suppliers.includes(item.supplierName)) {
                  next = { ...next, suppliers: [...next.suppliers, item.supplierName] };
                }
              }
              if (save(next)) {
                setMessage(
                  `${items.length} produit(s) ajouté(s) automatiquement au stock${createdCount > 0 ? ` (dont ${createdCount} nouvel article créé)` : ''} ✓`,
                );
              }
            }}
            onDemoRecordExpense={(bill) => {
              try {
                const label =
                  bill.note ||
                  [bill.provider, bill.reference, bill.period].filter(Boolean).join(' · ') ||
                  `Facture ${bill.category}`;
                const next = addExpenseBill(db, {
                  category: bill.category,
                  provider: bill.provider,
                  label,
                  amountDa: bill.amountDa,
                  date: bill.date,
                  period: /^\d{4}-\d{2}-\d{2}$/.test(bill.period) ? bill.period : undefined,
                  recordedBy: isOwner ? 'Propriétaire' : 'Laboratoire',
                  source: bill.source === 'photo_ia' ? 'photo' : 'saisie',
                });
                if (save(next)) {
                  setMessage(`Facture ${bill.provider} (${bill.amountDa.toLocaleString('fr-DZ')} DA) ajoutée automatiquement aux charges ✓`);
                }
              } catch (err) {
                setMessage(err instanceof Error ? err.message : 'Charge non enregistrée.');
              }
            }}
          />
        </Disclosure>
        <StockColisageInventoryPanel
          articles={db.articles.map((a) => ({ id: a.id, nom: a.nom, unite: a.unite }))}
          canViewMoney={isOwner}
          today={today}
          onReceive={(input) => {
            try {
              const next = receive(db, {
                articleId: input.articleId,
                numero: input.numero,
                site: input.site,
                qte: input.qte,
                pu: isOwner ? input.pu : 0,
                dlc: input.dlc ?? "",
              });
              if (save(next)) {
                setMessage(`Lot ${input.numero} réceptionné en vrac ✓`);
                return { ok: true, message: "Lot réceptionné." };
              }
              return { ok: false, message: "Stockage local indisponible : lot non enregistré." };
            } catch (err) {
              return { ok: false, message: err instanceof Error ? err.message : "Réception impossible." };
            }
          }}
        />
      </div>}
      <StockList
        key={filtre ?? "tous"}
        articles={(isOwner ? db.articles : db.articles.map((a) => ({ ...a, prix: 0, tva: 0 }))).slice().sort((a,b) => a.nom.localeCompare(b.nom,"fr"))}
        lots={lots}
        sites={DEMO_SITES}
        today={today}
        filtre={filtre}
        canEditAlerts={canEdit}
        sellerMode={isSeller}
        mode="demo"
        scopeKey="demo"
        onDemoUpdateAlert={handleUpdateAlert}
      />
      {canEdit && !isSeller && (
        <Disclosure title="Modifier ou supprimer un article / un lot" description="CRUD universel : renommer, recoder, ajuster un lot, supprimer un article ou un lot." icon="settings">
          <div className="pg-stack">
            <section className={box}>
              <h2 className="mb-2 font-bold">Articles</h2>
              <div className="space-y-2">
                {db.articles.slice().sort((a,b)=>a.nom.localeCompare(b.nom,"fr")).map((a)=>(
                  <div key={a.id} className="rounded-lg border p-2 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span><b>{a.nom}</b> · {a.code} · {a.unite} · seuil {a.seuil}</span>
                      <EditPanel title="Modifier" onDelete={() => { try { save(deleteArticle(db, a.id)); setMessage(`Article « ${a.nom} » supprimé.`); } catch (err) { setMessage(err instanceof Error ? err.message : 'Suppression impossible.'); } }}>
                        {(close) => (
                          <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); try { const next = updateArticle(db, a.id, { nom: String(f.get('nom')), code: String(f.get('code')), unite: String(f.get('unite')), seuil: Number(f.get('seuil')) }); if (save(next)) { close(); setMessage('Article mis à jour.'); } } catch (err) { setMessage(err instanceof Error ? err.message : 'Mise à jour impossible.'); } }}>
                            <label className="pg-field pg-edit-wide">Nom<input name="nom" defaultValue={a.nom} maxLength={120} required className="pg-input"/></label>
                            <label className="pg-field">Code<input name="code" defaultValue={a.code} maxLength={40} required className="pg-input"/></label>
                            <label className="pg-field">Unité<input name="unite" defaultValue={a.unite} maxLength={12} required className="pg-input"/></label>
                            <label className="pg-field">Seuil d’alerte<input name="seuil" type="number" min="0" step="any" defaultValue={a.seuil} required className="pg-input"/></label>


                            <button className="pg-button">Enregistrer</button>
                          </form>
                        )}
                      </EditPanel>
                    </div>
                    {db.lots.filter((l) => l.articleId === a.id).length > 0 && (
                      <details className="pg-order-details">
                        <summary>{db.lots.filter((l) => l.articleId === a.id).length} lot(s)</summary>
                        <div className="space-y-2">
                          {db.lots.filter((l) => l.articleId === a.id).map((l)=>(
                            <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
                              <span>{l.numero} · {l.site} · {l.qte} {a.unite} · DLC {l.dlc || "—"}{l.bloque ? " · bloqué" : ""}</span>
                              <div className="flex flex-wrap items-center gap-2">
                                <EditPanel title="Lot" onDelete={() => { try { save(deleteLot(db, l.id)); setMessage(`Lot ${l.numero} supprimé.`); } catch (err) { setMessage(err instanceof Error ? err.message : 'Suppression impossible.'); } }}>
                                  {(close) => (
                                    <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); try { const next = updateLot(db, l.id, { qte: Number(f.get('qte')), dlc: String(f.get('dlc')), numero: String(f.get('numero')), site: String(f.get('site')), bloque: f.get('bloque') === 'oui' }); if (save(next)) { close(); setMessage('Lot mis à jour.'); } } catch (err) { setMessage(err instanceof Error ? err.message : 'Mise à jour impossible.'); } }}>
                                      <label className="pg-field">N° lot<input name="numero" defaultValue={l.numero} maxLength={40} required className="pg-input"/></label>
                                      <label className="pg-field">Quantité<input name="qte" type="number" min="0" step="any" defaultValue={l.qte} required className="pg-input"/></label>

                                      <label className="pg-field">DLC<input name="dlc" type="date" defaultValue={l.dlc} className="pg-input"/></label>
                                      <label className="pg-field">Site<select name="site" defaultValue={l.site} className="pg-input">{(db.sites ?? []).map((s)=><option key={s.id} value={s.id}>{s.nom}</option>)}</select></label>
                                      <label className="pg-field">Bloqué<select name="bloque" defaultValue={l.bloque ? "oui" : "non"} className="pg-input"><option value="non">Non</option><option value="oui">Oui</option></select></label>
                                      <button className="pg-button">Enregistrer</button>
                                    </form>
                                  )}
                                </EditPanel>
                              </div>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        </Disclosure>
      )}
      {isSeller && (
        <RestockRequestQuickForm
          mode="demo"
          articles={db.articles.filter((a) => a.niveau === "produit").map((p) => ({ id: p.id, label: `${p.nom} · ${p.code}` }))}
          sites={DEMO_SITES.filter((s) => s.type === "boutique").map((s) => ({ id: s.id, label: s.label }))}
        />
      )}
      {canEdit && (
        <Disclosure title="Photos des gâteaux" description="Une photo par gâteau : elle s’affiche sur la caisse tactile." icon="cake">
          <ProductPhotoPicker
            mode="demo"
            scopeKey="demo"
            products={db.articles.filter((a) => a.niveau === "produit").map((a) => ({ id: a.id, nom: a.nom }))}
          />
        </Disclosure>
      )}
    </>}
    {module==='achats' && <>
      {canEdit && (
        <StockAlertManager
          articles={(isOwner ? db.articles : db.articles.map((a) => ({ ...a, prix: 0, tva: 0 })))}
          lots={lots}
          today={today}
          mode="demo"
          scopeKey="demo"
          onDemoUpdateAlert={handleUpdateAlert}
        />
      )}
      <PurchaseOperations data={db} canEdit={canEdit} canReadCosts={false} save={save} notify={setMessage}/>
      <section className={box}>
        <h2 className="mb-3 font-bold">Fournisseurs</h2>
        {canEdit && (
          <form onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); try { const next = addSupplier(db, String(f.get('name'))); if (save(next)) { form.reset(); setMessage('Fournisseur ajouté.'); } } catch (err) { setMessage(err instanceof Error ? err.message : 'Ajout impossible.'); } }} className="mb-3 flex flex-wrap items-end gap-2">
            <label className="pg-field flex-1">Nouveau fournisseur<input name="name" maxLength={120} required placeholder="Ex. : Sonelgaz, boulangerie…" className={field}/></label>
            <button className={btn}>Ajouter</button>
          </form>
        )}
        <div className="grid gap-2 sm:grid-cols-3">
          {db.suppliers.map((supplier)=><div key={supplier} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm">
            <span>🏭 {supplier}</span>
            {canEdit && (
              <EditPanel title="Gérer" onDelete={()=>{ try { const next = deleteSupplier(db, supplier); if (save(next)) setMessage(`Fournisseur « ${supplier} » supprimé.`); } catch (err) { setMessage(err instanceof Error ? err.message : 'Suppression impossible.'); } }}>
                {(close)=><form onSubmit={(e)=>{e.preventDefault();const f=new FormData(e.currentTarget);try{const next=updateSupplier(db,supplier,String(f.get('name')));if(save(next)){close();setMessage('Fournisseur renommé.');}}catch(err){setMessage(err instanceof Error?err.message:'Renommage impossible.');}}}>
                  <label className="pg-field pg-edit-wide">Nouveau nom<input name="name" defaultValue={supplier} maxLength={120} required className={field}/></label>
                  <button className={btn}>Renommer</button>
                </form>}
              </EditPanel>
            )}
          </div>)}
        </div>
      </section>
      {canEdit && <section className={box}><h2 className="mb-3 font-bold">Réceptionner un lot</h2><form onSubmit={addLot} className="grid gap-3 sm:grid-cols-3"><select name="article" aria-label="Article" className={field}>{db.articles.map(a=><option value={a.id} key={a.id}>{a.nom}</option>)}</select><input name="numero" placeholder="Numéro de lot" required className={field}/><select name="site" aria-label="Site" className={field}><option>Labo</option><option>Boutique</option></select><input name="qte" type="number" min="0.0001" step="any" placeholder="Quantité" required className={field}/><input type="hidden" name="pu" value="0" /><label className="text-xs text-slate-500">DLC (facultative)<input name="dlc" type="date" className={field}/></label><button className={btn}>Réceptionner</button></form></section>}
    </>}
    {module==='production' && (
      <div className="pg-stack">
        <OvenTimerPanel scopeKey="demo" title="Minuteries de four (Production du jour)"/>
        <DailyProductionPanel
          mode="demo"
          scopeKey="demo"
          today={today}
          canViewMoney={isOwner}
          authorName={isOwner ? "Propriétaire" : "Laboratoire"}
          products={(() => {
            const recipeProductIds = new Set(db.recipes.map((r) => r.productId));
            return db.articles
              .filter((a) => isProducibleInLab(a, recipeProductIds))
              .map((a) => ({
                id: a.id,
                nom: a.nom,
                code: a.code,
                unite: a.unite,
                seuil: a.seuil,
                prixTTC: isOwner ? Math.round(a.prix * (1 + a.tva / 100) * 100) / 100 : 0,
              }));
          })()}
          lots={lots}
          boutiqueSites={DEMO_SITES.filter((s) => s.type === "boutique").map((s) => ({ id: s.id, label: s.label }))}
          sales={db.sales.map((s) => ({
            date: s.date,
            totalTTC: isOwner ? s.totalTTC : 0,
            lignes:
              s.lines?.map((l) => ({
                articleId: l.articleId,
                qty: l.qty,
                totalTTC: isOwner ? l.totalTTC : 0,
              })) ?? [{ articleId: s.articleId, qty: s.qty, totalTTC: isOwner ? s.totalTTC : 0 }],
          }))}
          entries={db.dailyProductions ?? []}
          onDemoRecord={handleDailyProduction}
          onDemoDiscard={(articleId) => {
            save(discardBoutiqueStock(db, articleId));
          }}
          bakeryContent={
            <BakeryViennoiserieHub
              scopeKey="demo"
              canViewMoney={isOwner}
              today={todayLocal()}
              products={db.articles
                .filter((a) => isProducibleInLab(a, new Set(db.recipes.map((r) => r.productId))))
                .map((a) => ({
                  id: a.id,
                  nom: a.nom,
                  unite: a.unite,
                  prixTTC: isOwner ? Math.round(a.prix * (1 + a.tva / 100) * 100) / 100 : 0,
                }))}
            />
          }
        />
        <Disclosure title="Écran labo & commandes spéciales" description="Fournées en cours et gâteaux sur commande à préparer." icon="layers">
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
        </Disclosure>
        <Disclosure title="Ordres de fabrication détaillés (avancé)" description="Création d’OF avec déduction de matières premières." icon="list">
          <ProductionOperations data={db} canEdit={canEdit} canReadCosts={isOwner} save={save} notify={setMessage}/>
        </Disclosure>
      </div>
    )}
    {module==='transferts' && <>
      <SignedTransferSlipsPanel
        articles={db.articles.map(a => ({id:a.id,label:a.nom,unite:a.unite}))}
        sites={(db.sites ?? []).map(s => ({id:s.id,label:s.nom}))}
      />
      <Disclosure title="Journal historique des transferts" description="Lots déplacés et provenance FEFO, sans seconde saisie." icon="list">
        <TransferOperations data={db} canEdit={false} save={save} notify={setMessage}/>
      </Disclosure>
    </>}
    {module==='simulation' && <PricingHubWorkspace mode="demo" scopeKey="demo" sites={DEMO_SITES}
 products={db.articles.filter(a=>a.niveau==='produit').map(a=>{const r=db.recipes.find(r=>r.productId===a.id);let cost=0;try{cost=r?recipeCost(db,r.id).perUnit:db.lots.filter(l=>l.articleId===a.id&&l.qte>0&&!l.bloque).at(-1)?.pu??0;}catch (ignoredErr) { logIgnoredError("demo-module", ignoredErr); }return {id:a.id,code:a.code,nom:a.nom,unite:a.unite,pvHt:a.prix,tva:a.tva,directCostDa:cost,costSource:r?'Recette FEFO':'Lot actif'};})}
 materials={db.articles.filter(a=>a.niveau!=='produit').map(a=>{const ls=db.lots.filter(l=>l.articleId===a.id);return {id:a.id,code:a.code,nom:a.nom,unite:a.unite,niveau:a.niveau==='sous_recette'?'sous_recette':'matiere',unitCostDa:ls.filter(l=>l.qte>0).at(-1)?.pu??0,stockQty:ls.filter(l=>!l.bloque).reduce((n,l)=>n+l.qte,0),previousCostDa:ls.at(-2)?.pu};})}
 liveMonthlyRevenueDa={db.sales.filter(v=>v.date>=plusJours(today,-29)&&v.date<=today).reduce((n,v)=>n+v.totalTTC,0)}
 stockSuggestions={stockSuggestions} demoExpenses={db.expenses??[]}
 onDemoUpdateSellingPrice={(id,ttc,tva)=>save({...db,articles:db.articles.map(a=>a.id===id?{...a,prix:Math.round(ttc/(1+tva/100)*100)/100,tva}:a)})}
 onDemoUpdateMaterialPrice={(id,pu)=>{if(!db.lots.some(l=>l.articleId===id&&l.qte>0))return false;return save({...db,lots:db.lots.map(l=>l.articleId===id&&l.qte>0?{...l,pu}:l)});}}
 onDemoAddExpense={entry=>save(addExpenseBill(db,entry))} onDemoDeleteExpense={id=>{save(deleteExpenseBill(db,id));}}
 fefoCostSheetSlot={<SimulationOperations data={db}/>}/> }
    {module==='planning' && <PlanningOperations data={db} canEdit={canEdit} canViewMoney={isOwner} save={save} notify={setMessage}/>}
    {module==='tracabilite' && <TraceOperations data={db} canEdit={canEdit} save={save} notify={setMessage}/>}
    {module==='cake-design' && <><CakeOperations data={db} save={save} notify={setMessage} canCreateOrEditQuotes={isOwner} role={role}/><CakeZeroPaperTools data={db} save={save} notify={setMessage} canViewMoney={!isLabo} scopeKey="demo" today={today}/></>}
    {module==='qualite' && <><QualityOperations data={db} canEdit={canEdit} save={save} notify={setMessage}/><HaccpOneTapPanel scopeKey="demo" demoState={db} onDemoSave={save} canEdit={canEdit} today={today}/></>}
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
        canReadCosts={false}
        hidePricingUi
        userRole={role}
        userName={role === 'labo' ? 'Labo' : 'Équipe'}

        demoState={db}
        onDemoStateChange={save}
      />
    )}
    {module === 'caisse' && <DemoCaisse canEdit={isOwner} canManageCreditsAdmin={isOwner} shop={shop}/>}
  </div>;
}
