import { Type, type Static } from "typebox";
import type { HitlDatabase } from "@core/hitl/propose";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import type { DietService } from "../dietService";
import {
  createFitnessService,
  fitnessService as defaultFitnessService,
  type FitnessService,
} from "../fitnessService";
import type { FitnessDatabase, GymService } from "../gymService";
import {
  createVbtService,
  vbtService as defaultVbtService,
  type VbtService,
} from "../vbtService";

export interface FitnessToolsDeps {
  gymService?: GymService;
  dietService?: DietService;
  fitnessService?: FitnessService;
  vbtService?: VbtService;
  database?: HitlDatabase;
}

export function resolveFitnessService(deps: FitnessToolsDeps): FitnessService {
  if (deps.fitnessService) return deps.fitnessService;
  if (deps.database) {
    return createFitnessService({
      db: deps.database as unknown as FitnessDatabase,
    });
  }
  return defaultFitnessService;
}

export function resolveVbtService(deps: FitnessToolsDeps): VbtService {
  if (deps.vbtService) return deps.vbtService;
  if (deps.database) {
    return createVbtService({
      db: deps.database as unknown as FitnessDatabase,
    });
  }
  return defaultVbtService;
}

/**
 * L'istanza del turno (ticket 171): i dati di Fitness sono dell'istanza, non
 * dell'utente. Un contesto senza `instanceId` è un errore di programmazione.
 */
export function instanceIdOf(ctx: ToolContext): string {
  if (!ctx.instanceId) {
    throw new Error("ToolContext senza instanceId: i dati Fitness sono di un'istanza.");
  }
  return ctx.instanceId;
}

export function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: {},
  };
}

export const GYM_TOOL_LABELS: Record<string, string> = {
  gym_list_exercises: "Leggo il catalogo esercizi...",
  gym_list_templates: "Leggo le schede salvate...",
  gym_list_workouts: "Leggo i workout...",
  gym_get_history: "Consulto lo storico allenamenti...",
  gym_get_metrics: "Calcolo progressione, stalli e ACWR...",
  gym_vbt_list_captures: "Leggo le misure VBT...",
  gym_vbt_get_analysis: "Leggo il referto VBT...",
  gym_vbt_reanalyze: "Rilancio l'analisi VBT...",
  gym_propose_template: "Preparo scheda workout...",
  gym_propose_exercise_tuning: "Preparo aggiustamento carico...",
  gym_propose_delete: "Preparo eliminazione...",
  gym_set_session_estimate: "Scrivo la stima della sessione...",
  diet_get_nutrition_state: "Controllo stato nutrizionale...",
};

export const DIET_TOOL_LABELS: Record<string, string> = {
  diet_search_foods: "Cerco alimenti nel catalogo...",
  diet_get_plan_and_recipes: "Leggo piano e ricette...",
  diet_calculate_recipe: "Calcolo macro della ricetta...",
  diet_get_nutrition_state: "Controllo stato nutrizionale...",
  diet_propose_profile_setup: "Preparo scheda profilo fitness...",
  diet_propose_plan_update: "Preparo aggiornamento piano...",
  diet_propose_recipe: "Preparo scheda ricetta...",
  diet_propose_daily_log: "Preparo registrazione pasto/peso...",
  diet_propose_checkin: "Preparo scheda check-in...",
  gym_get_metrics: "Leggo metriche di allenamento...",
  gym_get_today_schedule: "Verifico allenamento di oggi...",
};

const GymGetMetricsParamsSchema = Type.Object({
  exerciseId: Type.Optional(
    Type.String({ description: "Filtra su un esercizio specifico" }),
  ),
  muscle: Type.Optional(
    Type.String({ description: "Filtra su un gruppo muscolare" }),
  ),
  windowDays: Type.Optional(
    Type.Number({ minimum: 7, maximum: 180, description: "Finestra giorni (default 42)" }),
  ),
});

const GymGetTodayScheduleParamsSchema = Type.Object({
  date: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD (default oggi)",
    }),
  ),
});

const DietGetNutritionStateParamsSchema = Type.Object({
  date: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD (default oggi)",
    }),
  ),
});

/**
 * La data di **oggi** nel fuso dell'utente (Europe/Rome), non in UTC: la PWA scrive i log
 * con la data locale (`todayIso()` in `fitnessUtils.ts`) e il system prompt del Core dice
 * all'agente la data ISO di Roma. Con il default in UTC, fra mezzanotte e l'una il tool
 * avrebbe risposto «oggi» parlando del giorno prima.
 */
const ROME_ISO_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Rome",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function todayIsoInRome(now: Date = new Date()): string {
  return ROME_ISO_DATE.format(now);
}

export function createGymGetMetricsTool(
  ctx: ToolContext,
  gymSvc: GymService,
): CustomToolDefinition {
  return {
    name: "gym_get_metrics",
    label: GYM_TOOL_LABELS.gym_get_metrics!,
    description:
      "Calcola progressione e1RM (%/30gg), tabella 1-10 RM, rilevamento stalli e fatica cronica ACWR per gruppo muscolare.",
    parameters: GymGetMetricsParamsSchema,
    async execute(
      _toolCallId: string,
      params: Static<typeof GymGetMetricsParamsSchema>,
    ) {
      try {
        const metrics = gymSvc.getMetrics(instanceIdOf(ctx), {
          exerciseId: params.exerciseId,
          muscle: params.muscle,
          windowDays: params.windowDays,
        });
        return textResult(metrics);
      } catch (err) {
        return textResult({
          status: "error",
          message: err instanceof Error ? err.message : "Errore lettura metriche",
        });
      }
    },
  };
}

export function createGymGetTodayScheduleTool(
  ctx: ToolContext,
  gymSvc: GymService,
): CustomToolDefinition {
  return {
    name: "gym_get_today_schedule",
    label: DIET_TOOL_LABELS.gym_get_today_schedule!,
    description:
      "Indica in sola lettura se oggi (o la data indicata) è giorno di allenamento o riposo, con i workout e i gruppi muscolari coinvolti.",
    parameters: GymGetTodayScheduleParamsSchema,
    async execute(
      _toolCallId: string,
      params: Static<typeof GymGetTodayScheduleParamsSchema>,
    ) {
      return textResult(gymSvc.getTodaySchedule(instanceIdOf(ctx), params.date));
    },
  };
}

export function createDietGetNutritionStateTool(
  ctx: ToolContext,
  dietSvc: DietService,
  fitnessSvc: FitnessService = defaultFitnessService,
): CustomToolDefinition {
  return {
    name: "diet_get_nutrition_state",
    label: GYM_TOOL_LABELS.diet_get_nutrition_state!,
    description:
      "Restituisce in sola lettura piano attivo, target/consumo odierno, trend peso 14gg, stima settimane di deficit, sgarri recenti e stato di completezza del profilo fitness. Senza `date` risponde su **oggi** (data ISO di Europe/Rome).",
    parameters: DietGetNutritionStateParamsSchema,
    async execute(
      _toolCallId: string,
      params: Static<typeof DietGetNutritionStateParamsSchema>,
    ) {
      const instanceId = instanceIdOf(ctx);
      // Senza `date` esplicita: **oggi** a Roma (vedi `todayIsoInRome`).
      const state = dietSvc.getNutritionState(
        instanceId,
        params.date ?? todayIsoInRome(),
      );
      const profile = fitnessSvc.getProfile(instanceId);
      const completeness = fitnessSvc.profileCompleteness(profile);
      return textResult({
        ...state,
        profileCompleteness: completeness,
      });
    },
  };
}
