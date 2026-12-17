import type {
  GymExerciseTuningPayload,
  GymTemplatePayload,
} from "@fuegolab/shared/fitness";
import { Type, type Static } from "typebox";
import { proposePendingAction } from "@core/hitl/propose";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import { dietService as defaultDietService } from "../dietService";
import { gymService as defaultGymService } from "../gymService";
import {
  createDietGetNutritionStateTool,
  createGymGetMetricsTool,
  GYM_TOOL_LABELS,
  instanceIdOf,
  resolveFitnessService,
  textResult,
  type FitnessToolsDeps,
} from "./shared";
import {
  gymExerciseTuningDedupeKey,
  gymTemplateDedupeKey,
} from "../dedupeKeys";

const GymListExercisesParamsSchema = Type.Object({
  muscle: Type.Optional(
    Type.String({ description: "Filtra per gruppo muscolare primario" }),
  ),
  search: Type.Optional(
    Type.String({ description: "Filtro testuale sul nome" }),
  ),
  includeArchived: Type.Optional(Type.Boolean()),
});

const GymGetHistoryParamsSchema = Type.Object({
  exerciseId: Type.Optional(Type.String()),
  muscle: Type.Optional(Type.String()),
  days: Type.Optional(Type.Number({ minimum: 1, maximum: 365 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
});

const GymProposeTemplateParamsSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
  templateId: Type.Optional(
    Type.String({ description: "Obbligatorio se mode = update" }),
  ),
  name: Type.String({ minLength: 1 }),
  notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  items: Type.Array(
    Type.Object({
      exerciseId: Type.String({ minLength: 1 }),
      variantId: Type.Optional(Type.String({ minLength: 1 })),
      orderIndex: Type.Optional(Type.Number({ minimum: 0 })),
      repMin: Type.Number({ minimum: 1, maximum: 50 }),
      repMax: Type.Number({ minimum: 1, maximum: 50 }),
      repTarget: Type.Number({ minimum: 1, maximum: 50 }),
      targetRpe: Type.Number({ minimum: 5, maximum: 10 }),
      targetSets: Type.Optional(Type.Number({ minimum: 1, maximum: 20 })),
    }),
    { minItems: 1 },
  ),
  scheduleForDate: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD se programmare anche un workout futuro",
    }),
  ),
  scheduleTitle: Type.Optional(Type.String()),
});

const GymProposeExerciseTuningParamsSchema = Type.Object({
  exerciseId: Type.String({ minLength: 1 }),
  variantId: Type.String({ minLength: 1 }),
  repMin: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
  repMax: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
  repTarget: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
  targetRpe: Type.Optional(Type.Number({ minimum: 5, maximum: 10 })),
  targetLoadKg: Type.Optional(
    Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
  ),
  reason: Type.String({ minLength: 1 }),
});

/**
 * Tool esclusivi del Coach Palestra (`gym-coach`):
 * 5 tool gym + 1 tool dieta cross-space in sola lettura (`diet_get_nutrition_state`).
 * Non espone MAI tool di scrittura dieta (`diet_propose_*`).
 */
export function createGymCoachTools(
  ctx: ToolContext,
  deps: FitnessToolsDeps = {},
): CustomToolDefinition[] {
  const gymSvc = deps.gymService ?? defaultGymService;
  const dietSvc = deps.dietService ?? defaultDietService;
  const fitnessSvc = resolveFitnessService(deps);
  const database = deps.database;

  return [
    {
      name: "gym_list_exercises",
      label: GYM_TOOL_LABELS.gym_list_exercises!,
      description:
        "Restituisce il catalogo esercizi dell'utente con varianti, leva, tabelle 1-10 RM e carichi target.",
      parameters: GymListExercisesParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymListExercisesParamsSchema>,
      ) {
        const list = gymSvc.listExercises(instanceIdOf(ctx), {
          muscle: params.muscle,
          search: params.search,
          includeArchived: params.includeArchived,
        });
        return textResult({ total: list.length, exercises: list });
      },
    },

    {
      name: "gym_get_history",
      label: GYM_TOOL_LABELS.gym_get_history!,
      description:
        "Restituisce le sessioni completate con esercizi, serie, carichi, ripetizioni, RPE ed e1RM.",
      parameters: GymGetHistoryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymGetHistoryParamsSchema>,
      ) {
        try {
          const workouts = gymSvc.getHistory(instanceIdOf(ctx), {
            exerciseId: params.exerciseId,
            muscle: params.muscle,
            days: params.days,
            limit: params.limit,
          });
          return textResult({ total: workouts.length, workouts });
        } catch (err) {
          return textResult({
            status: "error",
            message: err instanceof Error ? err.message : "Errore lettura storico",
          });
        }
      },
    },

    createGymGetMetricsTool(ctx, gymSvc),

    {
      name: "gym_propose_template",
      label: GYM_TOOL_LABELS.gym_propose_template!,
      description:
        "Prepara una card HITL per creare/aggiornare un template workout ed eventualmente programmare una sessione futura. Non scrive mai direttamente nel DB.",
      parameters: GymProposeTemplateParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymProposeTemplateParamsSchema>,
      ) {
        if (params.mode === "update") {
          if (!params.templateId) {
            return textResult({
              status: "error",
              message: "templateId obbligatorio quando mode = update.",
            });
          }
          try {
            gymSvc.getTemplate(instanceIdOf(ctx), params.templateId);
          } catch {
            return textResult({
              status: "error",
              message: "Template non trovato.",
            });
          }
        }

        const resolvedItems: GymTemplatePayload["items"] = [];
        for (let idx = 0; idx < params.items.length; idx++) {
          const item = params.items[idx]!;
          try {
            const ex = gymSvc.getExercise(instanceIdOf(ctx), item.exerciseId);
            const variant = item.variantId
              ? ex.variants.find((v) => v.id === item.variantId)
              : (ex.variants.find((v) => v.isDefault) ?? ex.variants[0]);
            if (!variant) {
              return textResult({
                status: "error",
                message: `Variante non trovata per esercizio ${item.exerciseId}.`,
              });
            }
            resolvedItems.push({
              exerciseId: ex.id,
              exerciseName: ex.name,
              variantId: variant.id,
              variantName: variant.name,
              orderIndex: item.orderIndex ?? idx,
              repMin: item.repMin,
              repMax: item.repMax,
              repTarget: item.repTarget,
              targetRpe: item.targetRpe,
              targetSets: item.targetSets ?? 3,
            });
          } catch {
            return textResult({
              status: "error",
              message: `Esercizio ${item.exerciseId} non trovato.`,
            });
          }
        }

        const payload: GymTemplatePayload = {
          mode: params.mode,
          ...(params.templateId ? { templateId: params.templateId } : {}),
          name: params.name.trim(),
          notes: params.notes ?? null,
          items: resolvedItems,
          scheduleWorkout: params.scheduleForDate
            ? {
                scheduledFor: params.scheduleForDate,
                title: params.scheduleTitle?.trim() || params.name.trim(),
              }
            : null,
        };

        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,

            // Ticket 174: la proposta nasce dell'istanza della chat e con l'autore del turno.

            instanceId: ctx.chatInstanceId ?? null,

            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: "gym.template",
            payload,
            dedupeKey: gymTemplateDedupeKey(payload),
          },
          { database },
        );

        if (!deduplicated) {
          ctx.emitHitlProposed(action);
        }

        return textResult({
          status: "pending_user_confirmation",
          createdActionId: action.id,
          actionType: action.actionType,
          summary: `Proposta template "${payload.name}" in attesa di conferma utente.`,
        });
      },
    },

    {
      name: "gym_propose_exercise_tuning",
      label: GYM_TOOL_LABELS.gym_propose_exercise_tuning!,
      description:
        "Prepara una card HITL per modificare rep range, carico target o RPE di una variante esercizio (es. micro-deload o sblocco stallo). Non scrive mai direttamente nel DB.",
      parameters: GymProposeExerciseTuningParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymProposeExerciseTuningParamsSchema>,
      ) {
        let exerciseName: string;
        let variantName: string;
        try {
          const ex = gymSvc.getExercise(instanceIdOf(ctx), params.exerciseId);
          const vr = ex.variants.find((v) => v.id === params.variantId);
          if (!vr) {
            return textResult({
              status: "error",
              message: "Variante esercizio non trovata.",
            });
          }
          exerciseName = ex.name;
          variantName = vr.name;
        } catch {
          return textResult({
            status: "error",
            message: "Esercizio non trovato.",
          });
        }

        const payload: GymExerciseTuningPayload = {
          exerciseId: params.exerciseId,
          exerciseName,
          variantId: params.variantId,
          variantName,
          ...(params.repMin !== undefined ? { repMin: params.repMin } : {}),
          ...(params.repMax !== undefined ? { repMax: params.repMax } : {}),
          ...(params.repTarget !== undefined
            ? { repTarget: params.repTarget }
            : {}),
          ...(params.targetRpe !== undefined
            ? { targetRpe: params.targetRpe }
            : {}),
          ...(params.targetLoadKg !== undefined
            ? { targetLoadKg: params.targetLoadKg }
            : {}),
          reason: params.reason.trim(),
        };

        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,

            // Ticket 174: la proposta nasce dell'istanza della chat e con l'autore del turno.

            instanceId: ctx.chatInstanceId ?? null,

            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: "gym.exercise_tuning",
            payload,
            dedupeKey: gymExerciseTuningDedupeKey(payload),
          },
          { database },
        );

        if (!deduplicated) {
          ctx.emitHitlProposed(action);
        }

        return textResult({
          status: "pending_user_confirmation",
          createdActionId: action.id,
          actionType: action.actionType,
          summary: `Proposta tuning per ${exerciseName} (${variantName}) in attesa di conferma.`,
        });
      },
    },

    createDietGetNutritionStateTool(ctx, dietSvc, fitnessSvc),
  ];
}
