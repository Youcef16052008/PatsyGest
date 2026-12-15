"use client";

import { useState } from "react";
import ThermalPrintControls from "./thermal-print-controls";
import { buildEscPosKitchenTicket, renderThermalLinesToEscPosRaster, buildThermalKitchenLines } from "@/lib/suite-pro-dz";
import { getCakeTrackingCode } from "@/lib/actions-suite-pro";
import { cakeConnectedTotals } from "@/lib/cake-money";
import { whatsappOrderUrl } from "@/lib/whatsapp";

/** Ticket commande gâteau simple (format 80 mm, style Algérie). */
export type TicketData = {
  cakeId?: string;
  notes?: string;
  numero: string;
  clientNom: string;
  telephone: string | null;
  dateEvent: string;
  nbParts: number;
  prixHt: number;
  tvaPct: number;
  acompte: number;
  statut: string;
  shopName?: string;
  fraisLivraisonDa?: number;
};

const da = (n: number) => `${Math.round(Number(n)).toLocaleString("fr-FR")} DA`;

export default function CakeTicket({ data }: { data: TicketData }) {
  const [trackingUrl, setTrackingUrl] = useState(""), [trackingNote,setTrackingNote] = useState("");
  async function tracking() { if (!data.cakeId) return; const res = await getCakeTrackingCode(data.cakeId); if (res.code) { setTrackingUrl(`${window.location.origin}/vitrine/suivi/${res.code}`); setTrackingNote("Lien confidentiel : toute personne qui le possède peut voir les étapes, sans donnée personnelle."); } else setTrackingNote(res.erreur ?? "Suivi indisponible."); }
  const { ttc, balance: solde } = cakeConnectedTotals(data.prixHt, data.tvaPct, data.acompte, data.fraisLivraisonDa ?? 0);
  const waUrl = whatsappOrderUrl({
    phone: data.telephone,
    client: data.clientNom,
    numero: data.numero,
    eventDate: data.dateEvent,
    parts: data.nbParts,
    resteDa: solde,
  });
  return (
    <div className="space-y-2">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .cake-ticket, .cake-ticket * { visibility: visible; }
          .cake-ticket { position: absolute; left: 0; top: 0; width: 80mm; }
          .no-print { display: none !important; }
        }
      `}</style>
      <div className="no-print flex flex-wrap gap-2">
        <button type="button" onClick={() => window.print()}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold">
          Imprimer le ticket
        </button>
        {waUrl && (
          <a href={waUrl} target="_blank" rel="noopener noreferrer"
            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800">
            Envoyer par WhatsApp
          </a>
        )}
      </div>
      <ThermalPrintControls label="Bon cuisine BLE ESC/POS" buildBytes={widthMm => { const params = { widthMm, shopName:data.shopName ?? "Pâtisserie", numero:data.numero, clientNom:data.clientNom, eventDate:data.dateEvent, nbParts:data.nbParts, statut:data.statut, notes:data.notes }; return renderThermalLinesToEscPosRaster(buildThermalKitchenLines(params), widthMm) ?? buildEscPosKitchenTicket(params); }} />
      {data.cakeId && <div className="no-print space-y-2"><button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => void tracking()}>Lien de suivi client sécurisé</button>{trackingUrl && <a className="pg-text-link block text-xs break-all" target="_blank" rel="noopener noreferrer" href={trackingUrl}>{trackingUrl}</a>}{trackingNote && <p role="status" className="pg-help">{trackingNote}</p>}</div>}
      <div className="cake-ticket mx-auto w-[80mm] border border-dashed border-slate-400 bg-white p-3 font-mono text-[11px] leading-snug text-black">
        <div className="text-center text-[13px] font-extrabold uppercase">{data.shopName?.trim() || "Commande Gâteau"}</div>
        <div className="text-center text-[10px]">{data.numero}</div>
        <div className="my-1.5 border-t border-dashed border-slate-400" />
        <div>Client : {data.clientNom}</div>
        {data.telephone && <div>Tél : {data.telephone}</div>}
        <div>Pour le : {data.dateEvent} · {data.nbParts} parts</div>
        <div className="my-1.5 border-t border-dashed border-slate-400" />
        <div className="flex justify-between text-[12px] font-extrabold">
          <span>TOTAL</span>
          <span>{da(ttc)}</span>
        </div>
        {(data.fraisLivraisonDa ?? 0) > 0 && <div className="flex justify-between"><span>Livraison incluse</span><span>{da(data.fraisLivraisonDa ?? 0)}</span></div>}
        {data.acompte > 0 && (
          <>
            <div className="flex justify-between"><span>Avance payée</span><span>{da(data.acompte)}</span></div>
            <div className="flex justify-between font-bold"><span>Reste à payer</span><span>{da(solde)}</span></div>
          </>
        )}
        <div className="my-1.5 border-t border-dashed border-slate-400" />
        <div className="text-center text-[10px]">Merci de votre confiance !</div>
      </div>
    </div>
  );
}
