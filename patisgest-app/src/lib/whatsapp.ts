export function normalizeAlgerianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("213") && digits.length >= 11) return digits;
  if (digits.startsWith("0") && digits.length >= 9) return `213${digits.slice(1)}`;
  if (digits.length >= 8) return digits;
  return null;
}

export function whatsappUrl(phone: string | null | undefined, text: string): string {
  const num = normalizeAlgerianPhone(phone);
  const encoded = encodeURIComponent(text);
  return num ? `https://wa.me/${num}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function whatsappOrderUrl(params: {
  phone: string | null | undefined;
  client: string;
  numero: string;
  eventDate: string;
  parts: number;
  resteDa?: number;
}): string | null {
  const num = normalizeAlgerianPhone(params.phone);
  if (!num) return null;
  const resteTxt =
    params.resteDa != null && params.resteDa > 0
      ? ` Reste à régler : ${new Intl.NumberFormat("fr-DZ").format(Math.round(params.resteDa))} DA.`
      : "";
  const msg = `Bonjour ${params.client}, concernant votre commande ${params.numero} (${params.parts} parts) prévue pour le ${params.eventDate}.${resteTxt}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
}

export function buildWhatsAppCakeReceiptMessage(params: {
  lang: "fr" | "ar";
  shop?: string;
  client: string;
  numero: string;
  eventDate: string;
  pickupTime?: string;
  parts: number;
  totalDa: number;
  paidDa: number;
  resteDa: number;
  depositMethodLabel?: string;
  notes?: string | null;
}): string {
  const fmt = (n: number) => `${new Intl.NumberFormat("fr-DZ").format(Math.round(n))} DA`;
  const shop = params.shop?.trim() || "Notre pâtisserie";
  const heure = params.pickupTime?.trim() ? ` · ${params.pickupTime.trim()}` : "";
  const via = params.depositMethodLabel ? ` (${params.depositMethodLabel})` : "";

  if (params.lang === "ar") {
    const lines = [
      `السلام عليكم *${params.client}*،`,
      `تأكيد طلبيتكم رقم *${params.numero}* لدى *${shop}* :`,
      `• تاريخ السحب : ${params.eventDate}${heure}`,
      `• عدد الحصص : ${params.parts}`,
      `• السعر الكلي : ${fmt(params.totalDa)}`,
      `• التسبيق المستلم : ${fmt(params.paidDa)}${via}`,
      `• *الباقي عند السحب : ${fmt(Math.max(0, params.resteDa))}*`,
    ];
    if (params.notes?.trim()) lines.push(`• ملاحظات : ${params.notes.trim().slice(0, 140)}`);
    lines.push(`شكراً لثقتكم وبصحتكم مسبقاً.`);
    return lines.join("\n");
  }

  const lines = [
    `Salam *${params.client}*,`,
    `Confirmation de votre commande *${params.numero}* chez *${shop}* :`,
    `• Retrait prévu : ${params.eventDate}${heure}`,
    `• Format : ${params.parts} parts`,
    `• Total : ${fmt(params.totalDa)}`,
    `• Acompte reçu : ${fmt(params.paidDa)}${via}`,
    `• *Reste à régler au retrait : ${fmt(Math.max(0, params.resteDa))}*`,
  ];
  if (params.notes?.trim()) lines.push(`• Détails : ${params.notes.trim().slice(0, 140)}`);
  lines.push(`Merci pour votre confiance !`);
  return lines.join("\n");
}

export function whatsappCakeReceiptUrl(params: {
  phone: string | null | undefined;
  lang: "fr" | "ar";
  shop?: string;
  client: string;
  numero: string;
  eventDate: string;
  pickupTime?: string;
  parts: number;
  totalDa: number;
  paidDa: number;
  resteDa: number;
  depositMethodLabel?: string;
  notes?: string | null;
}): string {
  const num = normalizeAlgerianPhone(params.phone);
  const msg = buildWhatsAppCakeReceiptMessage(params);
  const base = num ? `https://wa.me/${num}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(msg)}`;
}

export function whatsappCreditReminderUrl(params: {
  phone: string | null | undefined;
  debiteur: string;
  resteDa: number;
  shop: string;
  note?: string;
}): string | null {
  const num = normalizeAlgerianPhone(params.phone);
  if (!num) return null;
  const montant = new Intl.NumberFormat("fr-DZ").format(Math.round(params.resteDa));
  const detail = params.note ? ` (${params.note})` : "";
  const msg = `Salam ${params.debiteur}, petit rappel amical de la pâtisserie ${params.shop} concernant le solde en cours de ${montant} DA${detail}. Merci et à bientôt !`;
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
}

export function whatsappDailyClosingUrl(params: {
  phone: string | null | undefined;
  shop: string;
  date: string;
  totalVentesDa: number;
  especesAttenduesDa: number;
  especesCompteesDa: number;
  ecartDa: number;
  tickets: number;
  resteEncaisserDa?: number;
}): string | null {
  const num = normalizeAlgerianPhone(params.phone);
  if (!num) return null;
  const fmt = (n: number) => `${new Intl.NumberFormat("fr-DZ").format(Math.round(n))} DA`;
  const lines = [
    `*Bilan du soir — ${params.shop}* (${params.date})`,
    `• Tickets encaissés : ${params.tickets}`,
    `• Total ventes du jour : ${fmt(params.totalVentesDa)}`,
    `• Espèces attendues tiroir : ${fmt(params.especesAttenduesDa)}`,
    `• Espèces comptées : ${fmt(params.especesCompteesDa)}`,
    `• Écart tiroir : ${params.ecartDa >= 0 ? "+" : ""}${fmt(params.ecartDa)}`,
  ];
  if (params.resteEncaisserDa != null && params.resteEncaisserDa > 0) {
    lines.push(`• Reste à encaisser (commandes/crédits) : ${fmt(params.resteEncaisserDa)}`);
  }
  return `https://wa.me/${num}?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function whatsappSaleReceiptUrl(params: {
  phone: string | null | undefined;
  shop: string;
  numero: string;
  totalDa: number;
  lines: { label: string; qty: number; unit?: string; totalDa?: number | null }[];
  modePaiement?: string;
}): string | null {
  const num = normalizeAlgerianPhone(params.phone);
  if (!num) return null;
  const fmt = (n: number) => `${new Intl.NumberFormat("fr-DZ").format(Math.round(n))} DA`;
  const detail = params.lines
    .slice(0, 12)
    .map((l) => `- ${l.label} × ${l.qty}${l.unit ? ` ${l.unit}` : ""}${l.totalDa != null ? ` (${fmt(l.totalDa)})` : ""}`)
    .join("\n");
  const msg = [
    `Merci pour votre visite chez *${params.shop}* !`,
    `Reçu ${params.numero}${params.modePaiement ? ` · ${params.modePaiement}` : ""}`,
    detail,
    `*Total : ${fmt(params.totalDa)}*`,
  ].join("\n");
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
}
