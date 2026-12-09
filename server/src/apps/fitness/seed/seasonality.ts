// Mappa statica italiana della stagionalita' ortofrutticola (calendari MASAF / Coldiretti).
// Le regole piu' specifiche precedono quelle piu' generiche per evitare collisioni di prefisso.

export interface SeasonRule {
  readonly pattern: RegExp;
  readonly months: readonly number[];
}

export const ITALIAN_SEASONALITY_RULES: readonly SeasonRule[] = [
  // Multi-word / specifici prima dei generici
  { pattern: /\bfiori di zucca\b/, months: [5, 6, 7, 8, 9] },
  { pattern: /\bfichi d\s*india\b/, months: [8, 9, 10] },
  { pattern: /\bmele cotogne\b/, months: [9, 10, 11] },
  { pattern: /\bmelone\b.*\binverno\b/, months: [1, 2, 11, 12] },
  { pattern: /\bpatate novelle\b/, months: [4, 5, 6] },
  { pattern: /\bfunghi porcini\b/, months: [9, 10, 11] },
  { pattern: /\bbroccoletti\b|\bcime di rapa\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bcavoli di bruxelles\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bcavolo cappuccio\b/, months: [1, 2, 3, 4, 10, 11, 12] },
  { pattern: /\bcavolo verza\b|\bverza\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bcavolo broccolo\b|\bbroccol[oi]\b/, months: [1, 2, 3, 10, 11, 12] },

  // Ortaggi
  { pattern: /\bagretti\b/, months: [3, 4, 5] },
  { pattern: /\basparagi\b/, months: [3, 4, 5, 6] },
  { pattern: /\bbarbabietol[ae]\b/, months: [1, 2, 3, 9, 10, 11, 12] },
  { pattern: /\bbiet[ae]\b|\bbietol[ae]\b/, months: [1, 2, 3, 4, 5, 9, 10, 11, 12] },
  { pattern: /\bcarciof[oi]\b/, months: [1, 2, 3, 4, 5, 11, 12] },
  { pattern: /\bcardi\b/, months: [1, 2, 11, 12] },
  { pattern: /\bcavolfiore\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bcetriol[oi]\b/, months: [6, 7, 8, 9] },
  { pattern: /\bcicoria\b/, months: [1, 2, 3, 4, 10, 11, 12] },
  { pattern: /\bfagiolini\b/, months: [5, 6, 7, 8, 9] },
  { pattern: /\bfave\b/, months: [4, 5, 6] },
  { pattern: /\bfinocch[io]+\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bindivia\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\blattug(a|hino)\b/, months: [4, 5, 6, 7, 8, 9, 10] },
  { pattern: /\bmelanzan[ae]\b/, months: [6, 7, 8, 9, 10] },
  { pattern: /\bpeperon[ei]\b/, months: [6, 7, 8, 9, 10] },
  { pattern: /\bpiselli\b/, months: [4, 5, 6] },
  { pattern: /\bpomodor(i|o|ini)\b/, months: [6, 7, 8, 9] },
  { pattern: /\bporr[oi]\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bradicchio\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\brap[ae]\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bravanell[oi]\b/, months: [4, 5, 6, 7, 8, 9] },
  { pattern: /\brucola\b|\brughetta\b/, months: [4, 5, 6, 7, 8, 9, 10] },
  { pattern: /\bscarola\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bsedano\b/, months: [1, 2, 3, 4, 9, 10, 11, 12] },
  { pattern: /\bspinaci\b/, months: [1, 2, 3, 4, 10, 11, 12] },
  { pattern: /\btopinambur\b/, months: [1, 2, 3, 10, 11, 12] },
  { pattern: /\bzucca\b/, months: [9, 10, 11, 12] },
  { pattern: /\bzucchin[ae]\b/, months: [5, 6, 7, 8, 9] },

  // Frutta
  { pattern: /\balbicocc(a|he)\b/, months: [6, 7, 8] },
  { pattern: /\bamaren[ae]\b/, months: [6, 7] },
  { pattern: /\baranc(e|ia)\b/, months: [1, 2, 3, 4, 11, 12] },
  { pattern: /\bcastagn[ae]\b/, months: [10, 11, 12] },
  { pattern: /\bciliegi?[ae]\b/, months: [5, 6, 7] },
  { pattern: /\bclementin[ae]\b/, months: [1, 2, 11, 12] },
  { pattern: /\bcocomero\b|\banguria\b/, months: [6, 7, 8, 9] },
  { pattern: /\bfich[io]\b/, months: [6, 7, 8, 9] },
  { pattern: /\bfragol[ae]\b/, months: [4, 5, 6] },
  { pattern: /\bkiwi\b/, months: [1, 2, 3, 4, 11, 12] },
  { pattern: /\blampon[ei]\b/, months: [6, 7, 8, 9] },
  { pattern: /\blimon[ei]\b/, months: [1, 2, 3, 4, 5, 10, 11, 12] },
  { pattern: /\bloti\b|\bkaki\b|\bcachi\b/, months: [10, 11, 12] },
  { pattern: /\bmandaranc[io]\b/, months: [1, 2, 11, 12] },
  { pattern: /\bmandarin[oi]\b/, months: [1, 2, 3, 11, 12] },
  { pattern: /\bmelagran[ae]\b|\bmelograno\b/, months: [9, 10, 11] },
  { pattern: /\bmel[ae]\b/, months: [1, 2, 3, 9, 10, 11, 12] },
  { pattern: /\bmelon[ei]\b/, months: [6, 7, 8, 9] },
  { pattern: /\bmirtill[oi]\b/, months: [6, 7, 8, 9] },
  { pattern: /\bmora di rovo\b|\bmore\b/, months: [7, 8, 9] },
  { pattern: /\bnespol[ae]\b/, months: [4, 5, 6] },
  { pattern: /\bper[ae]\b/, months: [1, 2, 8, 9, 10, 11, 12] },
  { pattern: /\bpesc(a|he|henoci)\b/, months: [6, 7, 8, 9] },
  { pattern: /\bpompelm[oi]\b/, months: [1, 2, 3, 4, 11, 12] },
  { pattern: /\bprugn[ae]\b|\bsusin[ae]\b/, months: [6, 7, 8, 9] },
  { pattern: /\bribes\b/, months: [6, 7, 8] },
  { pattern: /\buva\b/, months: [8, 9, 10, 11] },
];

const PRODUCE_CATEGORIES = new Set([
  "verdure e ortaggi",
  "frutta",
  "legumi",
  "verdura",
  "frutta fresca",
  "ortaggi",
]);

const NON_FRESH_PATTERN =
  /\b(disidratat[oaie]|secch[ei]|secc[oa]|sciroppat[oaie]|candit[oaie]|surgelat[oaie]|succo|conserva|passata|pelati|salamoia|in scatola|in busta|fritt[oaie]|patatine|confettur[ae]|marmellat[ae]|nettare|cocktail)\b/;

function normalizeItalianText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Risolve i mesi di stagionalita' italiana (1..12) per ortofrutticoli freschi.
 * Ritorna null per trasformati, conservati, non stagionali o categorie non ortofrutticole.
 */
export function resolveSeasonMonths(
  name: string,
  category?: string | null,
): number[] | null {
  if (category) {
    const normCat = normalizeItalianText(category);
    if (!PRODUCE_CATEGORIES.has(normCat)) {
      return null;
    }
  }

  const normName = normalizeItalianText(name);
  if (!normName || NON_FRESH_PATTERN.test(normName)) {
    return null;
  }

  for (const rule of ITALIAN_SEASONALITY_RULES) {
    if (rule.pattern.test(normName)) {
      return [...rule.months];
    }
  }
  return null;
}

export function formatSeasonMonthsJson(
  name: string,
  category?: string | null,
): string | null {
  const months = resolveSeasonMonths(name, category);
  return months ? JSON.stringify(months) : null;
}
