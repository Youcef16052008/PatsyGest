"use client";

import { useState, useSyncExternalStore } from "react";
import ThermalPrintControls from "./thermal-print-controls";
import { buildEscPosSaleReceipt, buildThermalReceiptLines, type ThermalWidthMm } from "@/lib/suite-pro-dz";
import { type Etablissement } from "@/lib/etablissement";
import { isPaymentMode, PAYMENT_MODE_LABELS, type PaymentMode } from "@/lib/pos-cart";
import {
  DEFAULT_RECEIPT_FOOTER,
  readSoftwareSettingsSnapshot,
  sanitizeSoftwareSettings,
  SOFTWARE_SETTINGS_EVENT,
} from "@/lib/software-settings";
import { whatsappSaleReceiptUrl } from "@/lib/whatsapp";
import { quantite } from "@/lib/workspace-data";
import { useOptionalSuitePro } from "./suite-pro-provider";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";
import { Button, Tabs, buttonClasses } from "./ui";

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
    ? value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u202f|\u00a0/g, " ")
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

export default function SaleTicket({ data, scopeKey }: { data: SaleTicketData; scopeKey?: string }) {
  const { locale, t } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const cur = isAr ? "دج" : "DA";
  const suite = useOptionalSuitePro();
  const [paperMm, setPaperMm] = useState<58 | 80>(80);
  const widthMm: ThermalWidthMm = paperMm === 58 ? 58 : 80;
  const [showFiscal, setShowFiscal] = useState(false);
  const settingsScopeKey = suite?.scopeKey ?? scopeKey ?? data.scopeKey ?? (data.demo ? "demo" : "default");
  const rawSoft = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(SOFTWARE_SETTINGS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(SOFTWARE_SETTINGS_EVENT, cb);
      };
    },
    () => readSoftwareSettingsSnapshot(settingsScopeKey),
    () => "",
  );
  const softSettings = sanitizeSoftwareSettings(rawSoft || null);
  const shopName = data.etablissement?.nom?.trim() || "Boutique";
  const shopAddress = data.etablissement?.adresse?.trim() || "";
  const fiscalParts = [
    data.etablissement?.rc ? `RC: ${data.etablissement.rc}` : "",
    data.etablissement?.nif ? `NIF: ${data.etablissement.nif}` : "",
    data.etablissement?.nis ? `NIS: ${data.etablissement.nis}` : "",
  ].filter(Boolean);
  const hasFiscal = fiscalParts.length > 0;
  const fiscalHeader = showFiscal && hasFiscal ? fiscalParts.join(" · ") : undefined;
  const customHeader = softSettings.receiptHeader;
  const customFooter = softSettings.receiptFooter || DEFAULT_RECEIPT_FOOTER;
  const lines: SaleTicketLine[] =
    data.lines && data.lines.length > 0
      ? data.lines
      : [{ label: data.articleLabel, qty: data.qte, totalTTC: data.totalTTC }];

  const when = new Date(data.at);
  const dateStr = Number.isNaN(when.getTime())
    ? data.at
    : when.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone:"Africa/Algiers" });
  const timeStr = Number.isNaN(when.getTime())
    ? ""
    : when.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone:"Africa/Algiers" });

  const ticketNumber = data.numero?.trim() || `T${String(when.getTime()).slice(-6)}`;
  const totalArticleCount = lines.reduce((sum, l) => sum + (Number.isInteger(l.qty) ? l.qty : 1), 0);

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
    lines: lines.map((l) => ({ label: l.label, qty: l.qty, unit: l.unit, totalDa: l.totalTTC })),
    modePaiement: data.splitDetails ? `${modeLabel} (${data.splitDetails})` : modeLabel,
  });

  return (
    <div className="pg-card pg-card-pad space-y-3">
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
          .sale-ticket[data-paper='80'] {
            width: 80mm;
          }
          .sale-ticket {
            position: static;
            width: ${paperMm}mm;
            max-width: ${paperMm}mm;
            margin: 0;
            padding: 1.5mm 2mm;
            border: 0;
            break-inside: avoid;
            overflow-wrap: anywhere;
            font-size: ${paperMm === 58 ? "10px" : "11px"};
          }
          @page { margin: 4mm; size: ${paperMm}mm auto; }
        }
      `}</style>
      <div className="pg-card-head no-print">
        <h2>{t.ticketTitle}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            variant="segmented"
            idPrefix="ticket-paper"
            ariaLabel="Largeur thermique"
            value={String(paperMm) as "58" | "80"}
            onChange={(v) => setPaperMm(v === "58" ? 58 : 80)}
            tabs={[
              { id: "58", label: "58 mm" },
              { id: "80", label: "80 mm" },
            ]}
          />
          <input
            type="tel"
            value={clientPhone}
            onChange={(e) => setClientPhone(e.target.value)}
            placeholder={t.ticketWhatsAppPlaceholder}
            className="pg-input w-44 text-xs"
            aria-label={t.ticketWhatsAppLabel}
          />
          {waUrl && (
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "primary", size: "sm" })}>
              {t.ticketSendWhatsApp}
            </a>
          )}
          {hasFiscal && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShowFiscal((v) => !v)}
              aria-pressed={showFiscal}
            >
              {showFiscal
                ? isAr
                  ? "إخفاء المعرف الجبائي"
                  : isEn
                    ? "Hide Tax ID"
                    : "Masquer RC/NIF"
                : isAr
                  ? "فاتورة B2B (المعرف الجبائي)"
                  : isEn
                    ? "B2B Invoice (Tax ID)"
                    : "Facture B2B (RC/NIF)"}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="md"
            leadingIcon={<Icon name="print" size={18} />}
            onClick={() => window.print()}
          >
            {t.ticketPrint} ({paperMm} mm)
          </Button>
        </div>
      </div>

      <ThermalPrintControls
        defaultWidthMm={widthMm}
        buildBytes={(widthMm) =>
          buildEscPosSaleReceipt({
            widthMm,
            shopName,
            shopAddress,
            fiscalHeader,
            numero: ticketNumber,
            dateStr,
            timeStr,
            lines: lines.map((l) => ({ label: l.label, qty: l.qty, unit: l.unit, totalDa: l.totalTTC })),
            discountDa: data.discountDa,
            packagingDa: data.packagingDa,
            packagingLabel: data.packagingLabel,
            totalDa: data.totalTTC,
            timbreFiscalDa: data.timbreFiscalDa ?? 0,
            modePaiement: data.splitDetails ? `${modeLabel} (${data.splitDetails})` : modeLabel,
            footer: data.demo ? "DEMONSTRATION - AUCUN PAIEMENT REEL" : customFooter,
          })
        }
        utf8Lines={(widthMm) =>
          buildThermalReceiptLines({
            widthMm,
            shopName,
            shopAddress,
            fiscalHeader,
            numero: ticketNumber,
            dateStr,
            timeStr,
            lines: lines.map((l) => ({ label: l.label, qty: l.qty, unit: l.unit, totalDa: l.totalTTC })),
            discountDa: data.discountDa,
            packagingDa: data.packagingDa,
            packagingLabel: data.packagingLabel,
            totalDa: data.totalTTC,
            modePaiement: data.splitDetails ? `${modeLabel} (${data.splitDetails})` : modeLabel,
            footer: data.demo ? "DEMONSTRATION - AUCUN PAIEMENT REEL" : customFooter,
          })
        }
      />
      <div
        data-paper={paperMm}
        className={`sale-ticket mx-auto ${paperMm === 58 ? "w-[58mm]" : "w-[80mm]"} max-w-full wrap-anywhere border border-dashed border-slate-400 bg-white px-3 py-3.5 font-mono text-[11px] leading-snug text-black text-start`}
      >
        <div className="text-center text-[14px] font-extrabold uppercase tracking-wide">{shopName}</div>
        {customHeader && <div className="mt-0.5 text-center text-[10px] font-semibold">{customHeader}</div>}
        {shopAddress && <div className="mt-0.5 text-center text-[10px] uppercase">{shopAddress}</div>}
        {fiscalHeader && <div className="mt-0.5 text-center text-[10px] font-semibold">{fiscalHeader}</div>}
        {data.demo && <div className="mt-1 text-center text-[10px] font-bold">{t.ticketDemo}</div>}

        <div className="mt-2.5 text-center text-[11px]">
          <div>
            {isAr ? "تذكرة رقم" : isEn ? "Receipt #" : "Ticket Num."} {ticketNumber} · {data.siteLabel || (isAr ? "الصندوق 01" : isEn ? "POS #01" : "Caisse N° 01")}
          </div>
          <div>
            {isAr ? "التاريخ:" : "Date:"} {dateStr} {timeStr ? `${isAr ? "الساعة:" : isEn ? "Time:" : "Heure:"} ${timeStr}` : ""}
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
          {data.packagingDa != null && data.packagingDa > 0 && (
            <div className="flex items-baseline justify-between gap-2 text-[10px]">
              <span className="min-w-0 flex-1">{data.packagingLabel || (isAr ? "التغليف / العلبة" : isEn ? "Packaging / Box" : "Emballage / Boîte")}</span>
              <span className="shrink-0 tabular-nums">+{formatAmount(data.packagingDa)}</span>
            </div>
          )}
          {data.discountDa != null && data.discountDa > 0 && (
            <div className="flex items-baseline justify-between gap-2 text-[10px] font-bold">
              <span className="min-w-0 flex-1">{isAr ? "تخفيض" : isEn ? "Discount / Clearance" : "Remise / Anti-Gaspi"}</span>
              <span className="shrink-0 tabular-nums">-{formatAmount(data.discountDa)}</span>
            </div>
          )}
        </div>

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="flex items-baseline justify-between text-[12px] font-extrabold">
          <span>{t.ticketTotal} {cur}</span>
          <span className="tabular-nums">{formatAmount(data.totalTTC)}</span>
        </div>
        {data.timbreFiscalDa != null && data.timbreFiscalDa > 0 && (
          <>
            <div className="mt-0.5 flex items-baseline justify-between text-[10px]">
              <span>{isAr ? "الطابع الجبائي (نقداً)" : isEn ? "Fiscal stamp (cash)" : "Timbre fiscal (LF 2026 · espèces)"}</span>
              <span className="tabular-nums">+{formatAmount(data.timbreFiscalDa)}</span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between text-[12px] font-extrabold">
              <span>{isAr ? `الصافي للدفع ${cur}` : isEn ? `NET DUE ${cur}` : `NET À PAYER ${cur}`}</span>
              <span className="tabular-nums">
                {formatAmount(Math.round((data.totalTTC + data.timbreFiscalDa) * 100) / 100)}
              </span>
            </div>
          </>
        )}

        <div className="my-2 border-t border-dashed border-slate-500" />

        <div className="flex items-baseline justify-between text-[11px] uppercase">
          <span>{modeLabel}</span>
          <span className="tabular-nums">
            {formatAmount(
              data.timbreFiscalDa != null && data.timbreFiscalDa > 0
                ? Math.round((data.totalTTC + data.timbreFiscalDa) * 100) / 100
                : data.totalTTC,
            )}
          </span>
        </div>
        {data.splitDetails && (
          <div className="mt-0.5 text-[10px] text-center">{data.splitDetails}</div>
        )}

        <div className="mt-2 text-center text-[11px] font-semibold uppercase">
          {totalArticleCount} {isAr ? "صنف" : isEn ? "ITEM(S)" : "ARTICLE(S)"}
        </div>

        <TicketBarcode code={ticketNumber} />

        <div className="mt-1 text-center text-[10px] leading-tight">
          {customFooter}
        </div>
      </div>
    </div>
  );
}
