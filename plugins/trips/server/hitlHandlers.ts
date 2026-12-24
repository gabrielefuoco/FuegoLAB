import { Type } from "typebox";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import type { HitlHandler } from "@core/registry/types";
import type { TripsItineraryPayload } from "../types";
import { tripsItineraryDedupeKey } from "./dedupeKeys";
import {
  applyTripsItinerary,
  MAX_PLAN_OPERATIONS,
} from "./itineraryPlan";
import type { TripsService } from "./tripsService";

/**
 * Handler HITL del plugin Viaggi (ticket 178): **uno** per l'itinerario, `trips.itinerary`.
 *
 * Un solo handler e non dieci (`trips.add_stage`, `trips.delete_day`, …) per due motivi:
 *
 * 1. **transazionalità**: un piano di più passi (una giornata nuova con le sue tappe,
 *    `generate_full_itinerary`, la correzione delle coordinate di un giorno) entra o non
 *    entra. Con un handler per azione il commit sarebbe per forza parziale;
 * 2. la card è **una**: il piano si legge tutto insieme e si conferma (o si scarta) in un
 *    gesto solo. Il payload è `{ summary, operations[] }` — ogni passo ha la sua `label`
 *    leggibile e i campi per rifarlo.
 *
 * `commit` è **sincrono** e usa `service.withTx(tx, …)`: tutte le scritture stanno dentro
 * la transazione che il motore HITL apre dopo il claim (`hitl/service.ts`). Niente `plan`
 * (nessun I/O): la geocodifica è già avvenuta quando il tool ha costruito la proposta.
 */

const NullableText = Type.Union([Type.String(), Type.Null()]);
const NullableNumber = Type.Union([Type.Number(), Type.Null()]);
const NullableLat = Type.Union([Type.Number({ minimum: -90, maximum: 90 }), Type.Null()]);
const NullableLng = Type.Union([Type.Number({ minimum: -180, maximum: 180 }), Type.Null()]);

const label = Type.Optional(
  Type.String({ description: "Riga leggibile del passo (la card la mostra così com'è)." }),
);

export const CreateDayOperationSchema = Type.Object({
  op: Type.Literal("create_day"),
  label,
  key: Type.Optional(
    Type.String({
      description: "Riferimento interno al piano: le tappe dello stesso piano lo citano con dayKey.",
    }),
  ),
  title: Type.String({ minLength: 1 }),
  subtitle: Type.Optional(NullableText),
  zones: Type.Optional(NullableText),
  dateStr: Type.Optional(NullableText),
  dayName: Type.Optional(NullableText),
  anchorAddress: Type.Optional(NullableText),
  anchorLat: Type.Optional(NullableLat),
  anchorLng: Type.Optional(NullableLng),
  anchorApprox: Type.Optional(Type.Boolean()),
});

export const UpdateTripDayOperationSchema = Type.Object({
  op: Type.Literal("update_trip_day"),
  label,
  dayId: Type.String({ minLength: 1 }),
  title: Type.Optional(Type.String({ minLength: 1 })),
  subtitle: Type.Optional(NullableText),
  zones: Type.Optional(NullableText),
  dateStr: Type.Optional(NullableText),
  dayName: Type.Optional(NullableText),
  anchorAddress: Type.Optional(NullableText),
  anchorLat: Type.Optional(NullableLat),
  anchorLng: Type.Optional(NullableLng),
  anchorApprox: Type.Optional(Type.Boolean()),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
});

export const DeleteTripDayOperationSchema = Type.Object({
  op: Type.Literal("delete_trip_day"),
  label,
  dayId: Type.String({ minLength: 1 }),
  title: Type.Optional(NullableText),
});

export const AddTripStageOperationSchema = Type.Object({
  op: Type.Literal("add_trip_stage"),
  label,
  dayId: Type.Optional(Type.String({ minLength: 1 })),
  dayKey: Type.Optional(Type.String({ minLength: 1 })),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
  activityTitle: Type.String({ minLength: 1 }),
  description: Type.Optional(NullableText),
  timeSlot: Type.Optional(NullableText),
  icon: Type.Optional(NullableText),
  lat: Type.Optional(NullableLat),
  lng: Type.Optional(NullableLng),
  locationAddress: Type.Optional(NullableText),
  placeId: Type.Optional(NullableText),
  subSteps: Type.Optional(Type.Array(Type.String())),
  imageUrl: Type.Optional(NullableText),
  mapsUrl: Type.Optional(NullableText),
});

export const UpdateTripStageOperationSchema = Type.Object({
  op: Type.Literal("update_trip_stage"),
  label,
  stageId: Type.String({ minLength: 1 }),
  dayId: Type.Optional(Type.String({ minLength: 1 })),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
  timeSlot: Type.Optional(NullableText),
  icon: Type.Optional(NullableText),
  activityTitle: Type.Optional(Type.String({ minLength: 1 })),
  description: Type.Optional(NullableText),
  lat: Type.Optional(NullableLat),
  lng: Type.Optional(NullableLng),
  locationAddress: Type.Optional(NullableText),
  placeId: Type.Optional(NullableText),
  subSteps: Type.Optional(Type.Array(Type.String())),
  imageUrl: Type.Optional(NullableText),
  mapsUrl: Type.Optional(NullableText),
});

export const DeleteTripStageOperationSchema = Type.Object({
  op: Type.Literal("delete_trip_stage"),
  label,
  stageId: Type.String({ minLength: 1 }),
  activityTitle: Type.Optional(NullableText),
});

export const MoveTripStageOperationSchema = Type.Object({
  op: Type.Literal("move_trip_stage"),
  label,
  stageId: Type.String({ minLength: 1 }),
  targetDayId: Type.String({ minLength: 1 }),
  sortOrder: Type.Optional(Type.Number({ minimum: 0 })),
});

export const TripsOperationSchema = Type.Union([
  CreateDayOperationSchema,
  UpdateTripDayOperationSchema,
  DeleteTripDayOperationSchema,
  AddTripStageOperationSchema,
  UpdateTripStageOperationSchema,
  DeleteTripStageOperationSchema,
  MoveTripStageOperationSchema,
]);

/** Lo schema del payload di `trips.itinerary`: validato dal motore HITL alla conferma. */
export const TripsItineraryPayloadSchema = Type.Object({
  summary: Type.String({ minLength: 1 }),
  operations: Type.Array(TripsOperationSchema, {
    minItems: 1,
    maxItems: MAX_PLAN_OPERATIONS,
  }),
});

export const TRIPS_ITINERARY_ACTION = "trips.itinerary";

export interface TripsHitlHandlersOptions {
  service: TripsService;
}

export function createTripsHitlHandlers(
  options: TripsHitlHandlersOptions,
): Record<string, HitlHandler> {
  const { service } = options;

  return {
    [TRIPS_ITINERARY_ACTION]: defineHitlHandler({
      payloadSchema: TripsItineraryPayloadSchema,
      computeDedupeKey: (payload) => tripsItineraryDedupeKey(payload),

      // NIENTE `async`: solo query sincrone, tutte sulla transazione `tx`. Un passo che
      // fallisce (giorno sparito, id di un altro viaggio) fa rollback di tutto il piano e
      // la proposta resta `pending`: si può riprovare o scartare.
      commit(tx, _plan, { instanceId, editedPayload }) {
        const payload = editedPayload as TripsItineraryPayload;
        return service.withTx(tx, () =>
          applyTripsItinerary(service, instanceId, payload),
        );
      },
    }),
  };
}
