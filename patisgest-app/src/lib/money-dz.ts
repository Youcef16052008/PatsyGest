/**
 * Noyau mathématique monétaire exact en centimes entiers (Dinar algérien — DZD).
 *
 * 100 % pur : zéro dépendance DOM, Next.js, React ou Supabase.
 * Tous les arrondis suivent la règle PostgreSQL `ROUND(numeric, 2)`
 * (demi-centime arrondi loin de zéro — half-up).
 *
 * Invariants garantis :
 *  - `Σ allocateProportionallyCents(total, weights) === total` (méthode du plus fort reste)
 *  - `Σ bucket.htCents + Σ bucket.tvaCents === netTtcCents`
 *  - `totalPayableWithTimbreCents === netTtcCents + timbreCents`
 */

const BIGINT_ZERO = BigInt(0);
const BIGINT_TWO = BigInt(2);
const BIGINT_TEN = BigInt(10);
const BIGINT_HUNDRED = BigInt(100);

export const STAMP_EXEMPTION_THRESHOLD_CENTS = 30_000; // 300,00 DA
export const STAMP_MIN_CENTS = 500; // 5,00 DA
export const STAMP_TIER1_MAX_CENTS = 3_000_000; // 30 000,00 DA (1 %)
export const STAMP_TIER2_MAX_CENTS = 10_000_000; // 100 000,00 DA (1,5 %)
export const STAMP_CAP_LF2027_CENTS = 1_000_000; // 10 000,00 DA (LF 2027)

type DecimalExact = { negative: boolean; coefficient: bigint; scale: number };

function pow10(scale: number): bigint {
  return BIGINT_TEN ** BigInt(scale);
}

/** Convertit un nombre JS fini en fraction décimale exacte `{ negative, coefficient, scale }`. */
function toExactDecimal(value: number): DecimalExact {
  if (!Number.isFinite(value) || value === 0) {
    return { negative: false, coefficient: BIGINT_ZERO, scale: 0 };
  }
  const negative = value < 0;
  const absStr = Math.abs(value).toString().toLowerCase();
  const [mantissa, expText] = absStr.split("e");
  const exponent = expText ? Number(expText) : 0;
  const [intPart, fracPart = ""] = mantissa.split(".");
  let coefficient = BigInt(intPart + fracPart);
  let scale = fracPart.length - exponent;
  if (scale < 0) {
    coefficient *= pow10(-scale);
    scale = 0;
  }
  return { negative, coefficient, scale };
}

/** Arrondi exact `round(num / den)` half-away-from-zero pour des entiers positifs ou nuls. */
export function roundRatioHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= BIGINT_ZERO) return BIGINT_ZERO;
  const neg = numerator < BIGINT_ZERO;
  const absNum = neg ? -numerator : numerator;
  const rounded = (BIGINT_TWO * absNum + denominator) / (BIGINT_TWO * denominator);
  return neg ? -rounded : rounded;
}

/** Convertit un montant en DA vers des centimes entiers exacts (half-up, protégé NaN/Infinity). */
export function daToCents(da: number): number {
  if (!Number.isFinite(da) || da === 0) return 0;
  const d = toExactDecimal(da);
  if (d.scale <= 2) {
    const scaled = d.coefficient * pow10(2 - d.scale);
    const val = Number(d.negative ? -scaled : scaled);
    return val === 0 ? 0 : val;
  }
  const rounded = roundRatioHalfUpBigInt(d.coefficient, pow10(d.scale - 2));
  const val = Number(d.negative ? -rounded : rounded);
  return val === 0 ? 0 : val;
}

/** Convertit des centimes entiers en nombre DA exact à 2 décimales. */
export function centsToDa(cents: number): number {
  if (!Number.isFinite(cents) || cents === 0) return 0;
  const rounded = Math.round(cents);
  return rounded === 0 ? 0 : rounded / 100;
}

/** Arrondi à 2 décimales conforme à PostgreSQL `ROUND(numeric, 2)` (half-away-from-zero). */
export function roundHalfUp(value: number): number {
  return centsToDa(daToCents(value));
}

/** Arrondi exact `qte × puHT` et `qte × puHT × (1 + tva/100)` en centimes entiers (BigInt). */
export function computeLineAmountsCents(
  qte: number,
  prixHT: number,
  tvaPct: number,
): { htCents: number; tvaCents: number; ttcCents: number; unitTtcCents: number } {
  if (!Number.isFinite(qte) || !Number.isFinite(prixHT) || !Number.isFinite(tvaPct)) {
    return { htCents: 0, tvaCents: 0, ttcCents: 0, unitTtcCents: 0 };
  }
  const q = toExactDecimal(qte);
  const p = toExactDecimal(prixHT);
  const t = toExactDecimal(tvaPct);
  const qSign = q.negative ? BigInt(-1) : BigInt(1);
  const pSign = p.negative ? BigInt(-1) : BigInt(1);
  const sign = qSign * pSign;

  const denQP = pow10(q.scale + p.scale);
  const denFull = denQP * pow10(t.scale);
  const tvaSigned = t.negative ? -t.coefficient : t.coefficient;
  const ttcFactor = BIGINT_HUNDRED * pow10(t.scale) + tvaSigned;

  const htBig = roundRatioHalfUpBigInt(sign * q.coefficient * p.coefficient * BIGINT_HUNDRED, denQP);
  const ttcBig = roundRatioHalfUpBigInt(sign * q.coefficient * p.coefficient * ttcFactor, denFull);
  const unitTtcBig = roundRatioHalfUpBigInt(pSign * p.coefficient * ttcFactor, pow10(p.scale + t.scale));

  const htCents = Number(htBig);
  const ttcCents = Number(ttcBig);
  return {
    htCents,
    tvaCents: ttcCents - htCents,
    ttcCents,
    unitTtcCents: Number(unitTtcBig),
  };
}

/**
 * Répartit exactement `totalCents` selon `weights` via la méthode du plus fort reste
 * (Largest Remainder Method / Hamilton).
 * Garantit strictement : `sum(result) === Math.trunc(totalCents)` lorsque au moins un poids > 0.
 */
export function allocateProportionallyCents(totalCents: number, weights: readonly number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const total = Math.round(Number.isFinite(totalCents) ? totalCents : 0);
  if (total === 0) return new Array<number>(n).fill(0);

  const negative = total < 0;
  const absTotal = BigInt(Math.abs(total));
  const cleanWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const decWeights = cleanWeights.map((w) => toExactDecimal(w));
  const maxScale = decWeights.reduce((m, d) => (d.scale > m ? d.scale : m), 0);
  const intWeights = decWeights.map((d) => d.coefficient * pow10(maxScale - d.scale));
  const sumWeights = intWeights.reduce((acc, w) => acc + w, BIGINT_ZERO);

  if (sumWeights <= BIGINT_ZERO) {
    return new Array<number>(n).fill(0);
  }

  const quotients: bigint[] = [];
  const remainders: Array<{ index: number; rem: bigint; weight: bigint }> = [];
  let assigned = BIGINT_ZERO;

  for (let i = 0; i < n; i++) {
    const num = absTotal * intWeights[i];
    const q = num / sumWeights;
    const rem = num % sumWeights;
    quotients.push(q);
    assigned += q;
    remainders.push({ index: i, rem, weight: intWeights[i] });
  }

  let leftover = absTotal - assigned;
  if (leftover > BIGINT_ZERO) {
    remainders.sort((a, b) => {
      if (b.rem !== a.rem) return b.rem > a.rem ? 1 : -1;
      if (b.weight !== a.weight) return b.weight > a.weight ? 1 : -1;
      return a.index - b.index;
    });
    for (let i = 0; i < remainders.length && leftover > BIGINT_ZERO; i++) {
      if (remainders[i].weight <= BIGINT_ZERO) continue;
      quotients[remainders[i].index] += BigInt(1);
      leftover -= BigInt(1);
    }
  }

  return quotients.map((q) => {
    const v = Number(negative ? -q : q);
    return v === 0 ? 0 : v;
  });
}

/**
 * Droit de timbre Algérie (Code du Timbre Art. 100, LF 2025–2027) calculé en centimes entiers.
 * - `< 300 DA` → 0 DA
 * - `300..30 000 DA` → `ceil(1 %, min 5 DA)` (en DA entiers, puis converti en centimes)
 * - `30 000,01..100 000 DA` → `ceil(1,5 %)`
 * - `> 100 000 DA` → `min(ceil(2 %), 10 000 DA)`
 */
export function calculateStampDutyCents(cashPartCents: number): number {
  const cash = Math.round(Number.isFinite(cashPartCents) ? cashPartCents : 0);
  if (cash < STAMP_EXEMPTION_THRESHOLD_CENTS) return 0;

  // Taux en dixièmes de pourcent : 10 = 1.0 %, 15 = 1.5 %, 20 = 2.0 %
  // Pour obtenir ceil(montant_da * rate_pct / 100) en dinars entiers :
  // montant_cents * rate_tenths / (100 * 100 * 10) = montant_cents * rate_tenths / 100_000
  const rateTenths =
    cash <= STAMP_TIER1_MAX_CENTS ? BigInt(10) : cash <= STAMP_TIER2_MAX_CENTS ? BigInt(15) : BigInt(20);
  const numerator = BigInt(cash) * rateTenths;
  const denominator = BigInt(100_000);
  const ceilDa = (numerator + denominator - BigInt(1)) / denominator;
  const rawCents = Number(ceilDa) * 100;
  const withMin = Math.max(STAMP_MIN_CENTS, rawCents);
  return Math.min(STAMP_CAP_LF2027_CENTS, withMin);
}

/** Calcule le HT exact à partir d'un TTC en centimes et d'un taux de TVA (ex. 0, 9, 19). */
export function ttcCentsToHtCents(ttcCents: number, tvaPct: number): number {
  if (!Number.isFinite(ttcCents) || ttcCents === 0) return 0;
  const t = toExactDecimal(Math.max(0, Number.isFinite(tvaPct) ? tvaPct : 0));
  const denom = BIGINT_HUNDRED * pow10(t.scale) + t.coefficient;
  return Number(roundRatioHalfUpBigInt(BigInt(Math.round(ttcCents)) * BIGINT_HUNDRED * pow10(t.scale), denom));
}

export interface CartFinancialLineInput {
  qte: number;
  prixHT: number;
  tvaPct: number;
  /** Optionnel : prix unitaire TTC figé hors-ligne. */
  prixTtcFigeDa?: number;
}

export interface CartFinancialMixedBoxInput {
  fixedBoxPriceDa: number;
  packagingDa: number;
  componentsTotalDa: number;
}

export interface CartFinancialSplitInput {
  mode: string;
  amountDa: number;
}

export interface CartFinancialsInput {
  lines: readonly CartFinancialLineInput[];
  mixedBoxes?: readonly CartFinancialMixedBoxInput[];
  manualPackagingDa?: number;
  manualDiscountDa?: number;
  modePaiement?: string;
  splitPayments?: readonly CartFinancialSplitInput[];
  includeStampDuty?: boolean;
  isCredit?: boolean;
}

export interface VatBucketFinancials {
  tvaPct: number;
  grossTtcCents: number;
  discountTtcCents: number;
  netTtcCents: number;
  htCents: number;
  tvaCents: number;
}

export interface CartFinancialsResult {
  grossLinesTtcCents: number;
  grossLinesHtCents: number;
  mixedBoxMarkupCents: number;
  mixedBoxDiscountCents: number;
  packagingTotalCents: number;
  grossTotalTtcCents: number;
  discountAppliedCents: number;
  netTtcCents: number;
  netHtCents: number;
  netTvaCents: number;
  buckets: VatBucketFinancials[];
  cashFractionCents: number;
  timbreCents: number;
  totalPayableWithTimbreCents: number;
}

/**
 * Calcule intégralement un panier en centimes entiers :
 *  - lignes produits (HT/TTC exact)
 *  - majorations/remises de boîtes mixtes autonomes
 *  - emballages cumulatifs (TVA 0 %)
 *  - ventilation de remise au plus fort reste par taux de TVA (0 %, 9 %, 19 %, etc.)
 *  - invariant strict : `Σ bucket.htCents + Σ bucket.tvaCents === netTtcCents`
 *  - droit de timbre LF 2025–2027 sur la seule fraction espèces
 */
export function calculateCartFinancials(input: CartFinancialsInput): CartFinancialsResult {
  let grossLinesHtCents = 0;
  let grossLinesTtcCents = 0;
  const grossByTva = new Map<number, number>();

  for (const line of input.lines) {
    if (!Number.isFinite(line.qte) || line.qte <= 0) continue;
    const tvaPct = Number.isFinite(line.tvaPct) && line.tvaPct >= 0 ? roundHalfUp(line.tvaPct) : 0;
    let htCents: number;
    let ttcCents: number;
    if (line.prixTtcFigeDa !== undefined && Number.isFinite(line.prixTtcFigeDa) && line.prixTtcFigeDa > 0) {
      const m = computeLineAmountsCents(line.qte, line.prixTtcFigeDa, 0);
      ttcCents = m.ttcCents;
      htCents = ttcCentsToHtCents(ttcCents, tvaPct);
    } else if (Number.isFinite(line.prixHT) && line.prixHT > 0) {
      const m = computeLineAmountsCents(line.qte, line.prixHT, tvaPct);
      htCents = m.htCents;
      ttcCents = m.ttcCents;
    } else {
      continue;
    }
    grossLinesHtCents += htCents;
    grossLinesTtcCents += ttcCents;
    grossByTva.set(tvaPct, (grossByTva.get(tvaPct) ?? 0) + ttcCents);
  }

  let mixedBoxMarkupCents = 0;
  let mixedBoxDiscountCents = 0;
  let mixedBoxPackagingCents = 0;
  for (const box of input.mixedBoxes ?? []) {
    const pkg = Math.max(0, daToCents(box.packagingDa));
    const comp = Math.max(0, daToCents(box.componentsTotalDa));
    const fixed = Math.max(0, daToCents(box.fixedBoxPriceDa));
    mixedBoxPackagingCents += pkg;
    if (fixed > 0) {
      const diff = fixed - comp;
      if (diff > 0) mixedBoxMarkupCents += diff;
      else if (diff < 0) mixedBoxDiscountCents += -diff;
    }
  }

  const manualPackagingCents = Math.max(0, daToCents(input.manualPackagingDa ?? 0));
  const packagingTotalCents = manualPackagingCents + mixedBoxPackagingCents + mixedBoxMarkupCents;
  if (packagingTotalCents > 0) {
    grossByTva.set(0, (grossByTva.get(0) ?? 0) + packagingTotalCents);
  }

  const grossTotalTtcCents = grossLinesTtcCents + packagingTotalCents;
  const rawDiscountCents = Math.max(0, daToCents(input.manualDiscountDa ?? 0)) + mixedBoxDiscountCents;
  const discountAppliedCents = Math.min(rawDiscountCents, grossTotalTtcCents);
  const netTtcCents = grossTotalTtcCents - discountAppliedCents;

  // Produits d'abord, emballage/majoration 0 % ensuite si surplus
  const remOnProdCents = Math.min(discountAppliedCents, grossLinesTtcCents);
  const remOnPkgCents = discountAppliedCents - remOnProdCents;

  const tvaRates = [...grossByTva.keys()].sort((a, b) => b - a);
  const prodWeights = tvaRates.map((r) => {
    const g = grossByTva.get(r) ?? 0;
    if (r === 0) return Math.max(0, g - packagingTotalCents);
    return g;
  });
  const allocatedProdDiscounts =
    remOnProdCents > 0 ? allocateProportionallyCents(remOnProdCents, prodWeights) : tvaRates.map(() => 0);

  let netHtCents = 0;
  let netTvaCents = 0;
  const buckets: VatBucketFinancials[] = [];

  for (let i = 0; i < tvaRates.length; i++) {
    const tvaPct = tvaRates[i];
    const grossTtcCents = grossByTva.get(tvaPct) ?? 0;
    const discountTtcCents =
      allocatedProdDiscounts[i] + (tvaPct === 0 ? remOnPkgCents : 0);
    const bucketNetTtc = Math.max(0, grossTtcCents - discountTtcCents);
    const htCents = tvaPct === 0 ? bucketNetTtc : ttcCentsToHtCents(bucketNetTtc, tvaPct);
    const tvaCents = bucketNetTtc - htCents;
    netHtCents += htCents;
    netTvaCents += tvaCents;
    buckets.push({ tvaPct, grossTtcCents, discountTtcCents, netTtcCents: bucketNetTtc, htCents, tvaCents });
  }

  // Fraction espèces pour droit de timbre LF 2025–2027
  let cashFractionCents = 0;
  if (!input.isCredit) {
    const splits = input.splitPayments ?? [];
    if (splits.length > 0) {
      cashFractionCents = splits
        .filter((s) => isCashModeLabel(s.mode))
        .reduce((acc, s) => acc + Math.max(0, daToCents(s.amountDa)), 0);
    } else if (isCashModeLabel(input.modePaiement ?? "especes")) {
      cashFractionCents = netTtcCents;
    }
  }

  const includeStamp = input.includeStampDuty === true;
  const timbreCents = includeStamp ? calculateStampDutyCents(cashFractionCents) : 0;

  return {
    grossLinesTtcCents,
    grossLinesHtCents,
    mixedBoxMarkupCents,
    mixedBoxDiscountCents,
    packagingTotalCents,
    grossTotalTtcCents,
    discountAppliedCents,
    netTtcCents,
    netHtCents,
    netTvaCents,
    buckets,
    cashFractionCents,
    timbreCents,
    totalPayableWithTimbreCents: netTtcCents + timbreCents,
  };
}

function isCashModeLabel(raw: string): boolean {
  const m = raw.trim().toLowerCase();
  return m === "especes" || m === "espèces" || m === "espece" || m === "cash" || m === "liquide";
}

export interface SplitPaymentValidationResult {
  ok: boolean;
  splitsTotalCents: number;
  cashPartCents: number;
  timbreCents: number;
  expectedPayableCents: number;
  deltaCents: number;
  erreur?: string;
}

/**
 * Valide un paiement mixte en incluant le timbre fiscal applicable sur la fraction espèces.
 * Élimine le décalage d'arrondi de 1 % lors des paiements mixtes espèces + CIB/BaridiMob.
 */
export function validateSplitPaymentsWithStamp(params: {
  netTtcCents: number;
  splitPayments: readonly CartFinancialSplitInput[];
  includeStampDuty?: boolean;
  toleranceCents?: number;
}): SplitPaymentValidationResult {
  const tolerance = Math.max(0, Math.round(params.toleranceCents ?? 0));
  const net = Math.max(0, Math.round(params.netTtcCents));
  let splitsTotalCents = 0;
  let cashPartCents = 0;

  for (const s of params.splitPayments) {
    const cents = Math.max(0, daToCents(s.amountDa));
    if (cents <= 0) continue;
    splitsTotalCents += cents;
    if (isCashModeLabel(s.mode)) cashPartCents += cents;
  }

  const timbreCents = params.includeStampDuty ? calculateStampDutyCents(cashPartCents) : 0;
  const expectedPayableCents = net + timbreCents;
  const deltaCents = splitsTotalCents - expectedPayableCents;
  const ok = Math.abs(deltaCents) <= tolerance;

  return {
    ok,
    splitsTotalCents,
    cashPartCents,
    timbreCents,
    expectedPayableCents,
    deltaCents,
    ...(ok
      ? {}
      : {
          erreur:
            `La somme des paiements (${centsToDa(splitsTotalCents)} DA) ne correspond pas au total à payer ` +
            `(${centsToDa(expectedPayableCents)} DA${timbreCents > 0 ? `, dont ${centsToDa(timbreCents)} DA de timbre` : ""}).`,
        }),
  };
}

/**
 * P2-6 : parsage d'un montant DA saisi dans un formulaire (tiroir, plafonds).
 * Sémantique VOLONTAirement identique au parse historique de
 * `configurerSecuriteCaisseAction` (virgule décimale DZ acceptée) ; la
 * validation de plage (min/max) reste à la charge de l'appelant.
 * Modes de sortie sûrs : `"1250,50"` → 1250.5 ; `"1.500,50"` (séparateur de
 * milliers) → NaN → l'appelant rejette avec un message explicite ; jamais de
 * valeur fausse silencieuse.
 */
export function parseMontantFormulaire(raw: string): number {
  return Number(String(raw ?? "").trim().replace(",", "."));
}
