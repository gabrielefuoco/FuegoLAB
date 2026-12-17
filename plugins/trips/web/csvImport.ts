import { t } from "@/core/i18n/strings.it";

/**
 * Import dell'itinerario da CSV (ticket 179), portato da Viaggetto (`CsvImportModal.tsx` +
 * `constants/csv.ts`).
 *
 * Tutto puro: dal testo del file all'anteprima riga per riga, e dal piano d'importazione
 * alle chiamate che il componente farà. Il parser CSV è scritto qui (una sessantina di
 * righe) invece di aggiungere `papaparse` al monorepo: gestisce BOM, virgolette con `""`,
 * a-capo dentro i campi, CRLF e il separatore `;` che Excel italiano mette di suo.
 */

/** Le colonne del template, nello stesso ordine del file scaricabile da Viaggetto. */
export const ITINERARY_CSV_HEADERS = [
  "Giorno",
  "Ora Inizio",
  "Titolo Tappa",
  "Descrizione",
  "Location",
] as const;

export interface ParsedCsv {
  /** Intestazioni (senza spazi ai bordi). */
  fields: string[];
  /** Righe di dati, allineate a `fields`; le righe vuote sono scartate. */
  rows: string[][];
}

/** Il separatore della prima riga: virgola, punto e virgola o tab. Default: virgola. */
function detectDelimiter(text: string): string {
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = 0;
  for (const candidate of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i]!;
      if (ch === '"') {
        if (inQuotes && text[i + 1] === '"') i += 1;
        else inQuotes = !inQuotes;
        continue;
      }
      if (!inQuotes && (ch === "\n" || ch === "\r")) break;
      if (!inQuotes && ch === candidate) count += 1;
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Il CSV in righe e colonne (RFC 4180, con le indulgenze dei file veri): BOM rimosso,
 * `"…"` con `""` per le virgolette letterali, a-capo dentro i campi, CRLF o LF, righe
 * vuote ignorate. Non conosce il dominio: dice solo com'è fatta la griglia.
 */
export function parseCsv(input: string): ParsedCsv {
  const text = input.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  const closeRecord = () => {
    record.push(field);
    field = "";
    records.push(record);
    record = [];
  };

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      record.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      closeRecord();
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field.length > 0 || record.length > 0) closeRecord();

  const filled = records.filter((cells) => cells.some((cell) => cell.trim().length > 0));
  const [header, ...dataRows] = filled;
  const fields = (header ?? []).map((cell) => cell.trim());
  const rows = dataRows.map((cells) => fields.map((_, index) => (cells[index] ?? "").trim()));
  return { fields, rows };
}

/** Una riga valida, pronta per creare la tappa. */
export interface ItineraryImportRow {
  /** Il numero di riga nel file (per il messaggio d'errore: l'intestazione è la 1). */
  rowNumber: number;
  /** Giorno 1-based, come lo scrive il CSV. */
  day: number;
  timeSlot: string;
  activityTitle: string;
  description: string;
  location: string;
}

/** Una riga dell'anteprima: i campi come sono nel file, più gli errori trovati. */
export interface ImportPreviewRow {
  rowNumber: number;
  dayRaw: string;
  timeSlot: string;
  title: string;
  description: string;
  location: string;
  errors: string[];
  parsed?: ItineraryImportRow;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  /** Errore che invalida tutto il file (colonne mancanti, file vuoto). */
  error: string | null;
}

/**
 * Il testo del CSV → anteprima. Ogni riga con errori non produce `parsed`: l'import si
 * conferma solo se **tutte** le righe sono valide (come in Viaggetto: niente mezze
 * importazioni silenziose).
 */
export function previewItineraryCsv(text: string): ImportPreview {
  const { fields, rows } = parseCsv(text);
  const missing = ITINERARY_CSV_HEADERS.filter((header) => !fields.includes(header));
  if (missing.length > 0) {
    return {
      rows: [],
      error: t("trips.csvMissingColumns", { columns: missing.join(", ") }),
    };
  }
  if (rows.length === 0) {
    return { rows: [], error: t("trips.csvEmpty") };
  }

  const columnOf = (header: (typeof ITINERARY_CSV_HEADERS)[number]) =>
    fields.indexOf(header);

  const preview: ImportPreviewRow[] = rows.map((cells, index) => {
    const get = (header: (typeof ITINERARY_CSV_HEADERS)[number]) =>
      (cells[columnOf(header)] ?? "").trim();

    const dayRaw = get("Giorno");
    const timeSlot = get("Ora Inizio");
    const title = get("Titolo Tappa");
    const description = get("Descrizione");
    const location = get("Location");

    const errors: string[] = [];
    const day = Number.parseInt(dayRaw, 10);
    if (!dayRaw || Number.isNaN(day) || day < 1) errors.push(t("trips.csvDayInvalid"));
    if (!title) errors.push(t("trips.csvTitleRequired"));

    const rowNumber = index + 2;
    const parsed =
      errors.length === 0
        ? { rowNumber, day, timeSlot, activityTitle: title, description, location }
        : undefined;

    return {
      rowNumber,
      dayRaw,
      timeSlot,
      title,
      description,
      location,
      errors,
      ...(parsed ? { parsed } : {}),
    };
  });

  return { rows: preview, error: null };
}

/** Una tappa da creare: `daySlot` è l'indice del giorno nella lista **finale**. */
export interface ImportPlanStage {
  daySlot: number;
  timeSlot: string;
  activityTitle: string;
  description: string | null;
  locationAddress: string | null;
}

export interface ImportPlan {
  /** I giorni nuovi da creare in coda («Giorno 4», «Giorno 5»…), in ordine. */
  newDayTitles: string[];
  /** Le tappe, nell'ordine delle righe del file. */
  stages: ImportPlanStage[];
}

/**
 * Dal CSV al piano: i giorni che mancano si creano in coda con il nome «Giorno N»
 * (quelli che esistono si riusano), e ogni riga diventa una tappa del suo giorno. Come in
 * Viaggetto: la tappa si accoda al giorno, non lo sostituisce.
 */
export function planItineraryImport(
  rows: readonly ItineraryImportRow[],
  existingDayCount: number,
): ImportPlan {
  const maxDay = rows.reduce((max, row) => Math.max(max, row.day), 0);
  const newDayTitles: string[] = [];
  for (let index = existingDayCount + 1; index <= maxDay; index += 1) {
    newDayTitles.push(`Giorno ${index}`);
  }
  const stages: ImportPlanStage[] = rows
    .map((row) => ({
      daySlot: row.day - 1,
      timeSlot: row.timeSlot.trim(),
      activityTitle: row.activityTitle.trim(),
      description: row.description.trim() || null,
      locationAddress: row.location.trim() || null,
    }))
    .filter((stage) => stage.daySlot >= 0 && stage.activityTitle.length > 0);
  return { newDayTitles, stages };
}
