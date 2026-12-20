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

/** L'etichetta della linguetta del giorno: il titolo, o «Giorno N» se il titolo è vuoto. */
export function dayTabLabel(day: TripDay, index: number): string {
  const title = day.title.trim();
  return title.length > 0 ? title : `Giorno ${index + 1}`;
}

/** La riga sotto il titolo del giorno: «Sabato · 12 luglio · Centro storico». */
export function dayMetaLine(day: TripDay): string {
  return [day.dayName, day.dateStr, day.zones]
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0)
    .join(" · ");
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
 * «Apri in Maps»: le coordinate se ci sono (sono il punto esatto), altrimenti l'indirizzo.
 * L'indirizzo testuale da solo è ambiguo quando il geocoding salva solo CAP e località
 * (es. «1100-148 Lisbona, Portogallo»): con `lat`/`lng` validi il link apre il posto. `null`
 * = nessun luogo.
 */
export function mapsUrl(
  stage: Pick<TripStage, "locationAddress" | "lat" | "lng">,
): string | null {
  const hasCoordinates =
    typeof stage.lat === "number" &&
    Number.isFinite(stage.lat) &&
    typeof stage.lng === "number" &&
    Number.isFinite(stage.lng);
  const address = stage.locationAddress?.trim() ?? "";
  const query = hasCoordinates
    ? `${stage.lat},${stage.lng}`
    : address.length > 0
      ? address
      : "";
  if (query.length === 0) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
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

function buildStagePhotoParams(
  stage: Pick<TripStage, "activityTitle" | "lat" | "lng"> & {
    locationAddress?: string | null;
  },
): string[] | null {
  const hasCoords = hasValidStagePhotoCoordinates(stage);
  const address = stage.locationAddress?.trim() ?? "";
  if (!hasCoords && address.length === 0) {
    return null;
  }
  const params: string[] = [];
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
 * Richiede almeno coordinate valide (non entrambe 0) o un indirizzo valorizzato.
 */
export function stagePhotoUrl(
  stage: Pick<TripStage, "activityTitle" | "lat" | "lng"> & {
    locationAddress?: string | null;
  },
  index = 0,
): string | null {
  const params = buildStagePhotoParams(stage);
  if (!params) return null;
  return `/api/places/photo?${params.join("&")}&i=${index}`;
}

/**
 * URL della rotta JSON `/api/places/photos` per ottenere l'elenco reale di foto (fino a 6).
 * Omette coordinate assenti o `0,0`; restituisce `null` se mancano sia coordinate sia indirizzo.
 */
export function stagePhotosListUrl(
  stage: Pick<TripStage, "activityTitle" | "lat" | "lng"> & {
    locationAddress?: string | null;
  },
  limit = 6,
): string | null {
  const params = buildStagePhotoParams(stage);
  if (!params) return null;
  return `/api/places/photos?${params.join("&")}&limit=${limit}`;
}

/** Bozza precompilata per chiedere al Pianificatore di modificare la tappa in chat. */
export function buildStageModificationPrompt(
  stage: Pick<TripStage, "activityTitle">,
  dayTitle?: string | null,
): string {
  const title = stage.activityTitle.trim();
  const day = dayTitle?.trim();
  return day
    ? `Vorrei modificare la tappa "${title}" (${day}): `
    : `Vorrei modificare la tappa "${title}": `;
}
