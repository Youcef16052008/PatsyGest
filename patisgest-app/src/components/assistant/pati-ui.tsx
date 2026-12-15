"use client";

import type {
  AssistantActionPreview,
  AssistantConfirmPayload,
  AssistantDetailRow,
  AssistantExecutionResult,
  AssistantKpiTone,
  AssistantResponse,
} from "@/lib/assistant/types";

export type StoredMessage =
  | {
      id: string;
      role: "user";
      text: string;
      at: string;
    }
  | {
      id: string;
      role: "assistant";
      response: AssistantResponse;
      at: string;
      actionState?: "pending" | "confirmed" | "cancelled" | "error";
      actionResult?: AssistantExecutionResult;
      feedback?: "up" | "down" | null;
    };

export interface FeedbackCounters {
  up: number;
  down: number;
}

export const QUICK_CHIPS_FR = [
  { label: "Brief du matin", query: "Brief du matin" },
  { label: "Bilan d'hier", query: "C'était comment hier ?" },
  { label: "Liste grossiste", query: "Liste de courses grossiste" },
  { label: "Écarts & coulage", query: "Y a-t-il des écarts de caisse ?" },
  { label: "Alertes & DLC", query: "Quelles sont les alertes urgentes ?" },
  { label: "Crédits", query: "Qui nous doit de l'argent ?" },
  { label: "Gâteaux", query: "Commandes de gâteaux" },
  { label: "Produits à perte", query: "Quels produits sont à perte ?" },
];

export const QUICK_CHIPS_AR = [
  { label: "ملخص الصباح", query: "ملخص الصباح" },
  { label: "مبيعات الأمس", query: "شحال بعنا البارح" },
  { label: "قائمة المشتريات", query: "قائمة المشتريات للجملة" },
  { label: "فوارق الصندوق", query: "مراقبة فوارق الصندوق" },
  { label: "تنبيهات المخزون", query: "تنبيهات المخزون والصلاحية" },
  { label: "الديون", query: "شكون يسالنا الكريدي" },
  { label: "طلبيات الكيك", query: "طلبيات الكيك القادمة" },
  { label: "الربحية", query: "ما هي المنتجات الأقل ربحية" },
];

export const QUICK_CHIPS_EN = [
  { label: "Morning brief", query: "Brief du matin" },
  { label: "Yesterday recap", query: "C'était comment hier ?" },
  { label: "Supplier list", query: "Liste de courses grossiste" },
  { label: "Cash variance", query: "Y a-t-il des écarts de caisse ?" },
  { label: "Alerts & expiry", query: "Quelles sont les alertes urgentes ?" },
  { label: "Open credits", query: "Qui nous doit de l'argent ?" },
  { label: "Cake orders", query: "Commandes de gâteaux" },
  { label: "Loss products", query: "Quels produits sont à perte ?" },
];

export function toneColorStyle(tone?: AssistantKpiTone): { color: string } {
  if (tone === "danger") return { color: "var(--pg-bad-ink)" };
  if (tone === "warning") return { color: "var(--pg-warn-ink)" };
  if (tone === "success") return { color: "var(--pg-ok-ink)" };
  return { color: "var(--pg-ink)" };
}

export function toneBoxStyle(tone?: AssistantKpiTone): {
  background: string;
  borderColor: string;
  color: string;
} {
  if (tone === "danger") {
    return {
      background: "var(--pg-bad-bg)",
      borderColor: "var(--pg-bad-line)",
      color: "var(--pg-bad-ink)",
    };
  }
  if (tone === "warning") {
    return {
      background: "var(--pg-warn-bg)",
      borderColor: "var(--pg-warn-line)",
      color: "var(--pg-warn-ink)",
    };
  }
  if (tone === "success") {
    return {
      background: "var(--pg-ok-bg)",
      borderColor: "var(--pg-ok-line)",
      color: "var(--pg-ok-ink)",
    };
  }
  return {
    background: "var(--pg-surface)",
    borderColor: "var(--pg-line)",
    color: "var(--pg-ink)",
  };
}

export function MoneyText({ value, className = "" }: { value: string; className?: string }) {
  return (
    <span
      dir="ltr"
      className={`tabular-nums inline-block ${className}`}
      style={{ unicodeBidi: "isolate" }}
    >
      {value}
    </span>
  );
}

export function buildConfirmPayload(preview: AssistantActionPreview): AssistantConfirmPayload {
  return {
    kind: preview.kind,
    idempotencyKey: preview.idempotencyKey,
    articleId: preview.articleId,
    recipeId: preview.recipeId,
    recipeVersionId: preview.recipeVersionId,
    siteId: preview.siteId,
    qty: preview.qty,
    unitPriceDa: preview.unitPriceDa,
    date: preview.date,
    creditId: preview.creditId,
    amountDa: preview.amountDa,
  };
}

export function DetailRowItem({
  row,
  isAr,
  isEn = false,
  onSubmitQuery,
  hideWhatsapp = false,
}: {
  row: AssistantDetailRow;
  isAr: boolean;
  isEn?: boolean;
  onSubmitQuery: (query: string) => void;
  /** Vrai quand le même lien WhatsApp est déjà affiché ailleurs dans la carte. */
  hideWhatsapp?: boolean;
}) {
  return (
    <div
      className="flex items-start justify-between gap-2.5 border-b py-2 last:border-b-0"
      style={{ borderColor: "var(--pg-line)" }}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold leading-snug" style={{ color: "var(--pg-ink)" }}>
          {row.title}
        </div>
        {row.subtitle && (
          <div className="mt-0.5 text-[11.5px] leading-snug" style={{ color: "var(--pg-muted)" }}>
            {row.subtitle}
          </div>
        )}
        {((row.whatsappHref && !hideWhatsapp) || row.prefillCommand) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {row.whatsappHref && !hideWhatsapp && (
              <a
                href={row.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
                style={{
                  background: "var(--pg-ok-bg)",
                  borderColor: "var(--pg-ok-line)",
                  color: "var(--pg-ok-ink)",
                }}
              >
                {row.whatsappLabel || "WhatsApp"}
              </a>
            )}
            {row.prefillCommand && (
              <button
                type="button"
                onClick={() => onSubmitQuery(row.prefillCommand!)}
                className="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
                style={{
                  background: "var(--pg-tint)",
                  borderColor: "var(--pg-tint-border)",
                  color: "var(--pg-accent)",
                }}
              >
                {row.prefillLabel || (isAr ? "تجهيز" : isEn ? "Prepare" : "Préparer")}
              </button>
            )}
          </div>
        )}
      </div>
      {row.value && (
        <div
          className="shrink-0 text-end text-[12.5px] font-bold"
          style={toneColorStyle(row.tone)}
        >
          {row.isCurrency ? <MoneyText value={row.value} /> : row.value}
        </div>
      )}
    </div>
  );
}

export function SparkleCompassIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" />
    </svg>
  );
}

export function MicIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <line x1="12" y1="18" x2="12" y2="21" />
    </svg>
  );
}

export function SendIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  );
}

export function CloseIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function RefreshIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}
