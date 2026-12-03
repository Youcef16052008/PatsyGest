"use client";
import {
  useActionState,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {useSuiteLocal,writeSuiteLocal} from "./suite-pro-provider";
import {useDrawerCashOuts} from "./drawer-cashouts-bar";
import {computeWorkerAdvancesForMonth,DZ_PACKAGING_PRESETS} from "@/lib/dz-terrain-engine";
import * as E from "@/lib/pricing-hub-engine";
import {
  MONTHLY_FINANCE_STORAGE_PREFIX,
  MONTHLY_FINANCE_EVENT,
  MONTHLY_FINANCE_BRIDGE_PREFIX,
  LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_BRIDGE_EVENT,
  parseMonthlyFinanceConfig,
} from "@/lib/monthly-finance";
import {
  updateArticleSellingPriceAction,
  updateRawMaterialPurchasePriceAction,
} from "@/lib/actions-couts";
import { dinars, jourLocal, type WorkspaceSite } from "@/lib/workspace-data";
import type { StockSuggestion } from "@/lib/free-recipes";
import type { ExpenseBillEntry } from "@/lib/patisgest-store";
import DzClassics from "./dz-classics";
import PortionEstimator from "./portion-estimator";
import InvoicePhotoIntake from "./invoice-photo-intake";
export type PricingProductItem = {
  id: string;
  code: string;
  nom: string;
  unite: string;
  pvHt: number;
  tva: number;
  directCostDa: number;
  costSource?: string;
};
export type PricingMaterialItem = {
  id: string;
  code: string;
  nom: string;
  niveau: "matiere" | "sous_recette";
  unite: string;
  unitCostDa: number;
  stockQty: number;
  previousCostDa?: number | null;
  lastDate?: string;
};
export type PriceHikeItem = {
  articleId: string;
  articleNom: string;
  unite: string;
  oldPu: number;
  newPu: number;
  pct: number;
};
type Props = {
  mode: "supabase" | "demo";
  scopeKey: string;
  sites: WorkspaceSite[];
  products: PricingProductItem[];
  materials: PricingMaterialItem[];
  priceHikes?: PriceHikeItem[];
  liveMonthlyRevenueDa?: number;
  stockSuggestions?: StockSuggestion[];
  onDemoUpdateSellingPrice?: (
    id: string,
    ttc: number,
    tva: number,
  ) => boolean | void;
  onDemoUpdateMaterialPrice?: (id: string, pu: number) => boolean | void;
  demoExpenses?: ExpenseBillEntry[];
  onDemoAddExpense?: (
    entry: Parameters<typeof import("@/lib/patisgest-store").addExpenseBill>[1],
  ) => boolean | void;
  onDemoDeleteExpense?: (id: string) => void;
  chargesScannerSlot?: ReactNode;
  chargesHistorySlot?: ReactNode;
  fefoCostSheetSlot?: ReactNode;
  ingredientImpactSlot?: ReactNode;
};
const tabs = [
  "Tarifs & Calcul Prix",
  "Charges & Factures",
  "Équipe & Salaires",
  "Matières & Hausses",
];
function PriceRow({
  p,
  hub,
}: {
  p: PricingProductItem;
  hub: Props & { rate: number };
}) {
  const [ttc, setTtc] = useState(
      String(Math.round(p.pvHt * (1 + p.tva / 100))),
    ),
    [tva, setTva] = useState(p.tva),
    [note, setNote] = useState("");
  const [state, action, pending] = useActionState(
    updateArticleSellingPriceAction,
    {},
  );
  const packagingKey=`patisgest-product-packaging-v1-${hub.scopeKey}-${p.id}`;
  const storedPackaging=useSuiteLocal<number>(packagingKey,"patisgest-packaging-updated",0);
  const packagingDa=DZ_PACKAGING_PRESETS.some(p=>p.costDa===storedPackaging)?storedPackaging:0;
  const setPackagingDa=(n:number)=>{try{writeSuiteLocal(packagingKey,"patisgest-packaging-updated",n);}catch{setNote("Emballage non enregistré : stockage indisponible.");}};
  const calc = E.computeProductFullPricing({
    directCostDa: p.directCostDa+packagingDa,
    currentSellingPriceDa: Number(ttc) / (1 + tva / 100),
    overheadRatePct: hub.rate,
  });
  return (
    <form
      action={hub.mode === "supabase" ? action : undefined}
      onSubmit={
        hub.mode === "demo"
          ? (e) => {
              e.preventDefault();
              setNote(
                hub.onDemoUpdateSellingPrice?.(p.id, Number(ttc), tva) === false
                  ? "Échec de sauvegarde locale."
                  : "Prix appliqué en Caisse.",
              );
            }
          : undefined
      }
      className="pg-card pg-card-pad space-y-3"
    >
      <h4 className="font-bold">
        {p.nom}{" "}
        <small className="pg-muted">
          {p.code} · /{p.unite}
        </small>
      </h4>
      <p className="text-sm">
        Matières : {p.directCostDa > 0 ? dinars(p.directCostDa) : "À compléter"}{" "}
        · Emballage : {dinars(packagingDa)} · Charges ({hub.rate} %) : {dinars(calc.overheadShareDa)} · Coût complet
        HT :{" "}
        {p.directCostDa > 0 ? dinars(calc.fullCostPerPortionDa) : "Incomplet"}
      </p>
      <label>Emballage par {p.unite}<select className="pg-input" value={packagingDa} onChange={e=>setPackagingDa(Number(e.target.value))}>{DZ_PACKAGING_PRESETS.map(p=><option key={p.id} value={p.costDa}>{p.label} · {p.costDa} DA</option>)}</select></label>
      {p.directCostDa > 0 && (
        <>
          <p className="text-sm">
            Marge nette HT : {dinars(calc.netMarginDa)} (
            {calc.netMarginPct ?? "—"} %)
          </p>
          <div className="flex flex-wrap gap-2">
            {calc.tiers.map((t) => (
              <button
                type="button"
                key={t.id}
                className="pg-button pg-button-secondary text-xs"
                onClick={() =>
                  setTtc(String(Math.round(t.priceDa * (1 + tva / 100))))
                }
              >
                {t.label} · {dinars(t.priceDa * (1 + tva / 100))} TTC
              </button>
            ))}
          </div>
        </>
      )}
      <input type="hidden" name="articleId" value={p.id} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="pg-field">
          Prix Caisse (DA TTC)
          <input
            className="pg-input"
            name="prixTtc"
            type="number"
            required
            min="0"
            max="100000000"
            step="0.01"
            value={ttc}
            onChange={(e) => setTtc(e.target.value)}
          />
        </label>
        <label className="pg-field">
          TVA %
          <input
            className="pg-input"
            name="tva"
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={tva}
            onChange={(e) => setTva(Number(e.target.value))}
          />
        </label>
        <button disabled={pending} className="pg-button">
          {pending ? "Enregistrement…" : "Appliquer en Caisse"}
        </button>
      </div>
      <p role="status">{state.erreur || state.succes || note}</p>
    </form>
  );
}
function MaterialRow({ m, hub }: { m: PricingMaterialItem; hub: Props }) {
  const [pu, setPu] = useState(String(m.unitCostDa)),
    [note, setNote] = useState("");
  const [state, action, pending] = useActionState(
    updateRawMaterialPurchasePriceAction,
    {},
  );
  return (
    <form
      className="pg-card pg-card-pad flex flex-wrap items-end gap-3"
      action={hub.mode === "supabase" ? action : undefined}
      onSubmit={
        hub.mode === "demo"
          ? (e) => {
              e.preventDefault();
              setNote(
                hub.onDemoUpdateMaterialPrice?.(m.id, Number(pu)) === false
                  ? "Aucun lot actif ou sauvegarde impossible."
                  : "Coût matière mis à jour.",
              );
            }
          : undefined
      }
    >
      <div className="flex-1">
        <b>{m.nom}</b>
        <p className="text-xs pg-muted">
          {m.code} · Stock : {m.stockQty} {m.unite}
        </p>
      </div>
      <input type="hidden" name="articleId" value={m.id} />
      <label className="pg-field">
        DA / {m.unite}
        <input
          className="pg-input"
          name="pu"
          type="number"
          required
          min="0"
          max="100000000"
          step="0.01"
          value={pu}
          onChange={(e) => setPu(e.target.value)}
        />
      </label>
      <button disabled={pending} className="pg-button">
        Mettre à jour
      </button>
      <p role="status" className="w-full text-xs">
        {state.erreur || state.succes || note}
      </p>
    </form>
  );
}
export function PricingHubWorkspace(props: Props) {
  const { scopeKey, sites, mode } = props,
    isDemo = mode === "demo";
  const cashouts=useDrawerCashOuts(scopeKey);
  const [payrollMonth,setPayrollMonth]=useState(()=>jourLocal().slice(0,7));
  const advances=computeWorkerAdvancesForMonth(cashouts,payrollMonth);
  const [config, setConfig] = useState(() =>
    E.createDefaultPricingHubConfig(sites, isDemo),
  );
  const [loadedScope, setLoadedScope] = useState<string | null>(null),
    [tab, setTab] = useState(0),
    [query, setQuery] = useState(""),
    [storageError, setStorageError] = useState("");
  const loaded = loadedScope === scopeKey;
  useEffect(() => {
    const timer = setTimeout(() => {
      let raw = null;
      try {
        raw = localStorage.getItem(E.PRICING_HUB_STORAGE_PREFIX + scopeKey);
      } catch {
        setStorageError(
          "Stockage local indisponible : modifications non persistantes.",
        );
      }
      setConfig(E.parsePricingHubConfig(raw, sites, isDemo));
      setLoadedScope(scopeKey);
    }, 0);
    return () => clearTimeout(timer);
  }, [scopeKey, sites, isDemo]);
  const summary = useMemo(
    () => E.computePricingHubSummary(config, props.liveMonthlyRevenueDa),
    [config, props.liveMonthlyRevenueDa],
  );
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(
        E.PRICING_HUB_STORAGE_PREFIX + scopeKey,
        JSON.stringify(config),
      );
      window.dispatchEvent(new Event(E.PRICING_HUB_EVENT));
      const key = MONTHLY_FINANCE_STORAGE_PREFIX + scopeKey;
      const base = parseMonthlyFinanceConfig(
        localStorage.getItem(key),
        sites,
        isDemo,
      );
      localStorage.setItem(
        key,
        JSON.stringify(E.buildSyncedMonthlyFinanceConfig(base, config, sites)),
      );
      localStorage.setItem(key + ".hub", "true");
      window.dispatchEvent(new Event(MONTHLY_FINANCE_EVENT));
      const bridge = JSON.stringify(
        E.buildSigBridgeFromHub(summary, jourLocal()),
      );
      localStorage.setItem(MONTHLY_FINANCE_BRIDGE_PREFIX + scopeKey, bridge);
      localStorage.setItem(
        LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX + scopeKey,
        bridge,
      );
      window.dispatchEvent(new Event(MONTHLY_FINANCE_BRIDGE_EVENT));
    } catch {
      queueMicrotask(() =>
        setStorageError(
          "Stockage local indisponible : modifications non persistantes.",
        ),
      );
    }
  }, [loaded, scopeKey, config, sites, isDemo, summary]);
  const update = (fn: (c: E.PricingHubConfig) => E.PricingHubConfig) =>
    setConfig((c) => E.sanitizePricingHubConfig(fn(c), sites, isDemo));
  const patchCharge = (id: string, p: Partial<E.MultiPeriodChargeEntry>) =>
    update((c) => ({
      ...c,
      charges: c.charges.map((x) => (x.id === id ? { ...x, ...p } : x)),
    }));
  const patchWorker = (id: string, p: Partial<E.FlexibleWorkerEntry>) =>
    update((c) => ({
      ...c,
      workers: c.workers.map((x) => (x.id === id ? { ...x, ...p } : x)),
    }));
  const siteSelect = (value: string, onChange: (id: string) => void) => (
    <select
      aria-label="Site"
      className="pg-input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {sites.map((s) => (
        <option key={s.id} value={s.id}>
          {s.label}
        </option>
      ))}
    </select>
  );
  const number = (
    label: string,
    value: number,
    onChange: (n: number) => void,
    max = 5e8,
  ) => (
    <label className="pg-field">
      {label}
      <input
        className="pg-input"
        type="number"
        min="0"
        max={max}
        step="any"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
  if (!loaded) return <p role="status">Chargement de Calcul &amp; Prix…</p>;
  return (
    <div className="pg-stack">
      {storageError && (
        <p role="alert" className="pg-notice">
          {storageError}
        </p>
      )}
      <section className="pg-card pg-card-pad space-y-4">
        <h2 className="font-bold">
          Centre Propriétaire · Prix, Charges &amp; Salaires
        </h2>
        <p className="pg-help">
          Configuration enregistrée sur cet appareil. Synchronisation
          automatique avec le panneau Finance du Tableau de bord.
        </p>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Horizon de calcul"
        >
          {(Object.keys(E.HORIZON_LABELS) as E.PricingHorizon[]).map((h) => (
            <button
              className="pg-button pg-button-secondary"
              aria-pressed={config.horizon === h}
              key={h}
              onClick={() => update((c) => ({ ...c, horizon: h }))}
            >
              {E.HORIZON_LABELS[h]}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Charges fixes", summary.totalChargesPeriodDa],
            ["Équipe & salaires", summary.totalPayrollPeriodDa],
            ["Structure totale", summary.totalOverheadPeriodDa],
            ["Taux injecté", `${summary.overheadRatePct} %`],
          ].map(([label, value]) => (
            <div key={label} className="pg-kpi-tile">
              <span>
                {label} · {summary.horizonLabel}
              </span>
              <strong>
                {typeof value === "number" ? dinars(value) : value}
              </strong>
            </div>
          ))}
        </div>
        {number(
          "CA mensuel de référence (DA / mois)",
          config.monthlyRevenueTargetDa,
          (n) => update((c) => ({ ...c, monthlyRevenueTargetDa: n })),
          1e9,
        )}
        <p className="pg-help">
          Structure : {dinars(summary.monthlyOverheadDa)} / mois ·{" "}
          {dinars(summary.dailyOverheadDa)} / jour. Base CA :{" "}
          {dinars(summary.monthlyRevenueDa)} / mois.{" "}
          {summary.rawOverheadRatePct > 75
            ? "Attention : taux réel supérieur à 75 %, calcul tarifaire plafonné."
            : ""}
          {summary.monthlyRevenueDa === 0
            ? " Renseignez le CA pour calculer le taux."
            : ""}
        </p>
        <button
          className="pg-button pg-button-secondary"
          onClick={() => {
            if (
              (!config.charges.length && !config.workers.length) ||
              window.confirm(
                "Remplacer vos charges et salaires par les exemples DZ ?",
              )
            )
              setConfig({
                ...E.createAlgerianBakeryPresetConfig(sites),
                horizon: config.horizon,
              });
          }}
        >
          Charger modèle pâtisserie DZ
        </button>
      </section>
      <nav
        className="grid gap-2 sm:grid-cols-4"
        aria-label="Sections Calcul et Prix"
      >
        {tabs.map((label, i) => (
          <button
            key={label}
            className="pg-button pg-button-secondary"
            aria-pressed={tab === i}
            onClick={() => {
              setTab(i);
              setQuery("");
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {(tab === 0 || tab === 3) && (
        <input
          className="pg-input"
          type="search"
          aria-label="Rechercher"
          placeholder={
            tab === 0 ? "Rechercher un produit…" : "Rechercher une matière…"
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {tab === 0 && <DzClassics rate={summary.overheadRatePct} />}
      {tab === 0 && (
        <>
          <h3 className="font-bold">Fixation des prix de vente comptoir</h3>
          {props.products
            .filter((p) =>
              (p.nom + " " + p.code)
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((p) => (
              <PriceRow
                key={`${p.id}:${p.pvHt}:${p.tva}`}
                p={p}
                hub={{ ...props, rate: summary.overheadRatePct }}
              />
            ))}
          {!props.products.length && (
            <p>
              Aucun produit fini. Créez vos articles dans Stocks ou Mes
              recettes.
            </p>
          )}
          <details className="pg-card pg-card-pad">
            <summary>
              Estimateur de portions, moules &amp; gâteaux sur mesure
            </summary>
            <PortionEstimator sessionMode={mode} canReadCosts />
          </details>
          {props.fefoCostSheetSlot && (
            <details className="pg-card pg-card-pad">
              <summary>Fiche coût FEFO &amp; simulateur de marge</summary>
              {props.fefoCostSheetSlot}
            </details>
          )}
        </>
      )}
      {tab === 1 && (
        <>
          <section className="pg-card pg-card-pad space-y-4">
            <h3 className="font-bold">
              Charges récurrentes · {summary.horizonLabel}
            </h3>
            <button
              className="pg-button"
              onClick={() =>
                update((c) => ({
                  ...c,
                  charges: [
                    ...c.charges,
                    {
                      id: crypto.randomUUID(),
                      label: "Nouvelle charge",
                      category: "electricite",
                      siteId: sites[0]?.id ?? "Labo",
                      amountDa: 0,
                      frequency: "quarterly",
                      active: true,
                    },
                  ],
                }))
              }
            >
              + Ajouter la charge
            </button>
            {config.charges.map((c) => (
              <div key={c.id} className="rounded-xl border p-3 space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="pg-field">
                    Libellé
                    <input
                      className="pg-input"
                      value={c.label}
                      onChange={(e) =>
                        patchCharge(c.id, { label: e.target.value })
                      }
                    />
                  </label>
                  <label className="pg-field">
                    Catégorie
                    <select
                      className="pg-input"
                      value={c.category}
                      onChange={(e) =>
                        patchCharge(c.id, {
                          category: e.target.value as E.ChargeCategory,
                        })
                      }
                    >
                      {Object.entries(E.CHARGE_CATEGORY_LABELS).map(
                        ([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <label className="pg-field">
                    Fréquence
                    <select
                      className="pg-input"
                      value={c.frequency}
                      onChange={(e) =>
                        patchCharge(c.id, {
                          frequency: e.target.value as E.ChargeFrequency,
                        })
                      }
                    >
                      {Object.entries(E.FREQUENCY_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  {number("Montant DA", c.amountDa, (n) =>
                    patchCharge(c.id, { amountDa: n }),
                  )}
                  {siteSelect(c.siteId, (siteId) =>
                    patchCharge(c.id, { siteId }),
                  )}
                </div>
                <p>
                  {dinars(E.computeChargeMonthlyDa(c))} / mois ·{" "}
                  {dinars(E.computeChargeCostForHorizon(c, config.horizon))} sur{" "}
                  {summary.horizonLabel}
                </p>
                <button
                  className="pg-button pg-button-secondary"
                  onClick={() => patchCharge(c.id, { active: !c.active })}
                >
                  {c.active ? "Actif" : "En pause"}
                </button>{" "}
                <button
                  className="pg-button pg-button-secondary"
                  onClick={() =>
                    update((x) => ({
                      ...x,
                      charges: x.charges.filter((y) => y.id !== c.id),
                    }))
                  }
                >
                  Supprimer
                </button>
              </div>
            ))}
          </section>
          <section className="pg-card pg-card-pad space-y-4">
            <h3 className="font-bold">Factures &amp; OCR local</h3>
            <p className="pg-help">
              Archive documentaire distincte des charges récurrentes : reportez
              les montants dans vos charges pour les intégrer aux projections,
              sans double comptage.
            </p>
            {isDemo ? (
              <InvoicePhotoIntake
                mode="demo"
                defaultMode="facture_charge"
                catalog={[]}
                sites={sites}
                onDemoRecordExpense={(b) => {
                  props.onDemoAddExpense?.({
                    category: b.category,
                    provider: b.provider,
                    label: b.reference || "Facture",
                    period: b.period,
                    date: b.date,
                    amountDa: b.amountDa,
                    source: "saisie",
                  });
                }}
              />
            ) : (
              props.chargesScannerSlot
            )}
            {isDemo
              ? props.demoExpenses?.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap justify-between gap-3 border-b py-2"
                  >
                    <span>
                      {b.date} · {b.provider} · {b.period} ·{" "}
                      {dinars(b.amountDa)}
                    </span>
                    <button onClick={() => props.onDemoDeleteExpense?.(b.id)}>
                      Supprimer
                    </button>
                  </div>
                ))
              : props.chargesHistorySlot}
          </section>
        </>
      )}
      {tab === 2 && (
        <section className="pg-card pg-card-pad space-y-4">
          <h3 className="font-bold">Équipe &amp; rémunérations à la carte</h3>
          <button
            className="pg-button"
            onClick={() =>
              update((c) => ({
                ...c,
                workers: [
                  ...c.workers,
                  {
                    id: crypto.randomUUID(),
                    name: "Nouvel employé",
                    roleLabel: "Pâtissier",
                    siteId: sites[0]?.id ?? "Labo",
                    payMode: "daily",
                    dailyRateDa: 2500,
                    daysPerMonth: 26,
                    monthlySalaryDa: 55000,
                    seasonalAmountDa: 70000,
                    seasonalPeriod: "quarter",
                    socialChargesPct: 0,
                    active: true,
                  },
                ],
              }))
            }
          >
            + Ajouter à l’équipe
          </button>
          <label>Mois des avances<input className="pg-input" type="month" value={payrollMonth} onChange={e=>setPayrollMonth(e.target.value)}/></label>
          <p>Les avances du journal tiroir sont des paiements, pas des charges supplémentaires. Solde indicatif sur salaire de base, hors CNAS et pointages.</p>
          {config.workers.map((w) => (
            <div className="rounded-xl border p-3 space-y-3" key={w.id}>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="pg-field">
                  Prénom / poste
                  <input
                    className="pg-input"
                    value={w.name}
                    onChange={(e) =>
                      patchWorker(w.id, { name: e.target.value })
                    }
                  />
                </label>
                <label className="pg-field">
                  Rôle
                  <input
                    className="pg-input"
                    value={w.roleLabel}
                    onChange={(e) =>
                      patchWorker(w.id, { roleLabel: e.target.value })
                    }
                  />
                </label>
                {siteSelect(w.siteId, (siteId) =>
                  patchWorker(w.id, { siteId }),
                )}
                <label className="pg-field">
                  Mode de paiement
                  <select
                    className="pg-input"
                    value={w.payMode}
                    onChange={(e) =>
                      patchWorker(w.id, {
                        payMode: e.target.value as E.WorkerPayMode,
                      })
                    }
                  >
                    {Object.entries(E.PAY_MODE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                {w.payMode === "daily" ? (
                  <>
                    {number(
                      "Tarif / jour DA",
                      w.dailyRateDa,
                      (n) => patchWorker(w.id, { dailyRateDa: n }),
                      5e5,
                    )}
                    {number(
                      "Jours / mois",
                      w.daysPerMonth,
                      (n) => patchWorker(w.id, { daysPerMonth: n }),
                      31,
                    )}
                  </>
                ) : w.payMode === "monthly" ? (
                  number(
                    "Salaire mensuel DA",
                    w.monthlySalaryDa,
                    (n) => patchWorker(w.id, { monthlySalaryDa: n }),
                    1e7,
                  )
                ) : (
                  <>
                    {number(
                      "Forfait saisonnier DA",
                      w.seasonalAmountDa,
                      (n) => patchWorker(w.id, { seasonalAmountDa: n }),
                      5e7,
                    )}
                    <label className="pg-field">
                      Période
                      <select
                        className="pg-input"
                        value={w.seasonalPeriod}
                        onChange={(e) =>
                          patchWorker(w.id, {
                            seasonalPeriod: e.target.value as E.SeasonalPeriod,
                          })
                        }
                      >
                        <option value="quarter">Par trimestre</option>
                        <option value="year">Par an</option>
                      </select>
                    </label>
                  </>
                )}
                {number(
                  "CNAS / charges %",
                  w.socialChargesPct,
                  (n) => patchWorker(w.id, { socialChargesPct: n }),
                  100,
                )}
              </div>
              <p>Salaire de base : {dinars(E.computeWorkerBaseMonthlyDa(w))} · Avances tiroir du mois : {dinars(advances.byWorkerId[w.id]??0)} · Reste indicatif : {dinars(Math.max(0,E.computeWorkerBaseMonthlyDa(w)-(advances.byWorkerId[w.id]??0)))} · Trop versé : {dinars(Math.max(0,(advances.byWorkerId[w.id]??0)-E.computeWorkerBaseMonthlyDa(w)))}</p>
              <p>
                {dinars(E.computeWorkerMonthlyDa(w))} / mois ·{" "}
                {dinars(E.computeWorkerCostForHorizon(w, config.horizon))} sur{" "}
                {summary.horizonLabel}
              </p>
              <button
                className="pg-button pg-button-secondary"
                onClick={() => patchWorker(w.id, { active: !w.active })}
              >
                {w.active ? "Actif" : "En pause"}
              </button>{" "}
              <button
                className="pg-button pg-button-secondary"
                onClick={() =>
                  update((c) => ({
                    ...c,
                    workers: c.workers.filter((x) => x.id !== w.id),
                  }))
                }
              >
                Supprimer
              </button>
            </div>
          ))}
        </section>
      )}
      {tab === 3 && (
        <>
          {(
            props.priceHikes ??
            props.materials.flatMap((m) =>
              m.previousCostDa && m.previousCostDa > 0
                ? [
                    {
                      articleId: m.id,
                      articleNom: m.nom,
                      unite: m.unite,
                      oldPu: m.previousCostDa,
                      newPu: m.unitCostDa,
                      pct: Math.round(
                        (m.unitCostDa / m.previousCostDa - 1) * 100,
                      ),
                    },
                  ]
                : [],
            )
          )
            .filter((h) => h.pct > 10)
            .map((h) => (
              <p className="pg-notice" data-kind="warning" key={h.articleId}>
                {h.articleNom} : {dinars(h.oldPu)} → {dinars(h.newPu)} · +
                {h.pct} %
              </p>
            ))}
          {props.materials
            .filter((m) =>
              (m.nom + " " + m.code)
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((m) => (
              <MaterialRow key={`${m.id}:${m.unitCostDa}`} m={m} hub={props} />
            ))}
          {!props.materials.length && <p>Aucune matière première trouvée.</p>}
          <details id="hausse-matiere" className="pg-card pg-card-pad">
            <summary>Impact hausse matière sur les recettes</summary>
            {props.ingredientImpactSlot ?? (
              <p>
                Utilisez les nouveaux coûts pour comparer les marges dans Tarifs
                &amp; Calcul Prix.
              </p>
            )}
          </details>
        </>
      )}
    </div>
  );
}
