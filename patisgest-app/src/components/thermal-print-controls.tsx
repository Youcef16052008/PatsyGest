"use client";

import { useState, useSyncExternalStore } from "react";
import { buildRawBtPrintHref, printEscPosBluetooth, supportsBlePrinting } from "@/lib/escpos-bluetooth";
import { hasArabicOrNonAscii, renderThermalLinesToEscPosRaster, type ThermalWidthMm } from "@/lib/suite-pro-dz";
import { useLocale } from "./locale-provider";

const subscribe = () => () => {};

export default function ThermalPrintControls({
  buildBytes,
  utf8Lines,
  label = "Imprimante directe",
  defaultWidthMm = 80,
}: {
  buildBytes: (width: ThermalWidthMm) => Uint8Array;
  utf8Lines?: (width: ThermalWidthMm) => string[];
  label?: string;
  defaultWidthMm?: ThermalWidthMm;
}) {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);
  const [width, setWidth] = useState<ThermalWidthMm>(defaultWidthMm);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const supported = useSyncExternalStore(subscribe, supportsBlePrinting, () => false);

  const previewLines = utf8Lines ? utf8Lines(width) : [];
  const containsArabic = previewLines.some((l) => hasArabicOrNonAscii(l));

  function arabicRaster(w: ThermalWidthMm): Uint8Array | null {
    const lines = utf8Lines?.(w) ?? [];
    return lines.some((l) => hasArabicOrNonAscii(l)) ? renderThermalLinesToEscPosRaster(lines, w) : null;
  }

  async function print() {
    setBusy(true);
    setMessage("");
    try {
      const raster = arabicRaster(width);
      await printEscPosBluetooth(raster ?? buildBytes(width));
      setMessage(
        pick(
          "Reçu envoyé à l’imprimante ✓",
          "تم إرسال الوصل إلى الطابعة ✓",
          "Receipt sent to printer ✓",
        ),
      );
    } catch {
      setMessage(
        pick(
          "Impression impossible. Vérifiez que l’imprimante est allumée et connectée.",
          "تعذّرت الطباعة. تحقق من تشغيل الطابعة واتصالها.",
          "Unable to print. Check that the printer is on and connected.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  function printRawBt() {
    try {
      const link = document.createElement("a");
      const raster = arabicRaster(width);
      link.href = raster ? buildRawBtPrintHref(raster) : buildRawBtPrintHref(buildBytes(width));
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      // L’ouverture d’une application externe ne confirme pas l’impression.
      setMessage(
        pick(
          "Demande envoyée à l’imprimante Bluetooth. Vérifiez le papier qui sort.",
          "تم إرسال الطلب إلى طابعة البلوتوث. تحقق من الورق الذي خرج.",
          "Sent to the Bluetooth printer. Check the paper coming out.",
        ),
      );
    } catch {
      setMessage(
        pick(
          "Impossible d’ouvrir l’application d’impression Bluetooth.",
          "تعذّر فتح تطبيق طباعة البلوتوث.",
          "Unable to open the Bluetooth print app.",
        ),
      );
    }
  }

  const directLabel =
    label === "Bon cuisine"
      ? pick("Bon cuisine (imprimante directe)", "وصل المطبخ (طابعة مباشرة)", "Kitchen slip (direct printer)")
      : pick("Imprimante directe", "طابعة مباشرة", "Direct printer");

  return (
    <div className="no-print flex w-full flex-wrap items-center gap-2">
      <label className="text-xs font-semibold">
        {pick("Papier", "الورق", "Paper")}{" "}
        <select style={{ width: "auto", minWidth: "5rem" }} className="pg-input text-xs" value={width} onChange={(event) => setWidth(Number(event.target.value) as ThermalWidthMm)}>
          <option value={58}>58 mm</option>
          <option value={80}>80 mm</option>
        </select>
      </label>
      <button type="button" className="pg-button pg-button-secondary text-xs" disabled={busy || !supported} onClick={() => void print()}>
        {busy ? pick("Envoi…", "جارٍ الإرسال…", "Sending…") : directLabel}
      </button>
      <button type="button" className="pg-button pg-button-secondary text-xs" data-testid="rawbt-print-button" onClick={printRawBt}>
        {pick("Imprimer le reçu (Bluetooth)", "طباعة الوصل (بلوتوث)", "Print receipt (Bluetooth)")}
      </button>
      {containsArabic && (
        <span className="pg-badge text-xs" data-tone="info">
          {pick("Impression arabe nette ✓", "طباعة عربية واضحة ✓", "Clear Arabic print ✓")}
        </span>
      )}
      <small className="pg-muted">
        {pick(
          "Imprimante thermique 58 / 80 mm (Bluetooth Android ou USB).",
          "طابعة حرارية 58 / 80 مم (بلوتوث أندرويد أو USB).",
          "58 / 80 mm thermal printer (Android Bluetooth or USB).",
        )}
      </small>
      {message && <p role="status" className="w-full text-xs">{message}</p>}
    </div>
  );
}
