"use client";

import { useState } from "react";
import ThermalPrintControls from "./thermal-print-controls";
import { buildEscPosSaleReceipt, buildThermalReceiptLines } from "@/lib/suite-pro-dz";
import { type Etablissement } from "@/lib/etablissement";
import { isPaymentMode, PAYMENT_MODE_LABELS, type PaymentMode } from "@/lib/pos-cart";
import { whatsappSaleReceiptUrl } from "@/lib/whatsapp";
import { quantite } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";
import { useSoftwareSettings } from "@/lib/use-software-settings";
import { DEFAULT_RECEIPT_FOOTER } from "@/lib/software-settings";

export type SaleTicketLine = {
  label: string;
  qty: number;
  unit?: string;
  unitTTC?: number;
  totalTTC?: number;
};

/**
 * Ticket de caisse thermique 80 mm (style algérien authentique) :
 * nom de la boutique, numéro de ticket, date/heure, articles, total TTC DA,
 * mode de règlement, nombre d'articles et code-barres long — sans NIF/NIS/RC.
 *
 * Les préférences du logiciel (en-tête, pied de ticket, largeur 58/80 mm) sont
 * appliquées sans changer les données fiscales de la vente.
 */
export type SaleTicketData = {
  numero?: string;
  articleLabel: string;
  siteLabel: string;
  qte: number;
  lines?: SaleTicketLine[];
  modePaiement?: PaymentMode | string | null;
  totalHT: number;
  totalTTC: number;
  timbreFiscalDa?: number;
  discountDa?: number;
  packagingDa?: number;
  packagingLabel?: string;
  splitDetails?: string;
  lots: string[];
  at: string;
  demo?: boolean;
  etablissement?: Etablissement | null;
  scopeKey?: string;
};

function formatAmount(value: number): string {
  return Number.isFinite(value)
    ? value
        .toLocaleString("fr-FR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
        .replace(/\u202f|\u00a0/g, " ")
    : "0.00";
}

/** Table d'encodage Code 39 (norme 1D scannable par toutes les douchettes USB/Bluetooth). */
const CODE39_TABLE: Record<string, string> = {
  "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn", "4": "nnnwwnnnw",
  "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw", "8": "wnnwnnwnn", "9": "nnwwnnwnn",
  A: "wnnnnwnnw", B: "nnwnnwnnw", C: "wnwnnwnnn", D: "nnnnwwnnw", E: "wnnnwwnnn",
  F: "nnwnwwnnn", G: "nnnnnwwnw", H: "wnnnnwwnn", I: "nnwnnwwnn", J: "nnnnwwwnn",
  K: "wnnnnnnww", L: "nnwnnnnww", M: "wnwnnnnwn", N: "nnnnwnnww", O: "wnnnwnnwn",
  P: "nnwnwnnwn", Q: "nnnnnnwww", R: "wnnnnnwwn", S: "nnwnnnwwn", T: "nnnnwnwwn",
  U: "wwnnnnnnw", V: "nwwnnnnnw", W: "wwwnnnnnn", X: "nwnnwnnnw", Y: "wwnnwnnnn",
  Z: "nwwnwnnnn", "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "$": "nwnwnwnnn",
  "/": "nwnwnnnwn", "+": "nwnnnwnwn", "%": "nnnwnwnwn", "*": "nwnnwnwnn",
};

/** Encode un numéro de ticket en véritable Code 39 (*DATA*) lisible par douchette. */
export function buildBarcodeBars(code: string): number[] {
  const clean = (code || "T000001").toUpperCase().replace(/[^A-Z0-9\-. $/+%]/g, "").slice(0, 20);
  const full = `*${clean || "T000001"}*`;
  const bars: number[] = [];
  for (let i = 0; i < full.length; i++) {
    const pattern = CODE39_TABLE[full[i]] ?? CODE39_TABLE["-"];
    for (let j = 0; j < pattern.length; j++) {
      bars.push(pattern[j] === "w" ? 3 : 1);
    }
    if (i < full.length - 1) bars.push(1); // inter-character narrow space
  }
  return bars;
}

function TicketBarcode({ code }: { code: string }) {
  const bars = buildBarcodeBars(code);
  const totalUnits = bars.reduce((s, w) => s + w, 0);
  const rects: { x: number; w: number }[] = [];
  let cursor = 0;
  for (let i = 0; i < bars.length; i++) {
    const w = bars[i];
    if (i % 2 === 0) rects.push({ x: cursor, w });
    cursor += w;
  }
  return (
    <div className="my-2 flex flex-col items-center">
      <svg
        viewBox={`0 0 ${totalUnits} 36`}
        className="h-10 w-[88%]"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Code-barres ticket ${code}`}
      >
        {rects.map((r, i) => (
          <rect key={i} x={r.x} y={0} width={r.w} height={36} fill="#000" />
        ))}
      </svg>
    </div>
  );
}

export default function SaleTicket({
  data,
  scopeKey,
}: {
  data: SaleTicketData;
  scopeKey?: string;
}) {
  const { t, locale } = useLocale();
  const isAr = locale === "ar";
  const [showFiscal, setShowFiscal] = useState(false);
  const [paperOverride, setPaperOverride] = useState<58 | 80 | null>(null);
  const settings = useSoftwareSettings(scopeKey ?? data.scopeKey ?? "demo");
  const shopName = data.etablissement?.nom?.trim() || "Boutique";
  const shopAddress = data.etablissement?.adresse?.trim() || "";
  const fiscalParts = [data.etablissement?.rc ? `RC: ${data.etablissement.rc}` : "", data.etablissement?.nif ? `NIF: ${data.etablissement.nif}` : "", data.etablissement?.nis ? `NIS: ${data.etablissement.nis}` : ""].filter(Boolean);
  const fiscalHeader = showFiscal && fiscalParts.length ? fiscalParts.join(" · ") : undefined;
  const lines: SaleTicketLine[] =
    data.lines && data.lines.length > 0
      ? data.lines
      : [{ label: data.articleLabel, qty: data.qte, totalTTC: data.totalTTC }];

  const when = new Date(data.at);
  const dateStr = Number.isNaN(when.getTime())
    ? data.at
    : when.toLocaleDateString("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "Africa/Algiers",
      });
  const timeStr = Number.isNaN(when.getTime())
    ? ""
    : when.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Africa/Algiers",
      });

  const ticketNumber = data.numero?.trim() || `T${String(when.getTime()).slice(-6)}`;
  const totalArticleCount = lines.reduce(
    (sum, l) => sum + (Number.isInteger(l.qty) ? l.qty : 1),
    0,
  );

  const modeLabel = isPaymentMode(data.modePaiement)
    ? PAYMENT_MODE_LABELS[data.modePaiement]
    : typeof data.modePaiement === "string" && data.modePaiement.trim()
      ? data.modePaiement
      : "Espèces";

  const [clientPhone, setClientPhone] = useState("");
  const waUrl = whatsappSaleReceiptUrl({
    phone: clientPhone,
    shop: shopName,
    numero: ticketNumber,
    totalDa: data.totalTTC,
    lines: lines.map((l) => ({
      label: l.label,
      qty: l.qty,
      unit: l.unit,
      totalDa: l.totalTTC,
    })),
    modePaiement: data.splitDetails ? `${modeLabel} (${data.splitDetails})` : modeLabel,
  });

  const widthMm = paperOverride ?? (settings.defaultPrintWidthMm === 58 ? 58 : 80);
  const header = settings.receiptHeader.trim();
  const footer = settings.receiptFooter.trim() || DEFAULT_RECEIPT_FOOTER;

  return (
    <div className="pg-card pg-card-pad space-y-3" data-ticket-width={widthMm}>
      <style>{`
        @media print {
          body:has(.sale-ticket) > :not(.sale-ticket, :has(.sale-ticket)),
          body :has(.sale-ticket) > :not(.sale-ticket, :has(.sale-ticket)),
          .sale-ticket .no-print { display: none !important; }

          body:has(.sale-ticket), body :has(.sale-ticket) {
            display: block;
            min-height: 0;
            height: auto;
            max-width: none;
            margin: 0;
            padding: 0;
            border: 0;
            background: white;
          }
          .sale-ticket {
            position: static;
            width: 80mm;
            max-width: 100%;
            margin: 0;
            padding: 0;
            border: 0;
            break-inside: avoid;
            overflow-wrap: anywhere;
          }
          ${widthMm === 58 ? ".sale-ticket { width: 58mm; }" : ""}
          @page { margin: 4mm; }
        }
      `}</style>
      <div className="pg-card-head no-print">
        <h2>{t.ticketTitle}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1" aria-label="Largeur du ticket">{([58,80] as const).map(mm=><button key={mm} type="button" onClick={()=>setPaperOverride(mm)} aria-pressed={widthMm===mm} className={widthMm===mm ? "pg-button text-xs" : "pg-button pg-button-secondary text-xs"}>{mm} mm</button>)}</div>
          {fiscalParts.length>0 && <button type="button" className="pg-button pg-button-secondary text-xs" aria-pressed={showFiscal} onClick={()=>setShowFiscal(v=>!v)}>{showFiscal ? "Masquer RC/NIF" : "Facture B2B (RC/NIF)"}</button>}
          <input
            type="tel"
            value={clientPhone}
            onChange={(e) => setClientPhone(e.target.value)}
            placeholder={t.ticketWhatsAppPlaceholder}
            className="pg-input w-44 text-xs"
            style={{ width: "11rem" }}
            aria-label={t.ticketWhatsAppLabel}
          />
          {waUrl && (
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className="pg-button text-xs">
              {t.ticketSendWhatsApp}
            </a>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="pg-button pg-button-secondary"
          >
            <Icon name="print" size={18} /> {t.ticketPrint}
          </button>
        </div>
      </div>

      <ThermalPrintControls
        defaultWidthMm={widthMm}
        buildBytes={(width) => {
          const params = {
            widthMm: width,
            shopName,
            shopAddress,
            fiscalHeader,
            numero: ticketNumber,
            dateStr,
            timeStr,
            lines: lines.map((l) => ({
              label: l.label,
              qty: l.qty,
              unit: l.unit,
              totalDa: l.totalTTC,
            })),
            discountDa: data.discountDa,
            packagingDa: data.packagingDa,
            packagingLabel: data.packagingLabel,
            timbreFiscalDa: data.timbreFiscalDa,
            totalDa: data.totalTTC,
            modePaiement: data.splitDetails ? `${modeLabel} (${data.splitDetails})` : modeLabel,
            footer: data.demo ? "DEMONSTRATION - AUCUN PAIEMENT REEL" : footer,
          };
          return buildEscPosSaleReceipt(params);
        }}
        utf8Lines={width=>buildThermalReceiptLines({widthMm:width,shopName,shopAddress,fiscalHeader,numero:ticketNumber,dateStr,timeStr,lines:lines.map(l=>({label:l.label,qty:l.qty,unit:l.unit,totalDa:l.totalTTC})),discountDa:data.discountDa,packagingDa:data.packagingDa,packagingLabel:data.packagingLabel,timbreFiscalDa:data.timbreFiscalDa,totalDa:data.totalTTC,modePaiement:data.splitDetails ? `${modeLabel} (${data.splitDetails})` : modeLabel,footer:data.demo ? "DEMONSTRATION - AUCUN PAIEMENT REEL" : footer})}
      />
      <div
        className="sale-ticket mx-auto w-[80mm] max-w-full wrap-anywhere border border-dashed border-slate-400 bg-white px-3.5 py-4 font-mono text-[11px] leading-snug text-black"
        style={widthMm === 58 ? { width: "58mm" } : undefined}
      >
        <div className="text-center text-[14px] font-extrabold uppercase tracking-wide">
          {shopName}
        </div>
        {shopAddress && (
          <div className="mt-0.5 text-center text-[10px] uppercase">{shopAddress}</div>
        )}
        {fiscalHeader && <div className="mt-0.5 text-center text-[10px] font-semibold">{fiscalHeader}</div>}
        {header && <div className="mt-1 text-center text-[10px] font-semibold">{header}</div>}
        {data.demo && <div className="mt-1 text-center text-[10px] font-bold">{t.ticketDemo}</div>}

        <div className="mt-2.5 text-center text-[11px]">
          <div>
            Ticket Num. {ticketNumber} · {data.siteLabel || "Caisse N° 01"}
          </div>
          <div>
            Date: {dateStr} {timeStr ? `Heure: ${timeStr}` : ""}
          </div>
        </div>

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="space-y-1">
          {lines.map((l, idx) => (
            <div key={idx} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 flex-1">
                <span className="font-bold">{quantite(l.qty, l.unit)}</span> {l.label}
              </span>
              <span className="shrink-0 tabular-nums">
                {l.totalTTC != null ? formatAmount(l.totalTTC) : ""}
              </span>
            </div>
          ))}
          {data.packagingDa != null && data.packagingDa>0 && <div className="flex items-baseline justify-between gap-2 text-[10px]"><span>{data.packagingLabel || (isAr ? "التغليف / العلبة" : "Emballage / Boîte")}</span><span>+{formatAmount(data.packagingDa)}</span></div>}
          {data.discountDa != null && data.discountDa>0 && <div className="flex items-baseline justify-between gap-2 text-[10px] font-bold"><span>{isAr ? "تخفيض" : "Remise / Anti-Gaspi"}</span><span>-{formatAmount(data.discountDa)}</span></div>}
        </div>

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="flex items-baseline justify-between text-[12px] font-extrabold">
          <span>{t.ticketTotal} DA</span>
          <span className="tabular-nums">{formatAmount(data.totalTTC)}</span>
        </div>
        {data.timbreFiscalDa != null && data.timbreFiscalDa>0 && <><div className="mt-0.5 flex items-baseline justify-between text-[10px]"><span>{isAr ? "الطابع الجبائي (نقداً)" : "Timbre fiscal (LF 2026 · espèces)"}</span><span>+{formatAmount(data.timbreFiscalDa)}</span></div><div className="mt-0.5 flex items-baseline justify-between text-[12px] font-extrabold"><span>{isAr ? "الصافي للدفع دج" : "NET À PAYER DA"}</span><span>{formatAmount(Math.round((data.totalTTC+data.timbreFiscalDa)*100)/100)}</span></div></>}

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="flex items-baseline justify-between text-[11px] uppercase">
          <span>{modeLabel}</span>
          <span className="tabular-nums">{formatAmount(Math.round((data.totalTTC+(data.timbreFiscalDa ?? 0))*100)/100)}</span>
        </div>
        {data.splitDetails && <div className="mt-0.5 text-center text-[10px]">{data.splitDetails}</div>}

        <div className="mt-2 text-center text-[11px] font-semibold uppercase">
          {totalArticleCount} ARTICLE(S)
        </div>

        <TicketBarcode code={ticketNumber} />

        <div className="mt-1 whitespace-pre-line text-center text-[10px] leading-tight">
          {footer}
        </div>
      </div>
    </div>
  );
}