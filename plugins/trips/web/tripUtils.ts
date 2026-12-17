import type { TripDay, TripDocument, TripStage } from "../types";

/**
 * Regole pure della vista Viaggio (ticket 179): ordine di giorni e tappe, spostamenti,
 * collisioni orarie, sotto-passi, link a Maps, tipo mime di un file del workspace.
 *
 * Niente React, niente rete: qui sta tutto ciò che si può sbagliare senza vederlo — e che
 * quindi un test prende senza montare un browser. Portate da Viaggetto (`utils/timeUtils.ts`,
 * `TripDetail.tsx`) e adattate agli id testuali del Core.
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

// ── spostamenti (ordine e giorno) ──────────────────────────────────────────────

export interface StageOrderPatch {
  id: string;
  sortOrder: number;
}

export interface StageMovePatch extends StageOrderPatch {
  dayId: string;
}

/**
 * Sposta una tappa di una posizione dentro il suo giorno. Restituisce **solo** le tappe il
 * cui `sortOrder` cambia davvero (`null` = non si muove: già in cima/fondo, o id ignoto):
 * riordinare due tappe non deve riscrivere anche le altre otto.
 */
export function moveStageWithinDay(
  dayStages: readonly TripStage[],
  stageId: string,
  direction: "up" | "down",
): StageOrderPatch[] | null {
  const ordered = sortStages(dayStages);
  const index = ordered.findIndex((stage) => stage.id === stageId);
  if (index < 0) return null;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ordered.length) return null;

  const next = [...ordered];
  const moved = next[index]!;
  next[index] = next[target]!;
  next[target] = moved;

  const patches: StageOrderPatch[] = [];
  next.forEach((stage, position) => {
    if (stage.sortOrder !== position) patches.push({ id: stage.id, sortOrder: position });
  });
  return patches;
}

/**
 * Sposta una tappa in un altro giorno dello stesso viaggio: la coda del giorno di arrivo,
 * e il giorno di partenza ricompattato senza buchi.
 */
export function moveStageToDay(
  allStages: readonly TripStage[],
  stageId: string,
  targetDayId: string,
): StageMovePatch[] | null {
  const stage = allStages.find((entry) => entry.id === stageId);
  if (!stage || stage.dayId === targetDayId) return null;

  const source = sortStages(
    allStages.filter((entry) => entry.dayId === stage.dayId && entry.id !== stage.id),
  );
  const target = sortStages(allStages.filter((entry) => entry.dayId === targetDayId));

  const patches: StageMovePatch[] = [];
  source.forEach((entry, position) => {
    if (entry.sortOrder !== position) {
      patches.push({ id: entry.id, dayId: entry.dayId, sortOrder: position });
    }
  });
  target.forEach((entry, position) => {
    if (entry.sortOrder !== position) {
      patches.push({ id: entry.id, dayId: entry.dayId, sortOrder: position });
    }
  });
  patches.push({ id: stage.id, dayId: targetDayId, sortOrder: target.length });
  return patches;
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

// ── sotto-passi ────────────────────────────────────────────────────────────────

/** L'anteprima di una descrizione markdown su una riga (scheda chiusa): niente simboli. */
export function descriptionPreview(source: string, maxChars = 140): string {
  const plain = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxChars ? `${plain.slice(0, maxChars - 1).trimEnd()}…` : plain;
}

/** I sotto-passi come li scrive il campo di testo: uno per riga. */
export function subStepsToText(steps: readonly string[]): string {
  return steps.join("\n");
}

/** Il campo di testo → sotto-passi: una riga non vuota = un passo. */
export function textToSubSteps(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

// ── luoghi e file ──────────────────────────────────────────────────────────────

/** «Apri in Maps»: l'indirizzo se c'è, altrimenti le coordinate. `null` = nessun luogo. */
export function mapsUrl(
  stage: Pick<TripStage, "locationAddress" | "lat" | "lng">,
): string | null {
  const address = stage.locationAddress?.trim() ?? "";
  const coordinates =
    typeof stage.lat === "number" && typeof stage.lng === "number"
      ? `${stage.lat},${stage.lng}`
      : "";
  const query = address.length > 0 ? address : coordinates;
  if (query.length === 0) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  avif: "image/avif",
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  yml: "text/yaml",
  yaml: "text/yaml",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * Il tipo di un file del workspace dall'estensione: il documento di viaggio porta un
 * `fileType` (non un `File`), e l'anteprima lo legge per decidere come mostrarlo.
 */
export function mimeFromFilename(name: string): string {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
}

/** Il genitore di un path del workspace (`inbox/a/b.pdf` → `inbox/a`), `null` alla radice. */
export function parentWorkspacePath(workspacePath: string): string | null {
  const segments = workspacePath.split("/").filter(Boolean);
  if (segments.length <= 1) return null;
  return segments.slice(0, -1).join("/");
}
