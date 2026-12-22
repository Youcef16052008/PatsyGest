"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  buildCakeReminderWhatsAppText,
  buildMonthCalendarGrid,
  CAKE_BRIEF_STORAGE_PREFIX,
  CAKE_BRIEF_EVENT,
  COMMON_CAKE_ALLERGIES,
  EMPTY_STRUCTURED_BRIEF,
  evaluateStandDeposit,
  loadCakeBriefMap,
  saveCakeBrief,
  type StructuredCakeBrief,
} from "@/lib/four-trades-engine";
import {
  createCake,
  moneyToCents,
  type State,
} from "@/lib/patisgest-store";
import { compressImageFileToDataUrl } from "@/lib/pastry-visuals";
import { whatsappOrderUrl } from "@/lib/whatsapp";
import { dinars, jourLocal } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";

type CakeRow = State["cakes"][number];

const MONTHS_FR = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];

/**
 * Cake Shop zéro papier : commandes sur mesure (__custom__), brief structuré
 * (allergènes, 4 photos max compressées), logistique livraison, caution
 * présentoir, calendrier mensuel (vendredi-samedi mis en avant), devis A4
 * zéro-DA et rappels WhatsApp J-2 / J-1.
 * `canViewMoney=false` (Laboratoire) masque tout montant DA.
 */
export default function CakeZeroPaperTools({
  data,
  save,
  notify,
  canViewMoney = true,
  scopeKey = "demo",
  today,
}: {
  /** Omis en mode « outils seulement » (page connectée) : calendrier/caution/rappels hors interface store. */
  data?: State;
  save?: (state: State) => boolean;
  notify?: (message: string) => void;
  canViewMoney?: boolean;
  scopeKey?: string;
  today?: string;
}) {
  const hasStore = Boolean(data && save);
  const { locale } = useLocale();
  const now = today ?? jourLocal();
  const fileRef = useRef<HTMLInputElement>(null);
  const ping = (message: string) => {
    if (notify) notify(message);
  };

  const [openCreate, setOpenCreate] = useState(false);
  const [client, setClient] = useState("");
  const [telephone, setTelephone] = useState("");
  const [eventDate, setEventDate] = useState(now);
  const [portions, setPortions] = useState("20");
  const [price, setPrice] = useState("");
  const [notes, setNotes] = useState("");
  const [brief, setBrief] = useState<StructuredCakeBrief>({ ...EMPTY_STRUCTURED_BRIEF });
  const [photoBusy, setPhotoBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [calendarMonth, setCalendarMonth] = useState(() => {
    const d = new Date(`${now}T12:00:00`);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [quoteCakeId, setQuoteCakeId] = useState<string | undefined>(undefined);
  const [standDraft, setStandDraft] = useState<Record<string, string>>({});

  const briefs = useMemo(() => loadCakeBriefMap(scopeKey), [scopeKey]);

  function updateBrief(patch: Partial<StructuredCakeBrief>) {
    setBrief((prev) => ({ ...prev, ...patch }));
  }

  async function onPhotoFile(file: File | undefined) {
    if (!file) return;
    if (brief.referencePhotos.length >= 4) {
      ping("4 photos de référence maximum par gâteau.");
      return;
    }
    if (!file.type.startsWith("image/")) {
      setCreateError("Choisissez une image (JPEG, PNG, WebP).");
      return;
    }
    setPhotoBusy(true);
    setCreateError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file, 480, 0.78);
      updateBrief({ referencePhotos: [...brief.referencePhotos, compressed].slice(0, 4) });
    } catch {
      setCreateError("Photo illisible : essayez un autre fichier.");
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function toggleAllergy(allergy: string) {
    const has = brief.allergies.includes(allergy);
    updateBrief({
      allergies: has ? brief.allergies.filter((a) => a !== allergy) : [...brief.allergies, allergy],
    });
  }

  function submitCustomCake(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreateError(null);
    if (!data || !save) return;
    try {
      const priceCents = canViewMoney ? moneyToCents(price || "0") : 100;
      const next = createCake(data, {
        client,
        telephone,
        eventDate,
        portions: Number(portions),
        priceCents,
        recipeId: "__custom__",
        productionQty: Math.max(1, Number(portions)),
        notes: [
          notes.trim(),
          brief.inscription.trim() ? `Inscription : ${brief.inscription.trim()}` : "",
          brief.allergies.length > 0 ? `Allergènes : ${brief.allergies.join(", ")}` : "",
          brief.deliveryMode === "delivery"
            ? `Livraison : ${brief.deliveryAddress.trim() || "à préciser"}${brief.deliveryFeeDa > 0 ? ` (frais ${brief.deliveryFeeDa} DA)` : ""}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 500),
        options: [],
      });
      if (!save(next)) {
        setCreateError("Stockage local indisponible : commande non enregistrée.");
        return;
      }
      const createdId = next.cakes[0]?.id;
      if (createdId) saveCakeBrief(scopeKey, createdId, brief);
      ping(
        locale === "ar"
          ? "طلب الكيك علىقياس تم إنشاؤه ✓"
          : locale === "en"
            ? "Custom cake order created ✓"
            : "Commande gâteau sur mesure créée ✓",
      );
      setOpenCreate(false);
      setClient("");
      setTelephone("");
      setPortions("20");
      setPrice("");
      setNotes("");
      setBrief({ ...EMPTY_STRUCTURED_BRIEF });
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Commande invalide.");
    }
  }

  // ---- Calendrier ----
  const calendar = useMemo(
    () =>
      buildMonthCalendarGrid(
        calendarMonth.year,
        calendarMonth.month,
        (data?.cakes ?? []).map((c) => ({
          eventDate: c.eventDate,
          portions: c.portions,
          status: c.status,
        })),
        2,
        80,
      ),
    [calendarMonth, data],
  );
  const monthLabel = `${MONTHS_FR[calendarMonth.month]} ${calendarMonth.year}`;
  function shiftMonth(delta: number) {
    setCalendarMonth((prev) => {
      const d = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
  }

  // ---- Caution présentoir ----
  function setStandStatus(cakeId: string, status: StructuredCakeBrief["standStatus"]) {
    const current = briefs[cakeId] ?? { ...EMPTY_STRUCTURED_BRIEF };
    const updated = { ...current, standStatus: status };
    saveCakeBrief(scopeKey, cakeId, updated);
    ping(
      status === "rendu_rembourse"
        ? "Caution présentoir : matériel rendu, caution remboursée."
        : status === "non_rendu_retenu"
          ? "Caution présentoir : matériel non rendu, caution retenue."
          : "Caution présentoir mise à jour.",
    );
  }

  // ---- Rappels WhatsApp ----
  const reminders = useMemo(() => {
    const out: { cake: CakeRow; kind: "j2_balance" | "j1_pickup"; resteDa: number }[] = [];
    for (const cake of data?.cakes ?? []) {
      if (["livre", "annule"].includes(cake.status)) continue;
      const diffDays = Math.round(
        (new Date(`${cake.eventDate}T12:00:00`).getTime() - new Date(`${now}T12:00:00`).getTime()) / 86_400_000,
      );
      const paidCents = cake.payments.reduce((s, p) => s + p.cents, 0);
      const resteDa = Math.max(0, (cake.priceCents - paidCents) / 100);
      if (diffDays === 2 && resteDa > 0) out.push({ cake, kind: "j2_balance", resteDa });
      else if (diffDays === 1) out.push({ cake, kind: "j1_pickup", resteDa });
    }
    return out;
  }, [data, now]);

  const customCakes = (data?.cakes ?? []).filter((c) => c.recipeId === "__custom__");
  const quoteCake = quoteCakeId ? (data?.cakes ?? []).find((c) => c.id === quoteCakeId) ?? null : null;

  return (
    <div className="pg-stack" data-testid="cake-zero-paper-tools">
      {/* ---- Nouvelle commande sur mesure ---- */}
      <section className="pg-card pg-card-pad pg-stack" aria-label="Commande gâteau sur mesure">
        <div className="pg-card-head">
          <div>
            <p className="pg-kicker">CAKE SHOP · ZÉRO PAPIER</p>
            <h2>
              {locale === "ar"
                ? "كيك علىقياس بدون وصفة مرتبطة"
                : locale === "en"
                  ? "Custom cakes (no linked recipe)"
                  : "Gâteaux sur mesure (sans recette liée)"}
            </h2>
          </div>
          {hasStore && (
            <button
              type="button"
              className="pg-button"
              onClick={() => setOpenCreate((v) => !v)}
              aria-expanded={openCreate}
              data-testid="cake-custom-toggle"
            >
              <Icon name={openCreate ? "close" : "plus"} size={16} />
              {openCreate ? "Fermer" : "Nouveau gâteau sur mesure"}
            </button>
          )}
        </div>

        {hasStore && openCreate && (
          <form onSubmit={submitCustomCake} className="pg-stack" data-testid="cake-custom-form">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="pg-field text-xs">
                Client *
                <input className="pg-input py-1.5 text-xs" required maxLength={100} value={client} onChange={(e) => setClient(e.target.value)} />
              </label>
              <label className="pg-field text-xs">
                Téléphone
                <input className="pg-input py-1.5 text-xs" maxLength={40} value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="0550 00 00 00" />
              </label>
              <label className="pg-field text-xs">
                Date événement *
                <input className="pg-input py-1.5 text-xs" type="date" required min={now} value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
              </label>
              <label className="pg-field text-xs">
                Parts *
                <input className="pg-input py-1.5 text-xs tabular-nums" type="number" min={1} max={10000} required value={portions} onChange={(e) => setPortions(e.target.value)} />
              </label>
              {canViewMoney && (
                <label className="pg-field text-xs">
                  Prix HT total (DA) *
                  <input className="pg-input py-1.5 text-xs tabular-nums" type="number" min={0.01} step="0.01" required value={price} onChange={(e) => setPrice(e.target.value)} />
                </label>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="pg-field text-xs">
                biscuit / éponge
                <input className="pg-input py-1.5 text-xs" value={brief.sponge} onChange={(e) => updateBrief({ sponge: e.target.value })} placeholder="Ex : biscuit chocolat" />
              </label>
              <label className="pg-field text-xs">
                Garniture
                <input className="pg-input py-1.5 text-xs" value={brief.filling} onChange={(e) => updateBrief({ filling: e.target.value })} placeholder="Ex : compote fruits rouges" />
              </label>
              <label className="pg-field text-xs">
                Crème / glaçage
                <input className="pg-input py-1.5 text-xs" value={brief.cream} onChange={(e) => updateBrief({ cream: e.target.value })} placeholder="Ex : crème au beurre vanille" />
              </label>
              <label className="pg-field text-xs">
                Inscription
                <input className="pg-input py-1.5 text-xs" value={brief.inscription} onChange={(e) => updateBrief({ inscription: e.target.value })} placeholder="Ex : Joyeux anniversaire Amina" />
              </label>
              <label className="pg-field text-xs">
                Couleurs thème
                <input className="pg-input py-1.5 text-xs" value={brief.themeColors} onChange={(e) => updateBrief({ themeColors: e.target.value })} placeholder="Ex : or & blanc cassé" />
              </label>
              <label className="pg-field text-xs">
                Notes internes
                <input className="pg-input py-1.5 text-xs" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
            </div>

            <div className="pg-field text-xs">
              <span className="font-semibold">Allergènes à signaler au client</span>
              <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Allergènes">
                {COMMON_CAKE_ALLERGIES.map((allergy) => {
                  const on = brief.allergies.includes(allergy);
                  return (
                    <button
                      key={allergy}
                      type="button"
                      className={`rounded-full border px-2.5 py-1 text-xs font-semibold cursor-pointer ${on ? "border-red-600 bg-red-50 text-red-800" : "border-[var(--pg-line)] text-[var(--pg-muted)]"}`}
                      aria-pressed={on}
                      onClick={() => toggleAllergy(allergy)}
                    >
                      {on ? "⚠ " : ""}{allergy}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pg-field text-xs">
              <span className="font-semibold">Photos de référence (4 max, compressées)</span>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {brief.referencePhotos.map((src, i) => (
                  <span key={i} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={`Référence ${i + 1}`} className="h-16 w-16 rounded-lg object-cover border" />
                    <button
                      type="button"
                      className="pg-icon-button absolute -top-2 -right-2"
                      aria-label={`Retirer la photo ${i + 1}`}
                      onClick={() => updateBrief({ referencePhotos: brief.referencePhotos.filter((_, x) => x !== i) })}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </span>
                ))}
                {brief.referencePhotos.length < 4 && (
                  <button
                    type="button"
                    className="pg-button pg-button-secondary text-xs"
                    disabled={photoBusy}
                    onClick={() => fileRef.current?.click()}
                  >
                    {photoBusy ? "…" : "+ Photo"}
                  </button>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => onPhotoFile(e.target.files?.[0])}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="pg-field text-xs">
                <span className="font-semibold">Logistique</span>
                <div className="mt-1 flex items-center gap-2">
                  <select
                    className="pg-input py-1.5 text-xs flex-1"
                    aria-label="Mode de remise"
                    value={brief.deliveryMode}
                    onChange={(e) => updateBrief({ deliveryMode: e.target.value as StructuredCakeBrief["deliveryMode"] })}
                  >
                    <option value="pickup">Retrait en boutique</option>
                    <option value="delivery">Livraison</option>
                  </select>
                  {canViewMoney && (
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className="pg-input w-28 py-1.5 text-xs tabular-nums"
                      placeholder="Frais DA"
                      aria-label="Frais de livraison"
                      value={brief.deliveryFeeDa || ""}
                      onChange={(e) => updateBrief({ deliveryFeeDa: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  )}
                </div>
                {brief.deliveryMode === "delivery" && (
                  <div className="mt-1 grid gap-1">
                    <input
                      className="pg-input py-1.5 text-xs"
                      placeholder="Adresse de livraison"
                      aria-label="Adresse de livraison"
                      value={brief.deliveryAddress}
                      onChange={(e) => updateBrief({ deliveryAddress: e.target.value })}
                    />
                    <div className="grid grid-cols-2 gap-1">
                      <input
                        className="pg-input py-1.5 text-xs"
                        placeholder="Livreur"
                        aria-label="Nom livreur"
                        value={brief.driverName}
                        onChange={(e) => updateBrief({ driverName: e.target.value })}
                      />
                      <input
                        className="pg-input py-1.5 text-xs"
                        placeholder="Tél livreur"
                        aria-label="Téléphone livreur"
                        value={brief.driverPhone}
                        onChange={(e) => updateBrief({ driverPhone: e.target.value })}
                      />
                    </div>
                    <input
                      className="pg-input py-1.5 text-xs"
                      placeholder="Checklist transport (ex : glace sèche, calage)"
                      aria-label="Checklist transport"
                      value={brief.transportChecklist}
                      onChange={(e) => updateBrief({ transportChecklist: e.target.value })}
                    />
                  </div>
                )}
              </div>

              {canViewMoney && (
                <div className="pg-field text-xs">
                  <span className="font-semibold">Caution présentoir (stand)</span>
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className="pg-input py-1.5 text-xs tabular-nums"
                      placeholder="Caution DA"
                      aria-label="Caution présentoir"
                      value={brief.standDepositDa || ""}
                      onChange={(e) => updateBrief({ standDepositDa: Math.max(0, Number(e.target.value) || 0) })}
                    />
                    <input
                      type="date"
                      className="pg-input py-1.5 text-xs"
                      aria-label="Date limite de restitution"
                      value={brief.standDueDate}
                      onChange={(e) => updateBrief({ standDueDate: e.target.value })}
                    />
                  </div>
                  <input
                    className="pg-input mt-1 py-1.5 text-xs"
                    placeholder="Description du matériel prêté"
                    aria-label="Description présentoir"
                    value={brief.standDescription}
                    onChange={(e) => updateBrief({ standDescription: e.target.value })}
                  />
                </div>
              )}
            </div>

            {createError && (
              <p role="alert" className="pg-quantity-warning text-xs">
                <Icon name="alert" size={15} /> {createError}
              </p>
            )}
            <button type="submit" className="pg-button" data-testid="cake-custom-submit">
              Créer la commande sur mesure
            </button>
          </form>
        )}
      </section>

      {/* ---- Calendrier mensuel ---- */}
      <section className="pg-card pg-card-pad pg-stack" aria-label="Calendrier des gâteaux" data-testid="cake-calendar">
        <div className="pg-card-head">
          <div>
            <h2>{monthLabel}</h2>
            <p className="pg-help">
              {locale === "ar"
                ? "الجمعة والسبت مميزان (ازدواج الأعراس). الأيام الممتلئة بلون مختلف."
                : locale === "en"
                  ? "Friday & Saturday highlighted (wedding rush). Full days are flagged."
                  : "Vendredi & samedi mis en avant (rush mariages). Journée pleine signalée."}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" className="pg-icon-button" aria-label="Mois précédent" onClick={() => shiftMonth(-1)}>
              <span className="inline-block rotate-90"><Icon name="chevron" size={16} /></span>
            </button>
            <button type="button" className="pg-icon-button" aria-label="Mois suivant" onClick={() => shiftMonth(1)}>
              <span className="inline-block -rotate-90"><Icon name="chevron" size={16} /></span>
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold pg-muted" aria-hidden>
          {["Dim","Lun","Mar","Mer","Jeu","Ven","Sam"].map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1" role="grid" aria-label={`Calendrier ${monthLabel}`}>
          {calendar.map((cell) => (
            <div
              key={cell.isoDate}
              role="gridcell"
              className={`min-h-16 rounded-lg border p-1 text-start text-xs ${
                !cell.inCurrentMonth
                  ? "opacity-40 border-[var(--pg-line)]"
                  : cell.isFull
                    ? "border-red-500 bg-red-50"
                    : cell.isWeekend
                      ? "border-[var(--pg-accent)] bg-[var(--pg-tint)]"
                      : "border-[var(--pg-line)]"
              }`}
              title={cell.ordersCount > 0 ? `${cell.ordersCount} commande(s) · ${cell.totalPortions} parts` : cell.isoDate}
            >
              <span className={`block font-bold tabular-nums ${cell.isWeekend ? "text-[var(--pg-accent)]" : ""}`}>
                {cell.dayNumber}
              </span>
              {cell.ordersCount > 0 && (
                <span className="block font-semibold tabular-nums">
                  {cell.ordersCount} cmd · {cell.totalPortions}p
                </span>
              )}
              {cell.isFull && <span className="block text-[10px] font-bold text-red-700">PLEIN</span>}
            </div>
          ))}
        </div>
        {customCakes.length > 0 && (
          <ul className="space-y-1 text-xs" aria-label="Commandes sur mesure récentes">
            {customCakes.slice(-5).reverse().map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1">
                <span>
                  <b>{c.numero}</b> · {c.client} · {c.eventDate} · {c.portions} parts
                  {c.recipeId === "__custom__" ? " · sur mesure" : ""}
                </span>
                <span className="flex items-center gap-2">
                  {canViewMoney && (
                    <button type="button" className="pg-text-link text-xs" onClick={() => setQuoteCakeId(c.id)}>
                      Devis A4
                    </button>
                  )}
                  {(() => {
                    const wa = whatsappOrderUrl({ phone: c.telephone, client: c.client, numero: c.numero, eventDate: c.eventDate, parts: c.portions, resteDa: 0 });
                    return wa ? (
                      <a className="pg-text-link text-xs" href={wa} target="_blank" rel="noopener noreferrer">
                        WhatsApp
                      </a>
                    ) : null;
                  })()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---- Devis A4 zéro-DA ---- */}
      {quoteCake && canViewMoney && (
        <section className="pg-card pg-card-pad pg-a4-sheet" aria-label="Devis gâteau A4" data-testid="cake-quote-a4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold">PâtisGest · Devis gâteau sur mesure</h2>
              <p className="text-xs">
                Réf. {quoteCake.numero} · Client : {quoteCake.client}
                {quoteCake.telephone ? ` · ${quoteCake.telephone}` : ""}
              </p>
              <p className="text-xs">
                Événement : {quoteCake.eventDate} · {quoteCake.portions} parts
              </p>
            </div>
            <button type="button" className="pg-button no-print text-xs" onClick={() => setQuoteCakeId(undefined)}>
              <Icon name="close" size={14} /> Fermer
            </button>
          </div>
          {(() => {
            const b = briefs[quoteCake.id];
            return (
              <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-bold">Détails du gâteau</p>
                  <p>Éponge : {b?.sponge || "—"}</p>
                  <p>Garniture : {b?.filling || "—"}</p>
                  <p>Crème : {b?.cream || "—"}</p>
                  <p>Inscription : {b?.inscription || "—"}</p>
                  <p>Couleurs : {b?.themeColors || "—"}</p>
                  {b && b.allergies.length > 0 && (
                    <p className="font-bold text-red-800">⚠ Allergènes : {b.allergies.join(", ")}</p>
                  )}
                </div>
                <div>
                  <p className="font-bold">Remise</p>
                  <p>{b?.deliveryMode === "delivery" ? `Livraison · ${b.deliveryAddress || "adresse à préciser"}` : "Retrait en boutique"}</p>
                  {b?.deliveryMode === "delivery" && b.driverName && <p>Livreur : {b.driverName}{b.driverPhone ? ` · ${b.driverPhone}` : ""}</p>}
                  {b?.transportChecklist && <p>Transport : {b.transportChecklist}</p>}
                  {b && b.standDepositDa > 0 && (
                    <p>
                      Caution présentoir : {dinars(b.standDepositDa, false)}
                      {b.standDueDate ? ` · à restituer avant le ${b.standDueDate}` : ""} ({b.standStatus})
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
          {briefs[quoteCake.id]?.referencePhotos && briefs[quoteCake.id].referencePhotos.length > 0 && (
            <div className="mt-2 flex gap-2">
              {briefs[quoteCake.id].referencePhotos.slice(0, 4).map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={src} alt={`Référence ${i + 1}`} className="h-20 w-20 rounded object-cover border" />
              ))}
            </div>
          )}
          <p className="mt-3 text-xs">
            Montant : <strong className="tabular-nums">{dinars(quoteCake.priceCents / 100, false)}</strong>
            {(() => {
              const paid = quoteCake.payments.reduce((s, p) => s + p.cents, 0);
              return paid > 0 ? ` · Acompte ${dinars(paid / 100, false)} · Reste ${dinars((quoteCake.priceCents - paid) / 100, false)}` : "";
            })()}
          </p>
          <p className="mt-2 text-[11px]">
            Bon pour accord — signature client : _________ · Devis valable 15 jours. Aucun prix n’est engageant tant que la commande n’est pas confirmée.
          </p>
          <button type="button" className="pg-button no-print mt-2 text-xs" onClick={() => window.print()}>
            <Icon name="print" size={14} /> Imprimer / PDF (natif)
          </button>
        </section>
      )}

      {/* ---- Caution présentoir (suivi) ---- */}
      {canViewMoney && customCakes.length > 0 && (
        <section className="pg-card pg-card-pad pg-stack" aria-label="Caution présentoir" data-testid="cake-stand-deposits">
          <h2>Caution présentoir (stand)</h2>
          <ul className="space-y-2 text-xs" aria-label="Cakes avec caution">
            {customCakes.map((c) => {
              const b = briefs[c.id];
              if (!b || b.standDepositDa <= 0) return null;
              const state = evaluateStandDeposit(b, now);
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <span>
                    <b>{c.numero}</b> · {c.client} · {dinars(b.standDepositDa, false)}
                    {b.standDueDate ? ` · échéance ${b.standDueDate}` : ""}
                    {state.overdue ? (
                      <strong className="text-red-700"> · en retard de {state.daysOverdue} j</strong>
                    ) : state.active ? (
                      <span className="pg-muted"> · en cours</span>
                    ) : null}
                  </span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      className="pg-button pg-button-secondary text-xs"
                      onClick={() => setStandStatus(c.id, "rendu_rembourse")}
                      disabled={b.standStatus === "rendu_rembourse"}
                    >
                      Rendu &amp; remboursé
                    </button>
                    <button
                      type="button"
                      className="pg-button pg-button-secondary text-xs"
                      onClick={() => setStandStatus(c.id, "non_rendu_retenu")}
                      disabled={b.standStatus === "non_rendu_retenu"}
                    >
                      Non rendu (retenu)
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ---- Rappels WhatsApp J-2 / J-1 ---- */}
      {reminders.length > 0 && (
        <section className="pg-card pg-card-pad pg-stack" aria-label="Rappels WhatsApp" data-testid="cake-reminders">
          <h2>
            Rappels WhatsApp J-2 / J-1 · {reminders.length} à envoyer
          </h2>
          <ul className="space-y-2 text-xs" aria-label="Rappels à envoyer">
            {reminders.map(({ cake, kind, resteDa }) => {
              const b = briefs[cake.id];
              const text = buildCakeReminderWhatsAppText({
                kind,
                lang: locale === "ar" ? "ar" : locale === "en" ? "en" : "fr",
                client: cake.client,
                numero: cake.numero,
                eventDate: cake.eventDate,
                resteDa,
                deliveryMode: b?.deliveryMode,
              });
              const phone = cake.telephone.replace(/\D/g, "");
              const waPhone = phone.startsWith("213") ? phone : phone.startsWith("0") ? `213${phone.slice(1)}` : phone;
              return (
                <li key={`${cake.id}-${kind}`} className="border-t pt-2">
                  <p className="font-bold">
                    {kind === "j2_balance" ? "J-2 · solde à confirmer" : "J-1 · retrait / livraison"} — {cake.client} ({cake.numero})
                  </p>
                  <p className="pg-muted">{text}</p>
                  <a
                    className="pg-text-link"
                    href={`https://wa.me/${waPhone}?text=${encodeURIComponent(text)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Ouvrir WhatsApp →
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}