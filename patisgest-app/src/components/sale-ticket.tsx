"use client";

import { useState } from "react";
import ThermalPrintControls from "./thermal-print-controls";
import { buildEscPosSaleReceipt } from "@/lib/suite-pro-dz";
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

/** Génère un motif de barres 1D déterministe et lisible pour le numéro de ticket. */
function buildBarcodeBars(code: string): number[] {
  const clean = (code || "T000001").toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const bars: number[] = [2, 1, 2, 1, 1, 2]; // start guard
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    const bits = (ch * 31 + i * 17) & 0x3f;
    bars.push(bits & 1 ? 2 : 1);
    bars.push(bits & 2 ? 2 : 1);
    bars.push(bits & 4 ? 3 : 1);
    bars.push(bits & 8 ? 2 : 1);
    bars.push(bits & 16 ? 2 : 1);
    bars.push(bits & 32 ? 1 : 2);
  }
  bars.push(2, 1, 1, 2, 2); // stop guard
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
  const { t } = useLocale();
  const settings = useSoftwareSettings(scopeKey ?? data.scopeKey ?? "demo");
  const shopName = data.etablissement?.nom?.trim() || "Boutique";
  const shopAddress = data.etablissement?.adresse?.trim() || "";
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
    modePaiement: modeLabel,
  });

  const widthMm = settings.defaultPrintWidthMm === 58 ? 58 : 80;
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
        buildBytes={(width) =>
          buildEscPosSaleReceipt({
            widthMm: width,
            shopName,
            shopAddress,
            numero: ticketNumber,
            dateStr,
            timeStr,
            lines: lines.map((l) => ({
              label: l.label,
              qty: l.qty,
              unit: l.unit,
              totalDa: l.totalTTC,
            })),
            totalDa: data.totalTTC,
            modePaiement: modeLabel,
            footer: data.demo ? "DEMONSTRATION - AUCUN PAIEMENT REEL" : footer,
          })
        }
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
        </div>

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="flex items-baseline justify-between text-[12px] font-extrabold">
          <span>{t.ticketTotal} DA</span>
          <span className="tabular-nums">{formatAmount(data.totalTTC)}</span>
        </div>

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="flex items-baseline justify-between text-[11px] uppercase">
          <span>{modeLabel}</span>
          <span className="tabular-nums">{formatAmount(data.totalTTC)}</span>
        </div>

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