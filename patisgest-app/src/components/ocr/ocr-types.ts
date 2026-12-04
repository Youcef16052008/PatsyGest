import type { ExpenseBillCategory } from "@/lib/patisgest-store";

export type DemoAutoStockItem = {
  articleId: string;
  nom: string;
  unite: string;
  prixAchatUnitaireDa: number;
  quantite: number;
  estNouveau?: boolean;
};

export type DemoExpenseBillInput = {
  siteId?: string;
  category: ExpenseBillCategory;
  amountDa: number;
  label: string;
  supplierName?: string;
  date?: string;
  invoicePhotoUrl?: string;
  fileSizeBytes?: number;
};

export type OcrLineInfo = {
  text: string;
  score: number;
};

export type ScanDocumentMode = "auto" | "facture" | "bon_livraison" | "ticket";

export type InvoicePhotoIntakeProps = {
  siteId?: string;
  onSuccess?: () => void;
  onDemoAutoStock?: (items: DemoAutoStockItem[]) => void;
  onDemoRecordExpense?: (input: DemoExpenseBillInput) => void;
};

export const DOC_TYPE_LABELS: Record<ScanDocumentMode, string> = {
  auto: "Détection automatique",
  facture: "Facture fournisseur",
  bon_livraison: "Bon de livraison",
  ticket: "Ticket de caisse marché",
};

export const PRESET_LABELS = [
  "Farine 25kg 95DA/kg",
  "Beurre 10kg 950DA/kg",
  "Sucre 50kg 88DA/kg",
  "Amandes 5kg 1900DA/kg",
];
