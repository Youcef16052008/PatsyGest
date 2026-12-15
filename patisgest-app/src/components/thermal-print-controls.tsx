"use client";

import { useState, useSyncExternalStore } from "react";
import { buildRawBtPrintHref, printEscPosBluetooth, supportsBlePrinting } from "@/lib/escpos-bluetooth";
import { hasArabicOrNonAscii, renderThermalLinesToEscPosRaster, type ThermalWidthMm } from "@/lib/suite-pro-dz";
import { useLocale } from "./locale-provider";

const subscribe = () => () => {};

export default function ThermalPrintControls({
  buildBytes,
  utf8Lines,
  label = "Ticket BLE ESC/POS",
  defaultWidthMm = 80,
}: {
  buildBytes: (width: ThermalWidthMm) => Uint8Array;
  utf8Lines?: (width: ThermalWidthMm) => string[];
  label?: string;
  defaultWidthMm?: ThermalWidthMm;
}) {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const [width, setWidth] = useState<ThermalWidthMm>(defaultWidthMm);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const supported = useSyncExternalStore(subscribe, supportsBlePrinting, () => false);

  const previewLines = utf8Lines ? utf8Lines(width) : [];
  const containsArabic = previewLines.some(l=>hasArabicOrNonAscii(l));
  function arabicRaster(w: ThermalWidthMm): Uint8Array | null {
    const lines = utf8Lines?.(w) ?? [];
    return lines.some(l=>hasArabicOrNonAscii(l)) ? renderThermalLinesToEscPosRaster(lines,w) : null;
  }

  async function print() {
    setBusy(true);
    setMessage("");
    try {
      const raster=arabicRaster(width);
      const result=await printEscPosBluetooth(raster ?? buildBytes(width));
      setMessage(raster ? `${result} (bitmap arabe GS v 0)` : result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : isAr ? "تعذّرت الطباعة." : "Impression indisponible.");
    } finally {
      setBusy(false);
    }
  }

  function printRawBt() {
    try {
      const link = document.createElement("a");
      const raster=arabicRaster(width);
      link.href = raster ? buildRawBtPrintHref(raster) : buildRawBtPrintHref(buildBytes(width));
      link.style.display="none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      // L'ouverture d'une application externe ne confirme pas l'impression.
      setMessage(isAr
        ? "تم طلب فتح RawBT. تحقّق من التطبيق ومن التذكرة المطبوعة."
        : "Ouverture de RawBT demandée. Vérifiez l'application et la sortie papier.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : isAr ? "تعذّر فتح RawBT." : "Impossible d’ouvrir RawBT.");
    }
  }

  return (
    <div className="no-print flex w-full flex-wrap items-center gap-2">
      <label className="text-xs font-semibold">
        {isAr ? "الورق" : "Papier"}{" "}
        <select style={{ width: "auto", minWidth: "5rem" }} className="pg-input text-xs" value={width} onChange={(event) => setWidth(Number(event.target.value) as ThermalWidthMm)}>
          <option value={58}>58 mm</option>
          <option value={80}>80 mm</option>
        </select>
      </label>
      <button type="button" className="pg-button pg-button-secondary text-xs" disabled={busy || !supported} onClick={() => void print()}>
        {busy ? (isAr ? "جارٍ الإرسال…" : "Transmission…") : label}
      </button>
      <button type="button" className="pg-button pg-button-secondary text-xs" data-testid="rawbt-print-button" onClick={printRawBt}>
        {isAr ? "الطباعة عبر RawBT (أندرويد USB / بلوتوث)" : "Imprimer via RawBT (Android USB / Bluetooth Classic)"}
      </button>
      {containsArabic && <span className="pg-badge text-xs" data-tone="info">{isAr ? "طباعة عربية واضحة (Bitmap ESC/POS)" : "Arabe natif · Bitmap ESC/POS (GS v 0)"}</span>}
      <small className="pg-muted">
        {isAr
          ? "استخدم RawBT لطابعات USB أو Bluetooth Classic؛ وBLE للطابعات المتوافقة فقط."
          : supported
            ? "Imprimante BLE compatible · pas Bluetooth Classic/SPP"
            : "BLE non disponible ici : utilisez RawBT sur Android ou l’impression navigateur."}
      </small>
      {message && <p role="status" className="w-full text-xs">{message}</p>}
    </div>
  );
}
