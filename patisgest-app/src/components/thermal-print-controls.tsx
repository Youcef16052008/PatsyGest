"use client";

import { useState, useSyncExternalStore } from "react";
import { printEscPosBluetooth, supportsBlePrinting } from "@/lib/escpos-bluetooth";
import type { ThermalWidthMm } from "@/lib/suite-pro-dz";
const subscribe = () => () => {};
export default function ThermalPrintControls({ buildBytes, label = "Ticket BLE ESC/POS" }: { buildBytes: (width: ThermalWidthMm) => Uint8Array; label?: string }) {
  const [width, setWidth] = useState<ThermalWidthMm>(80), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const supported = useSyncExternalStore(subscribe, supportsBlePrinting, () => false);
  async function print() {
    setBusy(true); setMessage("");
    try { setMessage(await printEscPosBluetooth(buildBytes(width))); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Impression indisponible."); }
    finally { setBusy(false); }
  }
  return <div className="no-print flex w-full flex-wrap items-center gap-2"><label className="text-xs font-semibold">Papier <select style={{ width: "auto", minWidth: "5rem" }} className="pg-input text-xs" value={width} onChange={e => setWidth(Number(e.target.value) as ThermalWidthMm)}><option value={58}>58 mm</option><option value={80}>80 mm</option></select></label><button type="button" className="pg-button pg-button-secondary text-xs" disabled={busy || !supported} onClick={() => void print()}>{busy ? "Transmission…" : label}</button><small className="pg-muted">{supported ? "Imprimante BLE compatible · pas Bluetooth Classic/SPP" : "BLE non disponible ici : utilisez l’impression navigateur 80 mm."}</small>{message && <p role="status" className="w-full text-xs">{message}</p>}</div>;
}
