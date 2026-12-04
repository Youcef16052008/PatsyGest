"use client";

import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  computeBakersFormula,
  computeB2bRouteFinancials,
  FOURNEE_WAVES,
  type B2bRouteItem,
  type B2bStandingRoute,
  type FourneeWaveSlot,
  type LabStageItem,
  type ViennoiserieStage,
} from "@/lib/four-trades-engine";
import { logIgnoredError } from "@/lib/safe-error";
import { dinars, jourLocal, plusJours } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { useShopProfile } from "./shop-profile-provider";
import { Icon } from "./workspace-icons";

const VIEN_STAGES_KEY = "patisgest-vien-stages-v1";
const B2B_ROUTES_KEY = "patisgest-b2b-routes-v1";
const VIEN_STAGES_EVENT = "patisgest-vien-stages";
const B2B_ROUTES_EVENT = "patisgest-b2b-routes";

const STAGE_LABELS: Record<ViennoiserieStage, { fr: string; ar: string; en: string }> = {
  j1_tourage: { fr: "J-1 · Tourage & façonnage", ar: "أمس · اللف والتشكيل", en: "D-1 · Laminating & shaping" },
  j1_frozen: { fr: "J-1 · Surgélation / pousse", ar: "أمس · تجميد / تخمير", en: "D-1 · Freezing / proofing" },
  j0_bake: { fr: "J+0 · Cuisson fournée", ar: "اليوم · خبز الدفعات", en: "D+0 · Oven baking" },
};

function subscribeCustom(key: string, event: string) {
  return (cb: () => void) => {
    if (typeof window === "undefined") return () => {};
    window.addEventListener("storage", cb);
    window.addEventListener(event, cb);
    return () => {
      window.removeEventListener("storage", cb);
      window.removeEventListener(event, cb);
    };
  };
}

function readListRaw(key: string) {
  return () => {
    if (typeof window === "undefined") return "[]";
    try {
      return window.localStorage.getItem(key) ?? "[]";
    } catch {
      return "[]";
    }
  };
}

function parseList<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeList(key: string, event: string, list: unknown[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
    window.dispatchEvent(new Event(event));
  } catch (err) {
    logIgnoredError("bakery-viennoiserie-hub", err);
  }
}

const DAY_KEYS = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"] as const;

/**
 * Hub Boulangerie & Viennoiserie zéro-papier :
 *  - Fournées J+0 par vague (05:00 / 08:00 / 12:00 / 17:00) ;
 *  - Tableau J-1 / J+0 (tourage, surgélation, cuisson) ;
 *  - Tournées B2B récurrentes avec chapelure & bilan DA imprimable A4.
 * Aucune donnée financière n'est affichée au rôle Laboratoire (`canViewMoney=false`).
 */
export default function BakeryViennoiserieHub({
  scopeKey = "demo",
  canViewMoney = false,
  products = [],
  today,
}: {
  scopeKey?: string;
  canViewMoney?: boolean;
  products?: { id: string; nom: string; unite?: string; prixTTC?: number }[];
  today?: string;
}) {
  const { locale } = useLocale();
  const { profile } = useShopProfile(scopeKey);
  const isBakeryHub = profile.trades.includes("boulangerie") || profile.trades.includes("viennoiserie");
  const now = today ?? jourLocal();
  const yesterday = useMemo(() => plusJours(now, -1), [now]);

  const stagesSub = useMemo(() => subscribeCustom(`${VIEN_STAGES_KEY}:${scopeKey}`, VIEN_STAGES_EVENT), [scopeKey]);
  const stagesRaw = useSyncExternalStore(stagesSub, readListRaw(`${VIEN_STAGES_KEY}:${scopeKey}`), () => "[]");
  const stages = useMemo(() => parseList<LabStageItem>(stagesRaw), [stagesRaw]);

  const routesSub = useMemo(() => subscribeCustom(`${B2B_ROUTES_KEY}:${scopeKey}`, B2B_ROUTES_EVENT), [scopeKey]);
  const routesRaw = useSyncExternalStore(routesSub, readListRaw(`${B2B_ROUTES_KEY}:${scopeKey}`), () => "[]");
  const routes = useMemo(() => parseList<B2bStandingRoute>(routesRaw), [routesRaw]);

  const [tab, setTab] = useState<"fournees" | "stages" | "b2b">(isBakeryHub ? "fournees" : "stages");
  const [feedback, setFeedback] = useState<string | null>(null);

  // ---- Fournées J+0 (vagues) ----
  const [waveQty, setWaveQty] = useState<Record<string, string>>({});
  const j0Today = useMemo(
    () => stages.filter((s) => s.stage === "j0_bake" && s.date === now),
    [stages, now],
  );

  function addWaveSlot(wave: FourneeWaveSlot) {
    const picked = products.find((p) => p.id === activeWaveProduct[wave]);
    const qty = Number(waveQty[`${wave}|qty`] ?? 0);
    if (!picked || !Number.isFinite(qty) || qty <= 0) {
      setFeedback(
        locale === "ar"
          ? "اختر المنتج وأدخل كمية صحيحة."
          : locale === "en"
            ? "Pick a product and enter a positive quantity."
            : "Choisissez un produit et une quantité positive.",
      );
      return;
    }
    const next: LabStageItem[] = [
      ...stages,
      {
        id: crypto.randomUUID(),
        date: now,
        stage: "j0_bake",
        waveSlot: wave,
        productName: picked.nom,
        qty,
        unit: picked.unite ?? "pcs",
        done: false,
      },
    ];
    writeList(`${VIEN_STAGES_KEY}:${scopeKey}`, VIEN_STAGES_EVENT, next);
    setWaveQty((prev) => {
      const copy = { ...prev };
      delete copy[`${wave}|qty`];
      return copy;
    });
    setFeedback(
      `Fournée ${wave} · +${qty} ${picked.unite ?? "pcs"} ${picked.nom} — plan de cuisson ajouté.`,
    );
  }

  const [activeWaveProduct, setActiveWaveProduct] = useState<Record<string, string>>({});

  function toggleStage(id: string) {
    const next = stages.map((s) => (s.id === id ? { ...s, done: !s.done } : s));
    writeList(`${VIEN_STAGES_KEY}:${scopeKey}`, VIEN_STAGES_EVENT, next);
  }

  function addStageRow(stage: ViennoiserieStage) {
    const picked = products.find((p) => p.id === activeStageProduct[stage]);
    const qty = Number(stageQty[stage] ?? 0);
    if (!picked || !Number.isFinite(qty) || qty <= 0) {
      setFeedback("Choisissez un produit et une quantité pour la ligne d'étape.");
      return;
    }
    const date = stage === "j0_bake" ? now : yesterday;
    const next: LabStageItem[] = [
      ...stages,
      {
        id: crypto.randomUUID(),
        date,
        stage,
        waveSlot: "08:00",
        productName: picked.nom,
        qty,
        unit: picked.unite ?? "pcs",
        done: false,
      },
    ];
    writeList(`${VIEN_STAGES_KEY}:${scopeKey}`, VIEN_STAGES_EVENT, next);
    setStageQty((prev) => {
      const copy = { ...prev };
      delete copy[stage];
      return copy;
    });
  }

  const [stageQty, setStageQty] = useState<Record<string, string>>({});
  const [activeStageProduct, setActiveStageProduct] = useState<Record<string, string>>({});

  const stagesFor = useCallback(
    (stage: ViennoiserieStage, date: string) =>
      stages.filter((s) => s.stage === stage && s.date === date),
    [stages],
  );

  // ---- B2B ----
  const [routeDraft, setRouteDraft] = useState<{
    clientName: string;
    zone: string;
    deliveryTime: string;
    activeDays: string[];
    items: B2bRouteItem[];
  }>({ clientName: "", zone: "", deliveryTime: "06:30", activeDays: ["Lun", "Mar", "Mer", "Jeu", "Ven"], items: [] });
  const [routeItemName, setRouteItemName] = useState("");
  const [routeItemQty, setRouteItemQty] = useState("");
  const [routeItemPrice, setRouteItemPrice] = useState("");

  function addRouteItem() {
    const qty = Number(routeItemQty);
    const price = Number(routeItemPrice);
    const name = routeItemName.trim();
    if (!name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) return;
    setRouteDraft((prev) => ({
      ...prev,
      items: [...prev.items, { productName: name, qty, unitPriceDa: price, returnedQty: 0 }],
    }));
    setRouteItemName("");
    setRouteItemQty("");
    setRouteItemPrice("");
  }

  function saveRoute() {
    const clientName = routeDraft.clientName.trim();
    if (!clientName || routeDraft.items.length === 0) {
      setFeedback(
        locale === "ar"
          ? "أدخل اسم الزبون وسلعة واحدة على الأقل."
          : locale === "en"
            ? "Client name and at least one bread item are required."
            : "Nom du client et au moins un article pain sont requis.",
      );
      return;
    }
    const route: B2bStandingRoute = {
      id: crypto.randomUUID(),
      clientName,
      phone: "",
      zone: routeDraft.zone.trim(),
      deliveryTime: routeDraft.deliveryTime,
      activeDays: routeDraft.activeDays,
      items: routeDraft.items,
      lastDeliveredDate: undefined,
    };
    writeList(`${B2B_ROUTES_KEY}:${scopeKey}`, B2B_ROUTES_EVENT, [route, ...routes]);
    setRouteDraft({ clientName: "", zone: "", deliveryTime: "06:30", activeDays: ["Lun", "Mar", "Mer", "Jeu", "Ven"], items: [] });
    setFeedback(`Tournée B2B « ${clientName} » enregistrée.`);
  }

  function markDelivered(routeId: string) {
    const next = routes.map((r) =>
      r.id === routeId ? { ...r, lastDeliveredDate: now } : r,
    );
    writeList(`${B2B_ROUTES_KEY}:${scopeKey}`, B2B_ROUTES_EVENT, next);
  }

  function removeRoute(routeId: string) {
    writeList(
      `${B2B_ROUTES_KEY}:${scopeKey}`,
      B2B_ROUTES_EVENT,
      routes.filter((r) => r.id !== routeId),
    );
  }

  function updateRouteReturn(routeId: string, index: number, returnedQty: number) {
    const next = routes.map((r) => {
      if (r.id !== routeId) return r;
      const items = r.items.map((it, i) =>
        i === index ? { ...it, returnedQty: Math.max(0, Math.min(it.qty, returnedQty)) } : it,
      );
      return { ...r, items };
    });
    writeList(`${B2B_ROUTES_KEY}:${scopeKey}`, B2B_ROUTES_EVENT, next);
  }

  const todayDayKey = DAY_KEYS[(new Date(`${now}T12:00:00`).getDay() + 0) % 7];
  const routesForToday = routes.filter((r) => r.activeDays.includes(todayDayKey));

  return (
    <section
      className="pg-card pg-card-pad pg-stack"
      aria-label="Boulangerie & viennoiserie"
      data-testid="bakery-viennoiserie-hub"
    >
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">ZÉRO PAPIER · {locale === "ar" ? "فرن و معجنات" : locale === "en" ? "BREAD & VIENNOISERIE" : "BOULANGERIE & VIENNOISERIE"}</p>
          <h2>
            {locale === "ar"
              ? "وحدات الفرن : دفعات اليوم، جدول J-1، وجولات B2B"
              : locale === "en"
                ? "Bakery engine: oven waves, J-1/J+0 board, standing B2B routes"
                : "Moteur boulangerie : fournées, plan J-1/J+0 et tournées B2B"}
          </h2>
        </div>
      </div>

      <div className="pg-filter-row" role="tablist" aria-label="Modules boulangerie">
        <button type="button" role="tab" aria-selected={tab === "fournees"} className="pg-filter" onClick={() => setTab("fournees")} data-testid="bakery-tab-fournees">
          <Icon name="clock" size={15} /> Fournées du jour
        </button>
        <button type="button" role="tab" aria-selected={tab === "stages"} className="pg-filter" onClick={() => setTab("stages")} data-testid="bakery-tab-stages">
          <Icon name="calendar" size={15} /> Plan J-1 / J+0
        </button>
        <button type="button" role="tab" aria-selected={tab === "b2b"} className="pg-filter" onClick={() => setTab("b2b")} data-testid="bakery-tab-b2b">
          <Icon name="store" size={15} /> Tournées B2B
        </button>
      </div>

      {feedback && (
        <p role="status" className="pg-notice">
          {feedback}
        </p>
      )}

      {tab === "fournees" && (
        <div className="pg-stack" data-testid="bakery-wave-board">
          <p className="text-xs pg-muted">
            {locale === "ar"
              ? "سجّل دفعات الفرن حسبWave (05:00 / 08:00 / 12:00 / 17:00) لتتبع الخبز الساخن."
              : locale === "en"
                ? "Log each oven wave so hot bread hits the counter on time."
                : "Consignez chaque sortie de four pour que le pain chaud arrive à l’heure au comptoir."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FOURNEE_WAVES.map((wave) => (
              <div key={wave} className="rounded-xl border p-3 space-y-2" style={{ background: "var(--pg-subtle)" }}>
                <strong className="text-sm tabular-nums">{wave}</strong>
                <select
                  className="pg-input py-1.5 text-xs"
                  aria-label={`Produit pour la fournée ${wave}`}
                  value={activeWaveProduct[wave] ?? ""}
                  onChange={(e) => setActiveWaveProduct((prev) => ({ ...prev, [wave]: e.target.value }))}
                >
                  <option value="">Produit…</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nom}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  step={1}
                  className="pg-input py-1.5 text-xs tabular-nums"
                  placeholder="Quantité"
                  aria-label={`Quantité fournée ${wave}`}
                  value={waveQty[`${wave}|qty`] ?? ""}
                  onChange={(e) => setWaveQty((prev) => ({ ...prev, [`${wave}|qty`]: e.target.value }))}
                />
                <button type="button" className="pg-button w-full text-xs" onClick={() => addWaveSlot(wave)} data-testid={`wave-add-${wave.replace(":", "")}`}>
                  + Fournée {wave}
                </button>
                <ul className="space-y-1" aria-label={`Fournées ${wave}`}>
                  {j0Today
                    .filter((s) => s.waveSlot === wave)
                    .map((s) => (
                      <li key={s.id} className="flex items-center justify-between gap-1 text-xs">
                        <button
                          type="button"
                          className={`flex items-center gap-1 text-left ${s.done ? "line-through pg-muted" : ""}`}
                          onClick={() => toggleStage(s.id)}
                        >
                          <Icon name={s.done ? "check" : "clock"} size={13} />
                          {s.qty} {s.unit} · {s.productName}
                        </button>
                        <button
                          type="button"
                          className="pg-icon-button"
                          aria-label={`Retirer ${s.productName} de la vague ${wave}`}
                          onClick={() =>
                            writeList(
                              `${VIEN_STAGES_KEY}:${scopeKey}`,
                              VIEN_STAGES_EVENT,
                              stages.filter((x) => x.id !== s.id),
                            )
                          }
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>

          <details className="rounded-xl border p-3">
            <summary className="cursor-pointer text-sm font-bold">
              <Icon name="book" size={15} /> Calculateur de formule (pâton / boulanger %)
            </summary>
            <BakersFormulaPanel />
          </details>
        </div>
      )}

      {tab === "stages" && (
        <div className="pg-stack" data-testid="bakery-stage-board">
          <p className="text-xs pg-muted">
            {locale === "ar"
              ? "التخطيط المسبق : لف العجينة وتجميدها أمس، وخبزها اليوم."
              : locale === "en"
                ? "Plan ahead: laminate & freeze D-1, bake D+0."
                : "Anticipez : tourage et surgélation en J-1, cuisson en J+0."}
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            {(["j1_tourage", "j1_frozen"] as const).map((stage) => (
              <div key={stage} className="rounded-xl border p-3 space-y-2" style={{ background: "var(--pg-subtle)" }}>
                <strong className="text-sm">{STAGE_LABELS[stage][locale === "ar" ? "ar" : locale === "en" ? "en" : "fr"]}</strong>
                <div className="flex flex-wrap items-end gap-2">
                  <select
                    className="pg-input py-1.5 text-xs flex-1 min-w-[140px]"
                    aria-label={`Produit étape ${stage}`}
                    value={activeStageProduct[stage] ?? ""}
                    onChange={(e) => setActiveStageProduct((prev) => ({ ...prev, [stage]: e.target.value }))}
                  >
                    <option value="">Produit…</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nom}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    className="pg-input w-24 py-1.5 text-xs tabular-nums"
                    placeholder="Qté"
                    aria-label={`Quantité étape ${stage}`}
                    value={stageQty[stage] ?? ""}
                    onChange={(e) => setStageQty((prev) => ({ ...prev, [stage]: e.target.value }))}
                  />
                  <button type="button" className="pg-button text-xs" onClick={() => addStageRow(stage)}>
                    <Icon name="plus" size={14} /> Ajouter
                  </button>
                </div>
                <ul className="space-y-1" aria-label={STAGE_LABELS[stage].fr}>
                  {stagesFor(stage, yesterday).map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        className={`flex items-center gap-1 text-left ${s.done ? "line-through pg-muted" : ""}`}
                        onClick={() => toggleStage(s.id)}
                      >
                        <Icon name={s.done ? "check" : "clock"} size={13} />
                        {s.qty} {s.unit} · {s.productName}
                      </button>
                      <button
                        type="button"
                        className="pg-icon-button"
                        aria-label={`Retirer ${s.productName}`}
                        onClick={() =>
                          writeList(
                            `${VIEN_STAGES_KEY}:${scopeKey}`,
                            VIEN_STAGES_EVENT,
                            stages.filter((x) => x.id !== s.id),
                          )
                        }
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </li>
                  ))}
                  {stagesFor(stage, yesterday).length === 0 && (
                    <li className="text-xs pg-muted">Aucune étape planifiée pour {yesterday}.</li>
                  )}
                </ul>
              </div>
            ))}
            <div className="rounded-xl border p-3 space-y-2" style={{ background: "var(--pg-subtle)" }}>
              <strong className="text-sm">{STAGE_LABELS.j0_bake[locale === "ar" ? "ar" : locale === "en" ? "en" : "fr"]}</strong>
              <ul className="space-y-1" aria-label="Cuissons du jour">
                {j0Today.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      className={`flex items-center gap-1 text-left ${s.done ? "line-through pg-muted" : ""}`}
                      onClick={() => toggleStage(s.id)}
                    >
                      <Icon name={s.done ? "check" : "clock"} size={13} />
                      {s.waveSlot} · {s.qty} {s.unit} · {s.productName}
                    </button>
                    <button
                      type="button"
                      className="pg-icon-button"
                      aria-label={`Retirer ${s.productName}`}
                      onClick={() =>
                        writeList(
                          `${VIEN_STAGES_KEY}:${scopeKey}`,
                          VIEN_STAGES_EVENT,
                          stages.filter((x) => x.id !== s.id),
                        )
                      }
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </li>
                ))}
                {j0Today.length === 0 && <li className="text-xs pg-muted">Aucune cuisson prévue aujourd’hui.</li>}
              </ul>
            </div>
          </div>
        </div>
      )}

      {tab === "b2b" && (
        <div className="pg-stack" data-testid="bakery-b2b-board">
          <p className="text-xs pg-muted">
            {locale === "ar"
              ? "الجولات الدورية : Painquotien des cafés et restaurants — retour invendus + chapelure."
              : locale === "en"
                ? "Standing routes: daily bread for cafés & restaurants — unsold returns + breadcrumbs."
                : "Tournées récurrentes : pain quotidien des cafés & restaurants — retours invendus + chapelure."}
          </p>

          {routesForToday.length > 0 && (
            <ul className="space-y-2" aria-label="Tournées du jour">
              {routesForToday.map((route) => {
                const fin = computeB2bRouteFinancials(route.items);
                return (
                  <li key={route.id} className="rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm">
                        {route.clientName}
                        {route.zone ? ` · ${route.zone}` : ""} · {route.deliveryTime}
                      </strong>
                      <span className="flex items-center gap-2 text-xs">
                        {canViewMoney ? (
                          <span className="font-semibold tabular-nums" data-testid={`b2b-net-${route.id}`}>
                            Net : {dinars(fin.netDueDa, false)}
                            {fin.returnedPieces > 0 ? ` · retours ${fin.returnedPieces} pcs` : ""}
                            {fin.chapelureYieldKg > 0 ? ` · chapelure ≈ ${fin.chapelureYieldKg} kg` : ""}
                          </span>
                        ) : (
                          <span className="pg-muted">{fin.returnedPieces > 0 ? `Retours ${fin.returnedPieces} pcs` : ""}</span>
                        )}
                        <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => markDelivered(route.id)}>
                          <Icon name="check" size={14} /> Livrée
                        </button>
                        <button type="button" className="pg-icon-button" aria-label={`Supprimer la tournée ${route.clientName}`} onClick={() => removeRoute(route.id)}>
                          <Icon name="close" size={13} />
                        </button>
                      </span>
                    </div>
                    <ul className="mt-2 grid gap-1 sm:grid-cols-2" aria-label={`Articles ${route.clientName}`}>
                      {route.items.map((it, i) => (
                        <li key={`${route.id}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span>
                            {it.qty} × {it.productName}
                            {canViewMoney ? ` (${dinars(it.unitPriceDa, false)}/u)` : ""}
                          </span>
                          <label className="flex items-center gap-1 pg-muted">
                            Retours :
                            <input
                              type="number"
                              min={0}
                              max={it.qty}
                              className="pg-input w-20 py-1 text-xs tabular-nums"
                              value={it.returnedQty ?? 0}
                              onChange={(e) => updateRouteReturn(route.id, i, Number(e.target.value))}
                            />
                          </label>
                        </li>
                      ))}
                    </ul>
                    {route.lastDeliveredDate === now && (
                      <p className="mt-1 text-xs font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
                        Tournée marquée livrée aujourd’hui ✓
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <details className="rounded-xl border p-3" open={routesForToday.length === 0}>
            <summary className="cursor-pointer text-sm font-bold">
              <Icon name="plus" size={15} /> Nouvelle tournée récurrente
            </summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="pg-field text-xs">
                Client (café, restaurant…)
                <input
                  className="pg-input py-1.5 text-xs"
                  value={routeDraft.clientName}
                  onChange={(e) => setRouteDraft((prev) => ({ ...prev, clientName: e.target.value }))}
                />
              </label>
              <label className="pg-field text-xs">
                Zone / quartier
                <input
                  className="pg-input py-1.5 text-xs"
                  value={routeDraft.zone}
                  onChange={(e) => setRouteDraft((prev) => ({ ...prev, zone: e.target.value }))}
                />
              </label>
              <label className="pg-field text-xs">
                Heure de livraison
                <input
                  type="time"
                  className="pg-input py-1.5 text-xs tabular-nums"
                  value={routeDraft.deliveryTime}
                  onChange={(e) => setRouteDraft((prev) => ({ ...prev, deliveryTime: e.target.value }))}
                />
              </label>
              <div className="pg-field text-xs">
                Jours actifs
                <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Jours actifs">
                  {DAY_KEYS.map((d) => {
                    const on = routeDraft.activeDays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        className={`rounded-lg border px-2 py-1 text-xs font-semibold cursor-pointer ${on ? "border-[var(--pg-accent)] bg-[var(--pg-tint)]" : "border-[var(--pg-line)] text-[var(--pg-muted)]"}`}
                        aria-pressed={on}
                        onClick={() =>
                          setRouteDraft((prev) => ({
                            ...prev,
                            activeDays: on ? prev.activeDays.filter((x) => x !== d) : [...prev.activeDays, d],
                          }))
                        }
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
              <input
                className="pg-input py-1.5 text-xs"
                placeholder="Pain (ex : Baguette)"
                aria-label="Article pain"
                value={routeItemName}
                onChange={(e) => setRouteItemName(e.target.value)}
              />
              <input
                type="number"
                min={1}
                className="pg-input w-20 py-1.5 text-xs tabular-nums"
                placeholder="Qté"
                aria-label="Quantité par tournée"
                value={routeItemQty}
                onChange={(e) => setRouteItemQty(e.target.value)}
              />
              {canViewMoney && (
                <input
                  type="number"
                  min={0}
                  className="pg-input w-24 py-1.5 text-xs tabular-nums"
                  placeholder="Prix DA"
                  aria-label="Prix unitaire DA"
                  value={routeItemPrice}
                  onChange={(e) => setRouteItemPrice(e.target.value)}
                />
              )}
              <button type="button" className="pg-button pg-button-secondary text-xs" onClick={addRouteItem}>
                <Icon name="plus" size={14} /> Article
              </button>
            </div>
            {routeDraft.items.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs" aria-label="Articles de la tournée">
                {routeDraft.items.map((it, i) => (
                  <li key={i} className="flex items-center justify-between gap-2">
                    <span>
                      {it.qty} × {it.productName}
                      {canViewMoney ? ` · ${dinars(it.unitPriceDa, false)}/u` : ""}
                    </span>
                    <button
                      type="button"
                      className="pg-icon-button"
                      aria-label={`Retirer ${it.productName}`}
                      onClick={() =>
                        setRouteDraft((prev) => ({ ...prev, items: prev.items.filter((_, x) => x !== i) }))
                      }
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="pg-button mt-3 text-xs" onClick={saveRoute} data-testid="b2b-save-route">
              Enregistrer la tournée
            </button>
          </details>

          {canViewMoney && routes.length > 0 && (
            <details className="rounded-xl border p-3 pg-a4-sheet" data-testid="b2b-a4-sheet">
              <summary className="cursor-pointer text-sm font-bold">
                <Icon name="print" size={15} /> Feuille de tournée A4 (impression)
              </summary>
              <div className="mt-2">
                <h3 className="text-sm font-extrabold">
                  PâtisGest · Feuilles de tournée B2B — {now}
                </h3>
                <table className="mt-2 text-xs">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="py-1">Client</th>
                      <th>Heure</th>
                      <th>Jours</th>
                      <th className="text-right">Articles</th>
                      <th className="text-right">Net dû</th>
                      <th className="text-right">Chapelure</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routes.map((r) => {
                      const fin = computeB2bRouteFinancials(r.items);
                      return (
                        <tr key={r.id} className="border-b">
                          <td className="py-1">{r.clientName}</td>
                          <td>{r.deliveryTime}</td>
                          <td>{r.activeDays.join("/")}</td>
                          <td className="text-right tabular-nums">
                            {r.items.map((it) => `${it.qty}× ${it.productName}`).join(", ")}
                          </td>
                          <td className="text-right font-semibold tabular-nums">{dinars(fin.netDueDa, false)}</td>
                          <td className="text-right tabular-nums">
                            {fin.chapelureYieldKg > 0 ? `${fin.chapelureYieldKg} kg` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px]">
                  Chapelure estimée à 0,16 kg par baguette retournée (~220 g). Signature chauffeur : _________
                </p>
              </div>
              <button type="button" className="pg-button no-print mt-2 text-xs" onClick={() => window.print()}>
                <Icon name="print" size={14} /> Imprimer la feuille A4
              </button>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function BakersFormulaPanel(): ReactNode {
  const [flourKg, setFlourKg] = useState("10");
  const [hydrationPct, setHydrationPct] = useState("65");
  const [saltPct, setSaltPct] = useState("2");
  const [yeastPct, setYeastPct] = useState("1.5");
  const [levainPct, setLevainPct] = useState("0");
  const [fatOrOilPct, setFatOrOilPct] = useState("0");
  const [patonWeightGrams, setPatonWeightGrams] = useState("250");
  const [bakingLossPct, setBakingLossPct] = useState("12");

  const res = computeBakersFormula({
    flourKg: Number(flourKg) || 0,
    hydrationPct: Number(hydrationPct) || 0,
    saltPct: Number(saltPct) || 0,
    yeastPct: Number(yeastPct) || 0,
    levainPct: Number(levainPct) || 0,
    fatOrOilPct: Number(fatOrOilPct) || 0,
    patonWeightGrams: Number(patonWeightGrams) || 250,
    bakingLossPct: Number(bakingLossPct) || 0,
  });

  const rows: [string, string][] = [
    ["Farine (100 %)", `${res.flourKg} kg`],
    ["Eau", `${res.waterKg} kg`],
    ["Sel", `${res.saltKg} kg`],
    ["Levure", `${res.yeastKg} kg`],
    ...(res.levainKg > 0 ? ([["Levain", `${res.levainKg} kg`]] as [string, string][]) : []),
    ...(res.fatOrOilKg > 0 ? ([["Matière grasse", `${res.fatOrOilKg} kg`]] as [string, string][]) : []),
    ["Pâte totale", `${res.totalDoughKg} kg (${res.totalPercentage} %)`],
    ["Pâtons prévus", `${res.patonsCount} × ${patonWeightGrams} g`],
    ["Reste", `${res.remainderGrams} g`],
    ["Poids cuit estimé", `${res.bakedPieceWeightGrams} g / pièce`],
  ];

  return (
    <div className="mt-2 grid gap-3 sm:grid-cols-2" data-testid="bakers-formula">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="pg-field text-xs">
          Farine (kg)
          <input type="number" min={0.1} step="0.5" className="pg-input py-1.5 text-xs tabular-nums" value={flourKg} onChange={(e) => setFlourKg(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          Hydratation (%)
          <input type="number" min={0} max={120} step="1" className="pg-input py-1.5 text-xs tabular-nums" value={hydrationPct} onChange={(e) => setHydrationPct(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          Sel (%)
          <input type="number" min={0} max={10} step="0.1" className="pg-input py-1.5 text-xs tabular-nums" value={saltPct} onChange={(e) => setSaltPct(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          Levure (%)
          <input type="number" min={0} max={15} step="0.1" className="pg-input py-1.5 text-xs tabular-nums" value={yeastPct} onChange={(e) => setYeastPct(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          Levain (%)
          <input type="number" min={0} max={60} step="1" className="pg-input py-1.5 text-xs tabular-nums" value={levainPct} onChange={(e) => setLevainPct(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          MG (%)
          <input type="number" min={0} max={50} step="1" className="pg-input py-1.5 text-xs tabular-nums" value={fatOrOilPct} onChange={(e) => setFatOrOilPct(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          Poids pâton (g)
          <input type="number" min={20} max={5000} step={10} className="pg-input py-1.5 text-xs tabular-nums" value={patonWeightGrams} onChange={(e) => setPatonWeightGrams(e.target.value)} />
        </label>
        <label className="pg-field text-xs">
          Perte cuisson (%)
          <input type="number" min={0} max={40} step={1} className="pg-input py-1.5 text-xs tabular-nums" value={bakingLossPct} onChange={(e) => setBakingLossPct(e.target.value)} />
        </label>
      </div>
      <table className="text-xs" aria-label="Résultat formule boulanger">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b">
              <td className="py-1 pg-muted">{k}</td>
              <td className="py-1 text-right font-semibold tabular-nums">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}