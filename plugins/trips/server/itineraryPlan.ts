import { AppError } from "@core/http/errors";
import { dayRouteLink, placeLink, textSearchLink, type MapPoint } from "@core/places";
import type {
  TripsItineraryPayload,
  TripsItineraryResult,
  TripDay,
  TripStage,
} from "../types";
import type { TripsService } from "./tripsService";

/**
 * Il **piano** del Pianificatore (ticket 178): le parti pure che i tool e l'handler HITL
 * condividono.
 *
 * - i **tetti** della proposta (`MAX_PLAN_*`): una proposta di `generate_full_itinerary`
 *   può essere enorme, e la card deve restare leggibile (era il rischio segnalato nel
 *   ticket: la vecchia `maxToolCalls: 5`);
 * - i **link a Google Maps** (ticket 213): ogni tappa proposta ne porta uno, costruito con
 *   `core/places/links.ts`. Niente routing, niente ottimizzatore: l'ordine lo propone
 *   l'agente leggendo le coordinate;
 * - `applyTripsItinerary`: l'unico punto che **scrive** un piano, in ordine, dentro la
 *   transazione dell'handler (`service.withTx`). Se un passo fallisce, il commit fa
 *   rollback: o il piano entra tutto, o niente.
 */

/**
 * Tetti di una singola proposta: oltre, l'agente deve spezzare la richiesta.
 *
 * 30 tappe per giorno e 200 passi tengono dentro anche un itinerario importato da un
 * file fitto (es. Vienna: 19 tappe il venerdì, 52 righe in tutto) in una proposta sola;
 * la card mostra comunque le prime 24 righe e riassume il resto.
 */
export const MAX_PLAN_OPERATIONS = 200;
export const MAX_PLAN_DAYS = 14;
export const MAX_PLAN_STAGES_PER_DAY = 30;
export const MAX_PLAN_SUMMARY_CHARS = 300;

/** Un punto sulla mappa, se le coordinate ci sono e sono valide. */
function pointOf(entry: { lat?: number | null; lng?: number | null }): MapPoint | null {
  const { lat, lng } = entry;
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return null;
  }
  return { lat, lng };
}

/**
 * Il testo su cui cercare il posto: titolo + indirizzo, senza duplicarli quando uno dei
 * due contiene già l'altro (l'indirizzo di Google Maps spesso ripete il nome: «Colosseo,
 * Piazza del Colosseo 1, Roma» → si tiene il più completo).
 */
function placeText(
  activityTitle: string | null | undefined,
  locationAddress: string | null | undefined,
): string {
  const title = activityTitle?.trim() ?? "";
  const address = locationAddress?.trim() ?? "";
  if (!title) return address;
  if (!address) return title;
  const titleLower = title.toLowerCase();
  const addressLower = address.toLowerCase();
  if (addressLower.includes(titleLower)) return address;
  if (titleLower.includes(addressLower)) return title;
  return `${title}, ${address}`;
}

/**
 * Il link a Google Maps di una tappa: **nome + indirizzo** (ricerca testuale, con
 * `query_place_id` quando il posto è noto) — la scheda esatta del posto la apre Google.
 * Le coordinate sono solo il ripiego: quando non c'è né titolo né indirizzo si usa
 * `placeLink` sul punto; `null` se non c'è niente su cui cercare.
 */
export function stageMapsUrl(entry: {
  lat?: number | null;
  lng?: number | null;
  placeId?: string | null;
  locationAddress?: string | null;
  activityTitle?: string | null;
}): string | null {
  const placeId = entry.placeId?.trim() || null;
  const text = placeText(entry.activityTitle, entry.locationAddress);
  if (text) {
    try {
      return textSearchLink(text, placeId);
    } catch {
      // testo non rappresentabile: si prova con le coordinate
    }
  }
  const point = pointOf(entry);
  if (!point) return null;
  try {
    return placeLink({ ...point, placeId });
  } catch {
    return null;
  }
}

/**
 * Il link al **giro del giorno**: `dayRouteLink` con le tappe geocodificate in ordine di
 * `sortOrder` (origine la prima, destinazione l'ultima, il resto waypoint). Serve almeno
 * una tappa geocodificata; con una sola il link è la sua scheda. Il `place_id` di ogni
 * tappa viaggia negli accessori ufficiali (`origin_place_id`, `destination_place_id`,
 * `waypoint_place_ids`).
 */
export function dayRouteUrl(stages: readonly TripStage[]): string | null {
  const points = stages
    .filter((stage) => pointOf(stage) !== null)
    .map((stage) => ({
      ...(pointOf(stage) as MapPoint),
      placeId: stage.placeId ?? null,
    }));
  if (points.length === 0) return null;
  if (points.length === 1) {
    try {
      return placeLink(points[0]!);
    } catch {
      return null;
    }
  }
  try {
    return dayRouteLink({
      origin: points[0]!,
      destination: points[points.length - 1]!,
      waypoints: points.slice(1, -1),
    });
  } catch {
    return null;
  }
}

/** Riga leggibile di una tappa: `«Titolo» (12:30) — Via Roma 1`. */
export function stageLabel(draft: {
  activityTitle: string;
  timeSlot?: string | null;
  locationAddress?: string | null;
}): string {
  const when = draft.timeSlot?.trim() ? ` (${draft.timeSlot.trim()})` : "";
  const where = draft.locationAddress?.trim() ? ` — ${draft.locationAddress.trim()}` : "";
  return `«${draft.activityTitle.trim()}»${when}${where}`;
}

/** Riga leggibile di un giorno: `Giorno 2 «Tropea» — 12 Agosto`. */
export function dayLabel(day: {
  title?: string | null;
  zones?: string | null;
  dateStr?: string | null;
}): string {
  const title = day.title?.trim() || "giorno";
  const zones = day.zones?.trim() ? ` «${day.zones.trim()}»` : "";
  const date = day.dateStr?.trim() ? ` — ${day.dateStr.trim()}` : "";
  return `Giorno "${title}"${zones}${date}`;
}

/** Accorcia la sintesi del piano: la card mostra una riga, non un tema. */
export function clampSummary(summary: string): string {
  const clean = summary.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_PLAN_SUMMARY_CHARS) return clean;
  return `${clean.slice(0, MAX_PLAN_SUMMARY_CHARS - 1)}…`;
}

function finiteOrNull(value: number | null | undefined): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return Number.isFinite(value) ? value : null;
}

/**
 * Applica un piano **in ordine**, sincrono: gira dentro `db.transaction` tramite
 * `service.withTx` (handler `trips.itinerary`). Ogni passo o riesce o fa fallire tutto.
 *
 * I `dayKey` si risolvono man mano: una tappa può entrare in un giorno creato nello stesso
 * piano (`generate_full_itinerary`), che quindi non ha ancora un id nel database.
 */
export function applyTripsItinerary(
  service: TripsService,
  instanceId: string,
  payload: TripsItineraryPayload,
): TripsItineraryResult {
  const operations = Array.isArray(payload?.operations) ? payload.operations : [];
  if (operations.length === 0) {
    throw new AppError("VALIDATION", "Piano vuoto: nessuna operazione da applicare.", 400);
  }
  if (operations.length > MAX_PLAN_OPERATIONS) {
    throw new AppError(
      "VALIDATION",
      `Piano troppo grande: ${operations.length} passi (massimo ${MAX_PLAN_OPERATIONS}). Spezza la richiesta.`,
      400,
    );
  }

  const result: TripsItineraryResult = {
    summary: clampSummary(payload.summary ?? ""),
    createdDayIds: [],
    updatedDayIds: [],
    deletedDayIds: [],
    createdStageIds: [],
    updatedStageIds: [],
    deletedStageIds: [],
    ungeocodedStageIds: [],
  };
  const dayKeys = new Map<string, string>();

  for (const operation of operations) {
    switch (operation.op) {
      case "create_day": {
        const day = service.createDay(instanceId, {
          title: operation.title,
          subtitle: operation.subtitle ?? null,
          zones: operation.zones ?? null,
          dateStr: operation.dateStr ?? null,
          dayName: operation.dayName ?? null,
          anchorAddress: operation.anchorAddress ?? null,
          anchorLat: finiteOrNull(operation.anchorLat) ?? null,
          anchorLng: finiteOrNull(operation.anchorLng) ?? null,
          ...(operation.anchorApprox !== undefined
            ? { anchorApprox: operation.anchorApprox }
            : {}),
        });
        result.createdDayIds.push(day.id);
        if (operation.key) dayKeys.set(operation.key, day.id);
        break;
      }
      case "update_trip_day": {
        const patch: Parameters<TripsService["updateDay"]>[2] = {};
        if (operation.title !== undefined) patch.title = operation.title;
        if (operation.subtitle !== undefined) patch.subtitle = operation.subtitle;
        if (operation.zones !== undefined) patch.zones = operation.zones;
        if (operation.dateStr !== undefined) patch.dateStr = operation.dateStr;
        if (operation.dayName !== undefined) patch.dayName = operation.dayName;
        if (operation.anchorAddress !== undefined) patch.anchorAddress = operation.anchorAddress;
        if (operation.anchorLat !== undefined) {
          patch.anchorLat = finiteOrNull(operation.anchorLat) ?? null;
        }
        if (operation.anchorLng !== undefined) {
          patch.anchorLng = finiteOrNull(operation.anchorLng) ?? null;
        }
        if (operation.anchorApprox !== undefined) patch.anchorApprox = operation.anchorApprox;
        if (operation.sortOrder !== undefined) patch.sortOrder = operation.sortOrder;

        const updated = service.updateDay(instanceId, operation.dayId, patch);
        if (!updated) {
          throw new AppError(
            "NOT_FOUND",
            `Giorno "${operation.dayId}" non trovato in questo viaggio`,
            404,
          );
        }
        result.updatedDayIds.push(updated.id);
        break;
      }
      case "delete_trip_day": {
        const removed = service.deleteDay(instanceId, operation.dayId);
        if (!removed) {
          throw new AppError(
            "NOT_FOUND",
            `Giorno "${operation.dayId}" non trovato in questo viaggio`,
            404,
          );
        }
        result.deletedDayIds.push(operation.dayId);
        for (const [key, dayId] of dayKeys) {
          if (dayId === operation.dayId) dayKeys.delete(key);
        }
        break;
      }
      case "add_trip_stage": {
        const dayId = operation.dayId ?? (operation.dayKey ? dayKeys.get(operation.dayKey) : undefined);
        if (!dayId) {
          throw new AppError(
            "VALIDATION",
            `Tappa «${operation.activityTitle}»: manca il giorno (dayId o dayKey non risolto).`,
            400,
          );
        }
        const stage = service.createStage(instanceId, {
          dayId,
          activityTitle: operation.activityTitle,
          description: operation.description ?? null,
          timeSlot: operation.timeSlot ?? null,
          icon: operation.icon ?? null,
          lat: finiteOrNull(operation.lat) ?? null,
          lng: finiteOrNull(operation.lng) ?? null,
          locationAddress: operation.locationAddress ?? null,
          placeId: operation.placeId ?? null,
          subSteps: operation.subSteps ?? [],
          imageUrl: operation.imageUrl ?? null,
          ...(operation.sortOrder !== undefined ? { sortOrder: operation.sortOrder } : {}),
        });
        result.createdStageIds.push(stage.id);
        if (stage.lat === null || stage.lng === null) {
          result.ungeocodedStageIds.push(stage.id);
        }
        break;
      }
      case "update_trip_stage": {
        const patch: Parameters<TripsService["updateStage"]>[2] = {};
        if (operation.dayId !== undefined) patch.dayId = operation.dayId;
        if (operation.sortOrder !== undefined) patch.sortOrder = operation.sortOrder;
        if (operation.timeSlot !== undefined) patch.timeSlot = operation.timeSlot;
        if (operation.icon !== undefined) patch.icon = operation.icon;
        if (operation.activityTitle !== undefined) patch.activityTitle = operation.activityTitle;
        if (operation.description !== undefined) patch.description = operation.description;
        if (operation.lat !== undefined) patch.lat = finiteOrNull(operation.lat) ?? null;
        if (operation.lng !== undefined) patch.lng = finiteOrNull(operation.lng) ?? null;
        if (operation.locationAddress !== undefined) {
          patch.locationAddress = operation.locationAddress;
        }
        if (operation.placeId !== undefined) patch.placeId = operation.placeId;
        if (operation.subSteps !== undefined) patch.subSteps = operation.subSteps;
        if (operation.imageUrl !== undefined) patch.imageUrl = operation.imageUrl;

        const updated = service.updateStage(instanceId, operation.stageId, patch);
        if (!updated) {
          throw new AppError(
            "NOT_FOUND",
            `Tappa "${operation.stageId}" non trovata in questo viaggio`,
            404,
          );
        }
        result.updatedStageIds.push(updated.id);
        if (updated.lat === null || updated.lng === null) {
          result.ungeocodedStageIds.push(updated.id);
        }
        break;
      }
      case "delete_trip_stage": {
        const removed = service.deleteStage(instanceId, operation.stageId);
        if (!removed) {
          throw new AppError(
            "NOT_FOUND",
            `Tappa "${operation.stageId}" non trovata in questo viaggio`,
            404,
          );
        }
        result.deletedStageIds.push(operation.stageId);
        break;
      }
      case "move_trip_stage": {
        const updated = service.updateStage(instanceId, operation.stageId, {
          dayId: operation.targetDayId,
          ...(operation.sortOrder !== undefined ? { sortOrder: operation.sortOrder } : {}),
        });
        if (!updated) {
          throw new AppError(
            "NOT_FOUND",
            `Tappa "${operation.stageId}" non trovata in questo viaggio`,
            404,
          );
        }
        result.updatedStageIds.push(updated.id);
        break;
      }
      default: {
        // Tipo chiuso: se arriva altro, il payload è stato manomesso o è di una versione
        // futura che questo handler non sa applicare. Meglio rifiutare che indovinare.
        const unknownOp = operation as { op?: unknown };
        throw new AppError(
          "VALIDATION",
          `Operazione sconosciuta nel piano: "${String(unknownOp.op)}"`,
          400,
        );
      }
    }
  }

  return result;
}

/** Comodità per i tool: i giorni con le loro tappe, già ordinati dal servizio. */
export function groupStagesByDay(
  days: readonly TripDay[],
  stages: readonly TripStage[],
): Array<{ day: TripDay; stages: TripStage[] }> {
  const byDay = new Map<string, TripStage[]>();
  for (const stage of stages) {
    const list = byDay.get(stage.dayId);
    if (list) list.push(stage);
    else byDay.set(stage.dayId, [stage]);
  }
  return days.map((day) => ({ day, stages: byDay.get(day.id) ?? [] }));
}
