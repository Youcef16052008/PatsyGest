"use client";

import Link from "next/link";
import type { CockpitSummary } from "@/lib/assistant/types";
import { dinars } from "@/lib/workspace-data";
import { DetailRowItem, MoneyText, toneBoxStyle } from "./pati-ui";

interface PatiCockpitTabProps {
  cockpit: CockpitSummary | null;
  isLoading: boolean;
  error: string | null;
  isAr: boolean;
  isEn?: boolean;
  onClose: () => void;
  onSubmitQuery: (query: string) => void;
}

export function PatiCockpitTab({
  cockpit,
  isLoading,
  error,
  isAr,
  isEn = false,
  onClose,
  onSubmitQuery,
}: PatiCockpitTabProps) {
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);

  return (
    <div className="flex-1 overflow-y-auto px-4 py-3.5">
      {isLoading && !cockpit && (
        <p className="py-6 text-center text-[13px]" style={{ color: "var(--pg-muted)" }}>
          {pick("Chargement des chiffres réels...", "جاري تحميل أرقام المحل...", "Loading live bakery figures...")}
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="mb-3 rounded-xl border p-3 text-[12.5px]"
          style={{
            background: "var(--pg-bad-bg)",
            borderColor: "var(--pg-bad-line)",
            color: "var(--pg-bad-ink)",
          }}
        >
          {error}
        </div>
      )}

      {cockpit && (
        <div className="space-y-4">
          {/* 4 KPI tabulaires */}
          <div className="grid grid-cols-2 gap-2.5">
            <div
              className="rounded-xl border p-3"
              style={{
                background: "var(--pg-surface)",
                borderColor: "var(--pg-line)",
              }}
            >
              <div className="text-[11px] font-semibold" style={{ color: "var(--pg-muted)" }}>
                {pick("CA aujourd'hui", "مبيعات اليوم", "Today’s revenue")}
              </div>
              <div className="mt-1 text-[16px] font-extrabold">
                <MoneyText value={dinars(cockpit.kpis.todayRevenueDa, false)} />
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: "var(--pg-muted)" }}>
                {cockpit.kpis.todayTickets} {pick("ticket(s)", "عملية بيع", "receipt(s)")}
              </div>
            </div>

            <div
              className="rounded-xl border p-3"
              style={toneBoxStyle(cockpit.kpis.overdueCreditsCount > 0 ? "warning" : "neutral")}
            >
              <div className="text-[11px] font-semibold opacity-80">
                {pick("Le crédit des clients", "الكريدي عند الزبائن", "Customer credit")}
              </div>
              <div className="mt-1 text-[16px] font-extrabold">
                <MoneyText value={dinars(cockpit.kpis.openCreditsDa, false)} />
              </div>
              <div className="mt-0.5 text-[11px] opacity-80">
                {cockpit.kpis.overdueCreditsCount} {pick("en retard", "متأخرة", "overdue")}
              </div>
            </div>

            <div
              className="rounded-xl border p-3"
              style={toneBoxStyle(cockpit.kpis.urgentAlertsCount > 0 ? "danger" : "success")}
            >
              <div className="text-[11px] font-semibold opacity-80">
                {pick("Alertes urgentes", "تنبيهات عاجلة", "Urgent alerts")}
              </div>
              <div className="tabular-nums mt-1 text-[16px] font-extrabold">
                {cockpit.kpis.urgentAlertsCount}
              </div>
              <div className="mt-0.5 text-[11px] opacity-80">
                {pick("Stock & dates limites", "المخزون وتواريخ الصلاحية", "Stock & expiry dates")}
              </div>
            </div>

            <div
              className="rounded-xl border p-3"
              style={toneBoxStyle(
                cockpit.kpis.cashVarianceDa == null
                  ? "neutral"
                  : cockpit.kpis.cashVarianceDa < -100
                    ? "danger"
                    : Math.abs(cockpit.kpis.cashVarianceDa) > 100
                      ? "warning"
                      : "success",
              )}
            >
              <div className="text-[11px] font-semibold opacity-80">
                {pick("Écart tiroir", "فارق الكاسة", "Drawer variance")}
              </div>
              <div className="mt-1 text-[16px] font-extrabold">
                {cockpit.kpis.cashVarianceDa == null ? (
                  <span className="text-[13px] font-bold">
                    {pick("Aucune clôture", "لا يوجد إغلاق", "No closing yet")}
                  </span>
                ) : (
                  <MoneyText
                    value={`${cockpit.kpis.cashVarianceDa > 0 ? "+" : ""}${dinars(cockpit.kpis.cashVarianceDa, false)}`}
                  />
                )}
              </div>
              <div className="mt-0.5 text-[11px] opacity-80">
                {pick("Dernière clôture", "آخر إغلاق", "Latest closing")}
              </div>
            </div>
          </div>

          {/* Raccourci Liste Grossiste WhatsApp */}
          {cockpit.supplierItemsCount > 0 && cockpit.supplierWhatsappHref && (
            <div
              className="flex items-center justify-between gap-3 rounded-xl border p-3"
              style={{
                background: "var(--pg-tint)",
                borderColor: "var(--pg-tint-border)",
              }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-bold" style={{ color: "var(--pg-ink)" }}>
                  {pick(
                    `Courses grossiste (${cockpit.supplierItemsCount} article${cockpit.supplierItemsCount > 1 ? "s" : ""})`,
                    `قائمة مشتريات الجملة (${cockpit.supplierItemsCount})`,
                    `Wholesale restock (${cockpit.supplierItemsCount} item${cockpit.supplierItemsCount > 1 ? "s" : ""})`,
                  )}
                </div>
                <div className="text-[11.5px]" style={{ color: "var(--pg-muted)" }}>
                  {pick(
                    "Convertie en sacs, cartons & plateaux prête à envoyer",
                    "جاهزة بالأكياس والكراتين لإرسالها عبر واتساب",
                    "Converted to bags, cases & trays ready to send",
                  )}
                </div>
              </div>
              <a
                href={cockpit.supplierWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-bold transition-opacity hover:opacity-90"
                style={{
                  background: "var(--pg-accent)",
                  color: "var(--pg-on-accent)",
                }}
              >
                WhatsApp
              </a>
            </div>
          )}

          {/* 4 raccourcis d'analyse en 1 clic */}
          <div className="grid grid-cols-2 gap-2">
            {[
              {
                label: pick("Bilan d'hier", "مبيعات الأمس", "Yesterday recap"),
                query: isAr ? "شحال بعنا البارح" : "C'était comment hier ?",
              },
              {
                label: pick("Liste de courses", "قائمة المشتريات", "Shopping list"),
                query: isAr ? "قائمة المشتريات للجملة" : "Liste de courses grossiste",
              },
              {
                label: pick("Écarts de caisse", "فوارق الكاسة", "Cash variance"),
                query: isAr ? "مراقبة فوارق الكاسة" : "Contrôle écarts de caisse",
              },
              {
                label: pick("Produits peu rentables", "منتجات قليلة الفائدة", "Low-profit products"),
                query: isAr ? "ما هي المنتجات الأقل ربحية" : "Quels produits sont à perte ?",
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onSubmitQuery(item.query)}
                className="rounded-lg border px-3 py-2 text-start text-[12px] font-semibold transition-colors hover:opacity-90"
                style={{
                  background: "var(--pg-surface)",
                  borderColor: "var(--pg-line)",
                  color: "var(--pg-ink)",
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Section 1 : Urgences */}
          <section
            className="rounded-xl border p-3.5"
            style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[12.5px] font-extrabold uppercase tracking-wide" style={{ color: "var(--pg-muted)" }}>
                {pick("Urgences du jour", "الأولويات اليوم", "Today’s priorities")}
              </h3>
              <Link
                href="/stocks"
                onClick={onClose}
                className="text-[11.5px] font-semibold hover:underline"
                style={{ color: "var(--pg-link)" }}
              >
                {pick("Voir stocks", "المخزون", "View stock")}
              </Link>
            </div>
            {cockpit.urgencies.length === 0 ? (
              <p className="text-[12.5px]" style={{ color: "var(--pg-ok-ink)" }}>
                {pick(
                  "Rien d’urgent : stock et dates limites sous contrôle.",
                  "لا توجد تنبيهات عاجلة حالياً.",
                  "No urgent alerts: inventory and expiry dates are under control.",
                )}
              </p>
            ) : (
              <div>
                {cockpit.urgencies.map((row, idx) => (
                  <DetailRowItem key={`${row.title}-${idx}`} row={row} isAr={isAr} isEn={isEn} onSubmitQuery={onSubmitQuery} />
                ))}
              </div>
            )}
          </section>

          {/* Section 2 : Gâteaux à livrer */}
          <section
            className="rounded-xl border p-3.5"
            style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[12.5px] font-extrabold uppercase tracking-wide" style={{ color: "var(--pg-muted)" }}>
                {pick("Gâteaux à livrer", "طلبيات الكيك القادمة", "Upcoming cake orders")}
              </h3>
              <Link
                href="/cake-design"
                onClick={onClose}
                className="text-[11.5px] font-semibold hover:underline"
                style={{ color: "var(--pg-link)" }}
              >
                {pick("Cake Design", "الطلبيات", "Custom cakes")}
              </Link>
            </div>
            {cockpit.upcomingCakes.length === 0 ? (
              <p className="text-[12.5px]" style={{ color: "var(--pg-muted)" }}>
                {pick(
                  "Aucune commande de gâteau active à livrer.",
                  "لا توجد طلبيات كيك مبرمجة قريباً.",
                  "No active custom cake deliveries scheduled.",
                )}
              </p>
            ) : (
              <div>
                {cockpit.upcomingCakes.map((row, idx) => (
                  <DetailRowItem key={`${row.title}-${idx}`} row={row} isAr={isAr} isEn={isEn} onSubmitQuery={onSubmitQuery} />
                ))}
              </div>
            )}
          </section>

          {/* Section 3 : Top Crédits */}
          <section
            className="rounded-xl border p-3.5"
            style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[12.5px] font-extrabold uppercase tracking-wide" style={{ color: "var(--pg-muted)" }}>
                {pick("Crédits à relancer", "أهم الديون (الكريدي)", "Credits to follow up")}
              </h3>
              <Link
                href="/caisse"
                onClick={onClose}
                className="text-[11.5px] font-semibold hover:underline"
                style={{ color: "var(--pg-link)" }}
              >
                {pick("Carnet crédit", "دفتر الديون", "Credit ledger")}
              </Link>
            </div>
            {cockpit.topDebtors.length === 0 ? (
              <p className="text-[12.5px]" style={{ color: "var(--pg-ok-ink)" }}>
                {pick("Aucun crédit ouvert dans le carnet.", "جميع الديون مسددة.", "No open customer credits.")}
              </p>
            ) : (
              <div>
                {cockpit.topDebtors.map((row, idx) => (
                  <DetailRowItem key={`${row.title}-${idx}`} row={row} isAr={isAr} isEn={isEn} onSubmitQuery={onSubmitQuery} />
                ))}
              </div>
            )}
          </section>

          {/* Section 4 : Production suggérée */}
          <section
            className="rounded-xl border p-3.5"
            style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[12.5px] font-extrabold uppercase tracking-wide" style={{ color: "var(--pg-muted)" }}>
                {pick("Production suggérée (J-7)", "اقتراح الإنتاج (آخر 7 أيام)", "Suggested batches (7d)")}
              </h3>
              <Link
                href="/production"
                onClick={onClose}
                className="text-[11.5px] font-semibold hover:underline"
                style={{ color: "var(--pg-link)" }}
              >
                {pick("Production", "الإنتاج", "Production")}
              </Link>
            </div>
            {cockpit.suggestedProduction.length === 0 ? (
              <p className="text-[12.5px]" style={{ color: "var(--pg-muted)" }}>
                {pick(
                  "Pas encore assez de ventes récentes pour suggérer une fournée.",
                  "لا توجد بيانات مبيعات كافية لاقتراح الإنتاج.",
                  "Not enough recent sales yet to suggest a production batch.",
                )}
              </p>
            ) : (
              <div>
                {cockpit.suggestedProduction.map((row, idx) => (
                  <DetailRowItem key={`${row.title}-${idx}`} row={row} isAr={isAr} isEn={isEn} onSubmitQuery={onSubmitQuery} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
