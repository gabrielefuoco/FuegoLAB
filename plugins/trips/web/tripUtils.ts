import type { TripDay, TripDocument, TripStage } from "../types";

/**
 * Regole pure della vista Viaggio (sola lettura): ordine di giorni e tappe,
 * collisioni orarie, anteprima descrizione, link Maps e URL foto luogo.
 */

// ── ordine e raggruppamento ────────────────────────────────────────────────────

/** Giorni in ordine: `sortOrder`, poi creazione, poi id (come fa il servizio). */
export function sortDays(days: readonly TripDay[]): TripDay[] {
  return [...days].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

/** Tappe in ordine: `sortOrder`, poi creazione, poi id. */
export function sortStages(stages: readonly TripStage[]): TripStage[] {
  return [...stages].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

/** Le tappe di ogni giorno, già ordinate. I giorni senza tappe non compaiono. */
export function groupStagesByDay(
  stages: readonly TripStage[],
): Record<string, TripStage[]> {
  const map: Record<string, TripStage[]> = {};
  for (const stage of sortStages(stages)) {
    (map[stage.dayId] ??= []).push(stage);
  }
  return map;
}

/** I documenti di ogni tappa (dal più recente, come li restituisce il servizio). */
export function groupDocumentsByStage(
  documents: readonly TripDocument[],
): Record<string, TripDocument[]> {
  const map: Record<string, TripDocument[]> = {};
  for (const doc of documents) {
    (map[doc.stageId] ??= []).push(doc);
  }
  return map;
}

/**
 * Il giorno da mostrare: quello scelto se esiste ancora, altrimenti il primo. Un giorno
 * cancellato (o un id di un altro viaggio) non lascia la vista su una scheda vuota.
 */
export function resolveSelectedDayId(
  days: readonly TripDay[],
  selectedDayId: string | null,
): string | null {
  if (days.length === 0) return null;
  if (selectedDayId && days.some((day) => day.id === selectedDayId)) {
    return selectedDayId;
  }
  return days[0]!.id;
}

const GENERIC_DAY_TITLE_RE = /^giorno\s+(\d+)(?:$|\s|[—–\-:·])/i;

/** Vero se il titolo del giorno è generico («Giorno 1», «Giorno 1 — Vienna», «Giorno 1 …»). */
export function isGenericDayTitle(title: string | null | undefined): boolean {
  const trimmed = (title ?? "").trim();
  return trimmed.length === 0 || GENERIC_DAY_TITLE_RE.test(trimmed);
}

/**
 * L'etichetta del chip del giorno: solo «Giorno N» se il titolo è vuoto o generico
 * («Giorno 1 — Vienna», «Giorno 1 – …», «Giorno 1 …»), altrimenti il titolo personalizzato.
 */
export function dayTabLabel(day: TripDay, index: number): string {
  const title = day.title.trim();
  if (title.length === 0) return `Giorno ${index + 1}`;
  const match = title.match(GENERIC_DAY_TITLE_RE);
  return match ? `Giorno ${match[1]}` : title;
}

const MONTHS_FULL = [
  "gennaio",
  "febbraio",
  "marzo",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "agosto",
  "settembre",
  "ottobre",
  "novembre",
  "dicembre",
] as const;

const MONTHS_SHORT = [
  "gen",
  "feb",
  "mar",
  "apr",
  "mag",
  "giu",
  "lug",
  "ago",
  "set",
  "ott",
  "nov",
  "dic",
] as const;

const WEEKDAYS_SHORT = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"] as const;

interface ParsedTripDate {
  day: number;
  month: number;
  year: number | null;
  weekdayIndex: number | null;
}

function parseTripDate(dateStr: string | null | undefined): ParsedTripDate | null {
  const trimmed = dateStr?.trim() ?? "";
  if (trimmed.length === 0) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1]!, 10);
    const month = Number.parseInt(isoMatch[2]!, 10);
    const day = Number.parseInt(isoMatch[3]!, 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const utc = new Date(Date.UTC(year, month - 1, day));
    if (
      utc.getUTCFullYear() !== year ||
      utc.getUTCMonth() !== month - 1 ||
      utc.getUTCDate() !== day
    ) {
      return null;
    }
    return { day, month: month - 1, year, weekdayIndex: utc.getUTCDay() };
  }

  const itMatch = trimmed.match(/^(\d{1,2})\s+([a-zà]+)(?:\s+(\d{4}))?$/i);
  if (itMatch) {
    const day = Number.parseInt(itMatch[1]!, 10);
    const monthWord = itMatch[2]!.toLowerCase();
    const monthIdx = MONTHS_FULL.findIndex(
      (full, i) => full === monthWord || MONTHS_SHORT[i] === monthWord,
    );
    if (monthIdx < 0 || day < 1 || day > 31) return null;
    if (itMatch[3]) {
      const year = Number.parseInt(itMatch[3], 10);
      const utc = new Date(Date.UTC(year, monthIdx, day));
      if (
        utc.getUTCFullYear() !== year ||
        utc.getUTCMonth() !== monthIdx ||
        utc.getUTCDate() !== day
      ) {
        return null;
      }
      return { day, month: monthIdx, year, weekdayIndex: utc.getUTCDay() };
    }
    return { day, month: monthIdx, year: null, weekdayIndex: null };
  }

  return null;
}

/**
 * Intervallo date compatto del viaggio derivato dai `dateStr` dei giorni:
 * es. `2027-01-14`..`2027-01-17` → `14–17 gennaio 2027`. `null` se nessuna data è leggibile.
 */
export function tripDateRange(days: readonly TripDay[]): string | null {
  const parsed = days
    .map((day) => parseTripDate(day.dateStr))
    .filter((entry): entry is ParsedTripDate => entry !== null);
  if (parsed.length === 0) return null;

  const allHaveYears = parsed.every((entry) => entry.year !== null);
  const noneHaveYears = parsed.every((entry) => entry.year === null);

  let start = parsed[0]!;
  let end = parsed[parsed.length - 1]!;
  if (allHaveYears) {
    const sorted = [...parsed].sort(
      (a, b) =>
        Date.UTC(a.year!, a.month, a.day) - Date.UTC(b.year!, b.month, b.day),
    );
    start = sorted[0]!;
    end = sorted[sorted.length - 1]!;
  } else if (noneHaveYears) {
    const sorted = [...parsed].sort(
      (a, b) => a.month * 31 + a.day - (b.month * 31 + b.day),
    );
    start = sorted[0]!;
    end = sorted[sorted.length - 1]!;
  }

  if (
    start.day === end.day &&
    start.month === end.month &&
    start.year === end.year
  ) {
    return `${start.day} ${MONTHS_FULL[start.month]}${start.year !== null ? ` ${start.year}` : ""}`;
  }

  if (start.year !== null && end.year !== null) {
    if (start.year === end.year && start.month === end.month) {
      return `${start.day}–${end.day} ${MONTHS_FULL[start.month]} ${start.year}`;
    }
    if (start.year === end.year) {
      return `${start.day} ${MONTHS_SHORT[start.month]} – ${end.day} ${MONTHS_SHORT[end.month]} ${start.year}`;
    }
    return `${start.day} ${MONTHS_SHORT[start.month]} ${start.year} – ${end.day} ${MONTHS_SHORT[end.month]} ${end.year}`;
  }

  if (start.month === end.month) {
    return `${start.day}–${end.day} ${MONTHS_FULL[start.month]}`;
  }
  return `${start.day} ${MONTHS_SHORT[start.month]} – ${end.day} ${MONTHS_SHORT[end.month]}`;
}

/**
 * Data compatta per la riga meta del giorno: es. `gio 14 gen` da `dateStr` ISO
 * (o da `dayName` + mese abbreviato italiano). `null` se mancano entrambi.
 */
export function compactDayDate(day: TripDay): string | null {
  const parsed = parseTripDate(day.dateStr);
  const rawDayName = day.dayName?.trim() ?? "";
  const dayAbbrev =
    rawDayName.length >= 2
      ? rawDayName.slice(0, 3).toLowerCase()
      : parsed?.weekdayIndex !== null && parsed?.weekdayIndex !== undefined
        ? WEEKDAYS_SHORT[parsed.weekdayIndex]!
        : null;

  if (parsed) {
    const datePart = `${parsed.day} ${MONTHS_SHORT[parsed.month]}`;
    return dayAbbrev ? `${dayAbbrev} ${datePart}` : datePart;
  }

  const rawDate = day.dateStr?.trim() ?? "";
  if (rawDate.length > 0) {
    return dayAbbrev ? `${dayAbbrev} ${rawDate}` : rawDate;
  }

  return rawDayName.length > 0 ? rawDayName : null;
}

// ── orari ──────────────────────────────────────────────────────────────────────

export interface TimeRange {
  /** Minuti dalla mezzanotte. */
  start: number;
  end: number;
}

/**
 * Legge l'orario di una tappa: `10:00` (durata presunta 30'), `10:00 - 12:00`,
 * `10:00; 15:00` (si prendono i primi due). `null` se non c'è nessun orario leggibile.
 */
export function parseTimeSlot(timeSlot: string | null | undefined): TimeRange | null {
  if (!timeSlot) return null;
  const matches = [...timeSlot.matchAll(/(0?\d|1\d|2[0-3]):([0-5]\d)/g)];
  if (matches.length === 0) return null;
  const toMinutes = (match: RegExpMatchArray) =>
    Number.parseInt(match[1]!, 10) * 60 + Number.parseInt(match[2]!, 10);
  const start = toMinutes(matches[0]!);
  if (matches.length === 1) return { start, end: start + 30 };
  const end = toMinutes(matches[1]!);
  // Fine prima dell'inizio: orario scritto male, si ripiega sulla durata presunta.
  return { start, end: end > start ? end : start + 30 };
}

/** Gli id delle tappe di un giorno il cui orario si sovrappone a un'altra tappa. */
export function findTimeCollisions(stages: readonly TripStage[]): Set<string> {
  const parsed = stages
    .map((stage) => ({ id: stage.id, range: parseTimeSlot(stage.timeSlot) }))
    .filter((entry): entry is { id: string; range: TimeRange } => entry.range !== null)
    .sort((a, b) => a.range.start - b.range.start);

  const colliding = new Set<string>();
  for (let i = 0; i < parsed.length; i += 1) {
    for (let j = i + 1; j < parsed.length; j += 1) {
      if (parsed[i]!.range.end > parsed[j]!.range.start) {
        colliding.add(parsed[i]!.id);
        colliding.add(parsed[j]!.id);
      } else {
        // Ordinati per inizio: se questo non si sovrappone, nessuno dei successivi può.
        break;
      }
    }
  }
  return colliding;
}

// ── descrizione, luoghi e foto ─────────────────────────────────────────────────

/** L'anteprima di una descrizione markdown (scheda chiusa): niente simboli. */
export function descriptionPreview(source: string, maxChars = 160): string {
  const plain = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxChars ? `${plain.slice(0, maxChars - 1).trimEnd()}…` : plain;
}

/**
 * «Apri in Google Maps»: costruisce `titolo + indirizzo` senza duplicazioni (se uno
 * contiene già l'altro usa il più completo, altrimenti `${titolo}, ${indirizzo}`) e
 * aggiunge `&query_place_id=<id>` se `stage.placeId` è valorizzato. Ripiega sulle sole
 * coordinate valide se mancano sia titolo sia indirizzo; `null` se non c'è alcun luogo.
 */
export function mapsUrl(
  stage: Pick<TripStage, "activityTitle" | "locationAddress" | "lat" | "lng"> & {
    placeId?: string | null;
  },
): string | null {
  const title = stage.activityTitle.trim();
  const address = stage.locationAddress?.trim() ?? "";

  let textQuery = "";
  if (title.length > 0 && address.length > 0) {
    const titleLower = title.toLowerCase();
    const addressLower = address.toLowerCase();
    if (addressLower.includes(titleLower)) {
      textQuery = address;
    } else if (titleLower.includes(addressLower)) {
      textQuery = title;
    } else {
      textQuery = `${title}, ${address}`;
    }
  } else {
    textQuery = title || address;
  }

  const placeId = stage.placeId?.trim() ?? "";
  const placeIdParam =
    placeId.length > 0 ? `&query_place_id=${encodeURIComponent(placeId)}` : "";

  if (textQuery.length > 0) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(textQuery)}${placeIdParam}`;
  }

  if (hasValidStagePhotoCoordinates(stage)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${stage.lat},${stage.lng}`)}${placeIdParam}`;
  }

  return null;
}

export interface StagePhotoEntry {
  url: string;
  largeUrl: string;
}

export function hasValidStagePhotoCoordinates(
  stage: Pick<TripStage, "lat" | "lng">,
): stage is Pick<TripStage, "lat" | "lng"> & { lat: number; lng: number } {
  return (
    typeof stage.lat === "number" &&
    Number.isFinite(stage.lat) &&
    typeof stage.lng === "number" &&
    Number.isFinite(stage.lng) &&
    !(stage.lat === 0 && stage.lng === 0)
  );
}

export interface StageAddresses {
  /** Indirizzo principale: `place.addressLocal`, poi `stage.locationAddress`, poi `place.addressEn`. */
  primary: string | null;
  /** Riga secondaria: `place.addressEn` solo se presente e diverso da `primary`. */
  secondary: string | null;
}

/**
 * Risolve indirizzo principale e secondario di una tappa (ticket 251): lingua locale
 * come principale, traduzione EN/IT come riga secondaria piccola se diversa; fallback su
 * `locationAddress` per le tappe senza record `place`.
 */
export function stageAddresses(
  stage: Pick<TripStage, "locationAddress" | "place">,
): StageAddresses {
  const local = stage.place?.addressLocal?.trim() ?? "";
  const en = stage.place?.addressEn?.trim() ?? "";
  const fallback = stage.locationAddress?.trim() ?? "";
  const primary = local || fallback || en || null;
  const secondary =
    en.length > 0 && primary !== null && en.toLowerCase() !== primary.toLowerCase()
      ? en
      : null;
  return { primary, secondary };
}

/** Orari normalizzati del luogo (righe non vuote), o lista vuota se assenti. */
export function stageHours(stage: Pick<TripStage, "place">): string[] {
  const raw = stage.place?.hours;
  if (!Array.isArray(raw)) return [];
  return raw.map((line) => line.trim()).filter((line) => line.length > 0);
}

/** Formatta la valutazione numerica in stile italiano (es. `4.6` → `4,6`). */
export function formatRatingIt(rating: number): string {
  return rating.toFixed(1).replace(".", ",");
}

/** Formatta il numero di recensioni con separatore migliaia italiano (es. `1487` → `1.487`). */
export function formatReviewsIt(reviews: number): string {
  return Math.round(reviews)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function buildStagePhotoParams(
  stage: Pick<TripStage, "activityTitle" | "lat" | "lng"> & {
    locationAddress?: string | null;
    placeId?: string | null;
    place?: TripStage["place"];
  },
): string[] | null {
  const hasCoords = hasValidStagePhotoCoordinates(stage);
  const address =
    stage.locationAddress?.trim() || stage.place?.addressLocal?.trim() || "";
  const placeId = stage.placeId?.trim() ?? "";
  if (!hasCoords && address.length === 0 && placeId.length === 0) {
    return null;
  }
  const params: string[] = [];
  if (placeId.length > 0) {
    params.push(`placeId=${encodeURIComponent(placeId)}`);
  }
  const title = stage.activityTitle.trim();
  if (title.length > 0) {
    params.push(`name=${encodeURIComponent(title)}`);
  }
  if (address.length > 0) {
    params.push(`address=${encodeURIComponent(address)}`);
  }
  if (hasCoords) {
    params.push(`lat=${stage.lat}`);
    params.push(`lng=${stage.lng}`);
  }
  return params.length > 0 ? params : null;
}

/**
 * URL della foto del luogo via proxy (`/api/places/photo`).
 * Richiede almeno coordinate valide (non entrambe 0), un indirizzo o un `placeId`.
 */
export function stagePhotoUrl(
  stage: Pick<TripStage, "activityTitle" | "lat" | "lng"> & {
    locationAddress?: string | null;
    placeId?: string | null;
    place?: TripStage["place"];
  },
  index = 0,
): string | null {
  const params = buildStagePhotoParams(stage);
  if (!params) return null;
  return `/api/places/photo?${params.join("&")}&i=${index}`;
}

/**
 * URL della rotta JSON `/api/places/photos` per ottenere l'elenco reale di foto (fino a 10).
 * Omette coordinate assenti o `0,0`; restituisce `null` se mancano coordinate, indirizzo e `placeId`.
 */
export function stagePhotosListUrl(
  stage: Pick<TripStage, "activityTitle" | "lat" | "lng"> & {
    locationAddress?: string | null;
    placeId?: string | null;
    place?: TripStage["place"];
  },
  limit = 10,
): string | null {
  const params = buildStagePhotoParams(stage);
  if (!params) return null;
  return `/api/places/photos?${params.join("&")}&limit=${limit}`;
}
