"use client";

import Link from "next/link";
import type { AssistantActionPreview } from "@/lib/assistant/types";
import { DetailRowItem, MoneyText, toneBoxStyle, type StoredMessage } from "./pati-ui";

type AssistantStoredMessage = Extract<StoredMessage, { role: "assistant" }>;

interface PatiMessageCardProps {
  msg: AssistantStoredMessage;
  isAr: boolean;
  isEn?: boolean;
  isConfirming: boolean;
  onClose: () => void;
  onSubmitQuery: (query: string) => void;
  onConfirmAction: (msgId: string, preview: AssistantActionPreview) => void;
  onCancelAction: (msgId: string) => void;
  onFeedback: (msgId: string, value: "up" | "down") => void;
}

export function PatiMessageCard({
  msg,
  isAr,
  isEn = false,
  isConfirming,
  onClose,
  onSubmitQuery,
  onConfirmAction,
  onCancelAction,
  onFeedback,
}: PatiMessageCardProps) {
  const { response } = msg;
  const preview = response.pendingAction;
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);

  return (
    <article
      data-testid={`pati-assistant-msg-${response.intent}`}
      className="rounded-xl border p-3.5"
      style={{
        background: "var(--pg-surface)",
        borderColor: response.isForbidden ? "var(--pg-bad-line)" : "var(--pg-line)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[13.5px] font-extrabold leading-snug">{response.title}</h4>
      </div>
      <div className="mt-0.5 text-[11px] font-medium" style={{ color: "var(--pg-muted)" }}>
        {response.sourceLabel} · {response.periodLabel}
      </div>

      <p className="mt-2 text-[12.5px] leading-relaxed">{response.summary}</p>

      {/* KPI mini-cards */}
      {response.kpis.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {response.kpis.map((kpi, i) => (
            <div
              key={`${kpi.label}-${i}`}
              className="rounded-lg border p-2.5"
              style={toneBoxStyle(kpi.tone)}
            >
              <div className="text-[10.5px] font-semibold opacity-80">{kpi.label}</div>
              <div className="mt-0.5 text-[14px] font-extrabold">
                {kpi.isCurrency ? (
                  <MoneyText value={kpi.value} />
                ) : (
                  <span className="tabular-nums">{kpi.value}</span>
                )}
              </div>
              {kpi.hint && <div className="mt-0.5 text-[10.5px] opacity-75">{kpi.hint}</div>}
            </div>
          ))}
        </div>
      )}

      {/* Lignes détaillées */}
      {response.rows.length > 0 && (
        <div className="mt-3 border-t pt-1" style={{ borderColor: "var(--pg-line)" }}>
          {response.rows.map((row, idx) => {
            // Même lien déjà annoncé dans la piste « liens » ou dans le bloc de résultat :
            // on ne le répète pas comme bouton de ligne.
            const alreadyShown = Boolean(
              row.whatsappHref &&
                (response.links.some((link) => link.href === row.whatsappHref) ||
                  msg.actionResult?.whatsappHref === row.whatsappHref),
            );
            return (
            <DetailRowItem
              key={`${row.title}-${idx}`}
              row={row}
              isAr={isAr}
              isEn={isEn}
              onSubmitQuery={onSubmitQuery}
              hideWhatsapp={alreadyShown}
            />
            );
          })}
        </div>
      )}

      {/* Carte d'aperçu Dry-Run & Confirmation explicite */}
      {preview && (
        <div
          data-testid="pati-action-preview"
          className="mt-3 rounded-xl border p-3"
          style={{ background: "var(--pg-subtle)", borderColor: "var(--pg-line)" }}
        >
          <div className="text-[12px] font-extrabold uppercase tracking-wide" style={{ color: "var(--pg-accent)" }}>
            {pick("Aperçu avant exécution", "معاينة قبل التأكيد", "Preview before confirmation")}
          </div>
          <dl className="mt-2 space-y-1 text-[12px]">
            {preview.details.map((d, idx) => (
              <div key={`${d.label}-${idx}`} className="flex items-center justify-between gap-2">
                <dt style={{ color: "var(--pg-muted)" }}>{d.label}</dt>
                <dd className="font-bold">
                  {d.isCurrency ? <MoneyText value={d.value} /> : d.value}
                </dd>
              </div>
            ))}
          </dl>

          {preview.shortages.length > 0 && (
            <div
              className="mt-2.5 rounded-lg border p-2 text-[11.5px]"
              style={{
                background: "var(--pg-warn-bg)",
                borderColor: "var(--pg-warn-line)",
                color: "var(--pg-warn-ink)",
              }}
            >
              <div className="font-bold">
                {pick("Manques matières détectés :", "نقص في المواد الأولية :", "Ingredient shortages detected:")}
              </div>
              <ul className="mt-1 space-y-0.5">
                {preview.shortages.map((s) => (
                  <li key={s.articleId}>
                    {s.nom} : -{s.missing} {s.unite} ({pick("dispo", "متوفر", "avail.")} {s.available} / {pick("requis", "مطلوب", "needed")} {s.required})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div
              className="mt-2 rounded-lg border p-2 text-[11.5px]"
              style={{
                background: "var(--pg-warn-bg)",
                borderColor: "var(--pg-warn-line)",
                color: "var(--pg-warn-ink)",
              }}
            >
              {preview.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          {/* Boutons Confirmer / Annuler ou résultat verrouillé */}
          {msg.actionState === "pending" && (
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                disabled={isConfirming}
                data-testid="pati-action-confirm"
                onClick={() => onConfirmAction(msg.id, preview)}
                className="flex-1 rounded-lg px-3 py-2 text-[12.5px] font-bold transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{
                  background: "var(--pg-accent)",
                  color: "var(--pg-on-accent)",
                }}
              >
                {isConfirming
                  ? pick("Validation...", "جاري التنفيذ...", "Confirming...")
                  : pick("Confirmer", "تأكيد العملية", "Confirm")}
              </button>
              <button
                type="button"
                disabled={isConfirming}
                data-testid="pati-action-cancel"
                onClick={() => onCancelAction(msg.id)}
                className="rounded-lg border px-3 py-2 text-[12.5px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
                style={{
                  background: "var(--pg-surface)",
                  borderColor: "var(--pg-line)",
                  color: "var(--pg-muted)",
                }}
              >
                {pick("Annuler", "إلغاء", "Cancel")}
              </button>
            </div>
          )}

          {msg.actionState === "confirmed" && msg.actionResult && (
            <div
              data-testid="pati-action-confirmed"
              className="mt-3 rounded-lg border p-2.5 text-[12px] font-semibold"
              style={{
                background: "var(--pg-ok-bg)",
                borderColor: "var(--pg-ok-line)",
                color: "var(--pg-ok-ink)",
              }}
            >
              <div>{msg.actionResult.message}</div>
              {msg.actionResult.whatsappHref && (
                <a
                  href={msg.actionResult.whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center rounded-md border px-2.5 py-1 text-[11.5px] font-bold"
                  style={{
                    background: "var(--pg-surface)",
                    borderColor: "var(--pg-ok-line)",
                    color: "var(--pg-ok-ink)",
                  }}
                >
                  {msg.actionResult.whatsappLabel || "WhatsApp"}
                </a>
              )}
            </div>
          )}

          {msg.actionState === "cancelled" && msg.actionResult && (
            <div
              className="mt-3 rounded-lg border p-2 text-[12px]"
              style={{
                background: "var(--pg-surface)",
                borderColor: "var(--pg-line)",
                color: "var(--pg-muted)",
              }}
            >
              {msg.actionResult.message}
            </div>
          )}

          {msg.actionState === "error" && msg.actionResult && (
            <div
              role="alert"
              className="mt-3 rounded-lg border p-2 text-[12px] font-medium"
              style={{
                background: "var(--pg-bad-bg)",
                borderColor: "var(--pg-bad-line)",
                color: "var(--pg-bad-ink)",
              }}
            >
              {msg.actionResult.message}
            </div>
          )}
        </div>
      )}

      {/* Liens vers modules ou WhatsApp */}
      {(() => {
        // Un même lien WhatsApp ne doit pas apparaître deux fois : la confirmation d'action
        // affiche déjà le bouton « Ouvrir WhatsApp » au-dessus.
        const seenWhatsapp = new Set<string>();
        const links = response.links.filter((link) => {
          if (link.kind !== "whatsapp") return true;
          if (msg.actionResult?.whatsappHref && link.href === msg.actionResult.whatsappHref) return false;
          if (seenWhatsapp.has(link.href)) return false;
          seenWhatsapp.add(link.href);
          return true;
        });
        return links.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {links.map((link, idx) =>
            link.external ? (
              <a
                key={`${link.href}-${idx}`}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-bold transition-opacity hover:opacity-85"
                style={
                  link.kind === "whatsapp"
                    ? {
                        background: "var(--pg-ok-bg)",
                        borderColor: "var(--pg-ok-line)",
                        color: "var(--pg-ok-ink)",
                      }
                    : {
                        background: "var(--pg-subtle)",
                        borderColor: "var(--pg-line)",
                        color: "var(--pg-link)",
                      }
                }
              >
                {link.label}
              </a>
            ) : (
              <Link
                key={`${link.href}-${idx}`}
                href={link.href}
                onClick={onClose}
                className="inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
                style={{
                  background: "var(--pg-subtle)",
                  borderColor: "var(--pg-line)",
                  color: "var(--pg-link)",
                }}
              >
                {link.label}
              </Link>
            ),
          )}
        </div>
        ) : null;
      })()}

      {/* Suggestions rapides */}
      {response.quickSuggestions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {response.quickSuggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onSubmitQuery(s)}
              className="rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
              style={{
                background: "var(--pg-tint)",
                borderColor: "var(--pg-tint-border)",
                color: "var(--pg-accent)",
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Retour discret Utile / Pas utile */}
      <div
        className="mt-2.5 flex items-center justify-end gap-2 border-t pt-2 text-[11px]"
        style={{ borderColor: "var(--pg-line)", color: "var(--pg-muted)" }}
      >
        <button
          type="button"
          onClick={() => onFeedback(msg.id, "up")}
          aria-pressed={msg.feedback === "up"}
          className="rounded px-1.5 py-0.5 font-semibold transition-colors"
          style={
            msg.feedback === "up"
              ? { background: "var(--pg-ok-bg)", color: "var(--pg-ok-ink)" }
              : undefined
          }
        >
          {pick("Utile", "مفيد", "Helpful")}
        </button>
        <button
          type="button"
          onClick={() => onFeedback(msg.id, "down")}
          aria-pressed={msg.feedback === "down"}
          className="rounded px-1.5 py-0.5 font-semibold transition-colors"
          style={
            msg.feedback === "down"
              ? { background: "var(--pg-warn-bg)", color: "var(--pg-warn-ink)" }
              : undefined
          }
        >
          {pick("Pas utile", "غير مفيد", "Not helpful")}
        </button>
      </div>
    </article>
  );
}
