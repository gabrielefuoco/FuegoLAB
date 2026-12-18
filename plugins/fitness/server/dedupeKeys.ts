import { buildDedupeKey } from "@core/hitl/dedupeKey";

/**
 * Chiavi di deduplica delle proposte HITL di dieta e palestra (ticket 128).
 *
 * Pure e deterministiche: le dichiarano gli handler (`computeDedupeKey`) e le usano i tool
 * al momento della proposta. Gli input sono strutturali (non i DTO) perché lo `Static`
 * dello schema TypeBox e il DTO condiviso possono differire per campi opzionali.
 *
 * `diet.plan_patch` e `fitness.profile_upsert` restano **senza** chiave: il payload è un
 * patch, non un'entità; una seconda proposta nello stesso turno è una correzione e va
 * mostrata, non nascosta (meglio nessuna deduplica che una chiave ambigua).
 */

export interface DietDailyLogDedupeInput {
  kind: "meal" | "checkin";
  date: string;
  mealSlot?: string | null | undefined;
  recipeId?: string | null | undefined;
  description?: string | null | undefined;
}

/**
 * `diet.daily_log`: check-in per data, pasto per data + slot + cosa è stato mangiato.
 *
 * La descrizione (o la ricetta) è nella chiave perché due pasti diversi nello stesso slot
 * della stessa giornata sono due proposte legittime: deduplicare sulla sola coppia
 * data+slot nasconderebbe il secondo. Il doppione vero (stesso pasto proposto due volte)
 * resta deduplicato.
 */
export function dietDailyLogDedupeKey(
  payload: DietDailyLogDedupeInput,
): string | null {
  if (payload.kind === "checkin") {
    return buildDedupeKey(["diet-checkin", payload.date]);
  }
  return buildDedupeKey([
    "diet-meal",
    payload.date,
    payload.mealSlot,
    payload.recipeId ?? payload.description,
  ]);
}

export interface DietRecipeDedupeInput {
  recipeId?: string | null | undefined;
  name: string;
  mealSlot: string;
}

/** `diet.recipe`: la ricetta è l'identità (id in update, nome + slot in create). */
export function dietRecipeDedupeKey(
  payload: DietRecipeDedupeInput,
): string | null {
  if (payload.recipeId) {
    return buildDedupeKey(["recipe-id", payload.recipeId]);
  }
  return buildDedupeKey(["recipe", payload.name, payload.mealSlot]);
}

export interface GymTemplateDedupeInput {
  templateId?: string | null | undefined;
  name: string;
  scheduleWorkout?:
    | { scheduledFor?: string | null | undefined }
    | null
    | undefined;
}

/** `gym.template`: il template (id in update, nome in create) + il giorno pianificato. */
export function gymTemplateDedupeKey(
  payload: GymTemplateDedupeInput,
): string | null {
  const scheduledFor = payload.scheduleWorkout?.scheduledFor ?? "unscheduled";
  if (payload.templateId) {
    return buildDedupeKey(["template-id", payload.templateId, scheduledFor]);
  }
  return buildDedupeKey(["template", payload.name, scheduledFor]);
}

/**
 * `gym.exercise_tuning`: la variante esercizio + i target proposti. Un secondo tuning con
 * numeri diversi nello stesso turno è una correzione da mostrare, non un doppione.
 */
export function gymExerciseTuningDedupeKey(payload: {
  variantId: string;
  repMin?: number | null | undefined;
  repMax?: number | null | undefined;
  repTarget?: number | null | undefined;
  targetRpe?: number | null | undefined;
  targetLoadKg?: number | null | undefined;
}): string | null {
  const targets = [
    payload.repMin,
    payload.repMax,
    payload.repTarget,
    payload.targetRpe,
    payload.targetLoadKg,
  ]
    .map((value) => (value === undefined || value === null ? "x" : String(value)))
    .join("/");
  return buildDedupeKey(["tuning", payload.variantId, targets]);
}

/**
 * `gym.delete`: l'entità da eliminare (template o workout). Due card per la stessa entità
 * nello stesso turno sono lo stesso doppione; una card per un'altra entità è un'altra cosa.
 */
export function gymDeleteDedupeKey(payload: {
  kind: "template" | "workout";
  templateId?: string | null | undefined;
  workoutId?: string | null | undefined;
}): string | null {
  const id = payload.kind === "template" ? payload.templateId : payload.workoutId;
  if (!id) return null;
  return buildDedupeKey(["gym-delete", payload.kind, id]);
}
