import { normalizeText } from "./nlu-deterministic";

const aliases: Record<string, string[]> = {
  croissant: ["croissant", "croissants", "كرواسون"],
  eclair: ["eclair", "eclairs", "اكلير"],
  beurre: ["beurre", "zebda", "zabda", "zbda", "زبده", "الزبده"],
  farine: ["farine", "farina", "ferina", "فرينه", "الفرينه", "دقيق"],
  sucre: ["sucre", "skour", "soukar", "سكر", "السكر"],
  oeuf: ["oeuf", "oeufs", "bid", "bayd", "بيض", "البيض"],
  lait: ["lait", "halib", "حليب", "الحليب"],
  semoule: ["semoule", "smid", "سميد", "السميد"],
};
/** Correspondance unique seulement ; deux articles du même type restent ambigus. */
export function uniqueCatalogMatch<T extends { name: string }>(text: string, items: readonly T[]): T | null {
  const query = normalizeText(text);
  const words = query.split(" ");
  const matches = items.filter(item => {
    const name = normalizeText(item.name);
    if (name.length >= 3 && (` ${query} `).includes(` ${name} `)) return true;
    const first = name.split(" ")[0];
    const variants = Object.entries(aliases).find(([canonical, values]) => canonical === first || values.some(value => normalizeText(value) === first))?.[1];
    if (variants) return variants.some(v => words.includes(normalizeText(v)));
    return first.length >= 4 && words.includes(first);
  });
  return matches.length === 1 ? matches[0] : null;
}
