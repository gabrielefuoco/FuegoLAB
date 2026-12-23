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
  gymDeleteDedupeKey,
  gymExerciseTuningDedupeKey,
  gymTemplateDedupeKey,
} from "../dedupeKeys";
import type { GymDeletePayload } from "../hitlHandlers";

const GymListExercisesParamsSchema = Type.Object({
  muscle: Type.Optional(
    Type.String({ description: "Filtra per gruppo muscolare primario" }),
  ),
  search: Type.Optional(
    Type.String({ description: "Filtro testuale sul nome" }),
  ),
  includeArchived: Type.Optional(Type.Boolean()),
});

const GymSetSessionEstimateParamsSchema = Type.Object({
  workoutId: Type.String({ minLength: 1 }),
  sessionRpe: Type.Optional(
    Type.Union([
      Type.Number({ minimum: 1, maximum: 10, multipleOf: 0.5 }),
      Type.Null(),
    ]),
  ),
  endedAt: Type.Optional(
    Type.String({ description: "Fine sessione stimata, ISO 8601" }),
  ),
  notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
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

const GymListTemplatesParamsSchema = Type.Object({
  nameContains: Type.Optional(
    Type.String({ description: "Filtro testuale sul nome della scheda" }),
  ),
});

const GymListWorkoutsParamsSchema = Type.Object({
  status: Type.Optional(
    Type.Union([
      Type.Literal("planned"),
      Type.Literal("active"),
      Type.Literal("completed"),
    ]),
  ),
  fromDate: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD minima",
    }),
  ),
  toDate: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD massima",
    }),
  ),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
});

const GymProposeDeleteParamsSchema = Type.Object({
  kind: Type.Union([Type.Literal("template"), Type.Literal("workout")]),
  id: Type.Optional(
    Type.String({
      description: "Id esatto di template o workout (preferito quando lo conosci)",
    }),
  ),
  name: Type.Optional(
    Type.String({
      description:
        "Nome del template o titolo del workout: usato se manca `id`, deve essere univoco",
    }),
  ),
  status: Type.Optional(
    Type.Union([
      Type.Literal("planned"),
      Type.Literal("active"),
      Type.Literal("completed"),
    ]),
  ),
});

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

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

    {
      name: "gym_set_session_estimate",
      label: GYM_TOOL_LABELS.gym_set_session_estimate!,
      description: [
        "Scrive direttamente sulla sessione la stima dell'agente — RPE di sessione (passi di 0,5 fra 1 e 10), ora di fine (ISO 8601) e nota — e la marca come «stimato».",
        "Usalo quando una sessione è stata chiusa in automatico dopo 4 ore (evento di sistema) o quando l'utente corregge la stima in chat («per me era 9»): è una scrittura diretta, non una card HITL.",
      ].join(" "),
      parameters: GymSetSessionEstimateParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymSetSessionEstimateParamsSchema>,
      ) {
        try {
          const workout = gymSvc.setSessionEstimate(
            instanceIdOf(ctx),
            params.workoutId,
            {
              ...(params.sessionRpe !== undefined
                ? { sessionRpe: params.sessionRpe }
                : {}),
              ...(params.endedAt !== undefined
                ? { endedAt: params.endedAt }
                : {}),
              ...(params.notes !== undefined ? { notes: params.notes } : {}),
            },
          );
          return textResult({
            status: "updated",
            workoutId: workout.id,
            title: workout.title,
            sessionRpe: workout.sessionRpe,
            sessionRpeEstimated: workout.sessionRpeEstimated,
            endedAt: workout.endedAt,
            notes: workout.notes,
          });
        } catch (err) {
          return textResult({
            status: "error",
            message:
              err instanceof Error ? err.message : "Errore stima sessione",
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

    {
      name: "gym_list_templates",
      label: GYM_TOOL_LABELS.gym_list_templates!,
      description:
        "Elenca le schede/template salvati nel DB (id, nome, esercizi con serie e rep target, note, aggiornamento). Usalo SEMPRE prima di proporre una modifica o un'eliminazione, e per rispondere a «quali schede ho?».",
      parameters: GymListTemplatesParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymListTemplatesParamsSchema>,
      ) {
        try {
          const all = gymSvc.listTemplates(instanceIdOf(ctx));
          const needle = params.nameContains
            ? normalizeName(params.nameContains)
            : null;
          const templates = needle
            ? all.filter((tpl) => normalizeName(tpl.name).includes(needle))
            : all;
          return textResult({
            total: templates.length,
            templates: templates.map((tpl) => ({
              id: tpl.id,
              name: tpl.name,
              notes: tpl.notes,
              updatedAt: tpl.updatedAt,
              itemCount: tpl.items.length,
              items: tpl.items.map((item) => ({
                exerciseName: item.exerciseName,
                variantName: item.variantName,
                targetSets: item.targetSets,
                repMin: item.repMin,
                repMax: item.repMax,
                repTarget: item.repTarget,
                targetRpe: item.targetRpe,
              })),
            })),
          });
        } catch (err) {
          return textResult({
            status: "error",
            message:
              err instanceof Error ? err.message : "Errore lettura schede",
          });
        }
      },
    },

    {
      name: "gym_list_workouts",
      label: GYM_TOOL_LABELS.gym_list_workouts!,
      description:
        "Elenca i workout dell'istanza (programmati, in corso o completati) con id, titolo, data, numero esercizi/serie e stato. User per rispondere a «cosa ho in programma / cosa ho fatto» e per trovare l'id da eliminare.",
      parameters: GymListWorkoutsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymListWorkoutsParamsSchema>,
      ) {
        try {
          const workouts = gymSvc.listWorkouts(instanceIdOf(ctx), {
            status: params.status,
            fromDate: params.fromDate,
            toDate: params.toDate,
            limit: params.limit ?? 20,
          });
          return textResult({
            total: workouts.length,
            workouts: workouts.map((w) => ({
              id: w.id,
              title: w.title,
              status: w.status,
              scheduledFor: w.scheduledFor,
              startedAt: w.startedAt,
              endedAt: w.endedAt,
              templateId: w.templateId,
              exerciseCount: w.exerciseCount,
              totalWorkingSets: w.totalWorkingSets,
              muscles: w.muscles,
            })),
          });
        } catch (err) {
          return textResult({
            status: "error",
            message:
              err instanceof Error ? err.message : "Errore lettura workout",
          });
        }
      },
    },

    {
      name: "gym_propose_delete",
      label: GYM_TOOL_LABELS.gym_propose_delete!,
      description:
        "Prepara una card HITL per eliminare una scheda/template o un workout (programmato, in corso o completato). Accetta l'id oppure il nome/titolo (deve essere univoco: in caso di ambiguità restituisce i candidati). Non cancella nulla senza conferma dell'utente.",
      parameters: GymProposeDeleteParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GymProposeDeleteParamsSchema>,
      ) {
        const instanceId = instanceIdOf(ctx);
        let payload: GymDeletePayload;

        if (params.kind === "template") {
          let template: { id: string; name: string; itemCount: number } | null =
            null;
          if (params.id) {
            try {
              const tpl = gymSvc.getTemplate(instanceId, params.id);
              template = {
                id: tpl.id,
                name: tpl.name,
                itemCount: tpl.items.length,
              };
            } catch {
              return textResult({
                status: "error",
                message: `Template con id ${params.id} non trovato. Usa gym_list_templates per leggere quelli esistenti.`,
              });
            }
          } else if (params.name) {
            const needle = normalizeName(params.name);
            const matches = gymSvc
              .listTemplates(instanceId)
              .filter((tpl) => normalizeName(tpl.name).includes(needle));
            if (matches.length === 0) {
              const available = gymSvc
                .listTemplates(instanceId)
                .map((tpl) => `"${tpl.name}"`)
                .join(", ");
              return textResult({
                status: "error",
                message: `Nessun template corrisponde a "${params.name}". Presenti: ${available || "nessuno"}.`,
              });
            }
            if (matches.length > 1) {
              return textResult({
                status: "ambiguous",
                message: `Più template corrispondono a "${params.name}": scegline uno e richiama il tool con l'id.`,
                candidates: matches.map((tpl) => ({
                  id: tpl.id,
                  name: tpl.name,
                  itemCount: tpl.items.length,
                })),
              });
            }
            const tpl = matches[0]!;
            template = {
              id: tpl.id,
              name: tpl.name,
              itemCount: tpl.items.length,
            };
          } else {
            return textResult({
              status: "error",
              message: "Serve `id` oppure `name` del template da eliminare.",
            });
          }

          payload = {
            kind: "template",
            templateId: template.id,
            name: template.name,
            itemCount: template.itemCount,
          };
        } else {
          let workout: {
            id: string;
            title: string;
            status: "planned" | "active" | "completed";
            scheduledFor: string | null;
            startedAt: string | null;
          } | null = null;

          if (params.id) {
            try {
              const w = gymSvc.getWorkout(instanceId, params.id);
              workout = {
                id: w.id,
                title: w.title,
                status: w.status,
                scheduledFor: w.scheduledFor,
                startedAt: w.startedAt,
              };
            } catch {
              return textResult({
                status: "error",
                message: `Workout con id ${params.id} non trovato. Usa gym_list_workouts per leggere quelli esistenti.`,
              });
            }
          } else if (params.name) {
            const needle = normalizeName(params.name);
            const candidates = gymSvc
              .listWorkouts(instanceId, {
                status: params.status,
                limit: 200,
              })
              .filter((w) => normalizeName(w.title).includes(needle));
            if (candidates.length === 0) {
              const recent = gymSvc
                .listWorkouts(instanceId, { status: params.status, limit: 10 })
                .map(
                  (w) =>
                    `"${w.title}" (${w.status}${w.scheduledFor ? ` ${w.scheduledFor}` : ""})`,
                )
                .join(", ");
              return textResult({
                status: "error",
                message: `Nessun workout corrisponde a "${params.name}". Recenti: ${recent || "nessuno"}.`,
              });
            }
            if (candidates.length > 1) {
              return textResult({
                status: "ambiguous",
                message: `Più workout corrispondono a "${params.name}": scegline uno e richiama il tool con l'id.`,
                candidates: candidates.map((w) => ({
                  id: w.id,
                  title: w.title,
                  status: w.status,
                  scheduledFor: w.scheduledFor,
                  startedAt: w.startedAt,
                })),
              });
            }
            const w = candidates[0]!;
            workout = {
              id: w.id,
              title: w.title,
              status: w.status,
              scheduledFor: w.scheduledFor,
              startedAt: w.startedAt,
            };
          } else {
            return textResult({
              status: "error",
              message: "Serve `id` oppure `name` (titolo) del workout da eliminare.",
            });
          }

          payload = {
            kind: "workout",
            workoutId: workout.id,
            title: workout.title,
            status: workout.status,
            scheduledFor: workout.scheduledFor,
          };
        }

        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,

            // Ticket 174: la proposta nasce dell'istanza della chat e con l'autore del turno.

            instanceId: ctx.chatInstanceId ?? null,

            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: "gym.delete",
            payload,
            dedupeKey: gymDeleteDedupeKey(payload),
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
          summary:
            payload.kind === "template"
              ? `Proposta eliminazione scheda "${payload.name}" in attesa di conferma utente.`
              : `Proposta eliminazione workout "${payload.title}" (${payload.status}) in attesa di conferma utente.`,
        });
      },
    },

    createDietGetNutritionStateTool(ctx, dietSvc, fitnessSvc),
  ];
}
