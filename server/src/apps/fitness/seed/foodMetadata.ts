export type PrepState = "raw" | "cooked" | null;
export type DisplayUnit = "g" | "ml";

const COOKED_PATTERN =
  /\b(cott[oaie]|bollit[oaie]|bollt[ea]|lessat[oaie]|less[oa]|arrost[oaie]|arrostit[oaie]|grigliat[oaie]|al forno|in padella|al microonde|al vapore|stufat[oaie]|brasat[oaie]|fritt[oaie]|saltat[oaie]|alla piastra|al cartoccio|precott[oaie])\b/i;

const RAW_KEYWORD_PATTERN = /\bcrud[oaie]\b/i;
const FRESH_KEYWORD_PATTERN = /\bfresch[oaie]\b/i;

const CURED_MEAT_PATTERN = /\bprosciutto\b/i;

const RAW_FRESH_CATEGORIES = new Set([
  "verdure e ortaggi",
  "frutta",
  "prodotti della pesca",
  "carni fresche",
  "pesce",
  "verdura",
]);

/**
 * Deduce lo stato di preparazione dal nome/categoria alimentare.
 * Gestisce i falsi positivi noti (es. "Prosciutto crudo", "Biscotti", "Caciottina fresca").
 */
export function inferPrepState(
  name: string,
  category?: string | null,
): PrepState {
  if (CURED_MEAT_PATTERN.test(name)) {
    return null;
  }
  if (COOKED_PATTERN.test(name)) {
    return "cooked";
  }
  if (RAW_KEYWORD_PATTERN.test(name)) {
    return "raw";
  }
  if (FRESH_KEYWORD_PATTERN.test(name)) {
    const normCat = category?.trim().toLowerCase() ?? "";
    if (!normCat || RAW_FRESH_CATEGORIES.has(normCat)) {
      return "raw";
    }
  }
  return null;
}

export interface LiquidProps {
  densityGPerMl: number | null;
  displayUnit: DisplayUnit;
}

const NON_LIQUID_PATTERN =
  /\b(in polvere|condensato|panini|cioccolato|gelato|fior di latte|da latte|yogurt|sott'olio|sottolio|aglio,?\s*olio|burro|lardo|strutto|sego|margarina)\b/i;

/**
 * Deduce unita' di visualizzazione ('g' | 'ml') e densita' (g/ml) per liquidi e oli.
 */
export function inferLiquidProps(
  name: string,
  category?: string | null,
): LiquidProps {
  if (NON_LIQUID_PATTERN.test(name)) {
    return { densityGPerMl: null, displayUnit: "g" };
  }

  const normCat = category?.trim().toLowerCase() ?? "";

  // Oli vegetali / olio di oliva / olio di fegato
  if (
    (normCat === "oli e grassi" || normCat === "grassi e oli" || !normCat) &&
    /\b(olio|olii)\b/i.test(name)
  ) {
    return { densityGPerMl: 0.915, displayUnit: "ml" };
  }

  // Latte fluido (CREA nota: 1L latte pesa mediamente 1030g)
  if (/\blatte\b/i.test(name)) {
    return { densityGPerMl: 1.03, displayUnit: "ml" };
  }

  // Bevande alcoliche
  if (
    normCat === "bevande alcoliche" ||
    /\b(vino|birra|spumante|liquor[ei]|grappa|brandy|whisky|vermouth|marsala|aperitivo)\b/i.test(
      name,
    )
  ) {
    return { densityGPerMl: 0.99, displayUnit: "ml" };
  }

  // Succhi, spremute, bibite, bevande vegetali, brodo
  if (
    /\b(succo|spremuta|nettare|aranciata|cola|bevanda|brodo|aceto)\b/i.test(
      name,
    )
  ) {
    const isSweetJuice = /\b(succo|spremuta|nettare|aranciata|cola)\b/i.test(
      name,
    );
    return { densityGPerMl: isSweetJuice ? 1.04 : 1.0, displayUnit: "ml" };
  }

  return { densityGPerMl: null, displayUnit: "g" };
}

/**
 * Normalizza numeri in formato italiano/CSV:
 * - "tr" (tracce CREA) -> 0
 * - separatore decimale "," -> "."
 * - ritorna null se vuoto o non numerico (mai NaN).
 */
export function parseCreaNumeric(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === "tr") return 0;

  // Se c'e' sia punto che virgola, assume "." come migliaia e "," come decimale; altrimenti "," -> "."
  const normalized =
    trimmed.includes(",") && trimmed.includes(".")
      ? trimmed.replace(/\./g, "").replace(",", ".")
      : trimmed.replace(",", ".");

  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}
