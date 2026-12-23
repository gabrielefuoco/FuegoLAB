import type {
  DietDailyLogPayload,
  DietPlanPatchPayload,
  DietRecipePayload,
  FitnessProfileUpsertPayload,
  UpsertFitnessProfileRequest,
} from "@fuegolab/shared/fitness";
import { Type, type Static } from "typebox";
import { proposePendingAction } from "@core/hitl/propose";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import { buildNutritionTargets } from "../dietEngine";
import { dietService as defaultDietService } from "../dietService";
import { gymService as defaultGymService } from "../gymService";
import {
  createDietGetNutritionStateTool,
  createGymGetMetricsTool,
  createGymGetTodayScheduleTool,
  DIET_TOOL_LABELS,
  instanceIdOf,
  resolveFitnessService,
  textResult,
  type FitnessToolsDeps,
} from "./shared";
import { dietDailyLogDedupeKey, dietRecipeDedupeKey } from "../dedupeKeys";

const DietSearchFoodsParamsSchema = Type.Object({
  query: Type.String({
    description:
      "Nome alimento o parole chiave da cercare nel DB locale (CREA/USDA/custom/cache OFF)",
  }),
  barcode: Type.Optional(
    Type.String({
      description:
        "Barcode EAN/UPC (8-14 cifre) per lookup online su OpenFoodFacts",
    }),
  ),
  category: Type.Optional(Type.String()),
  prepState: Type.Optional(
    Type.Union([Type.Literal("raw"), Type.Literal("cooked")]),
  ),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
});

const DietGetPlanAndRecipesParamsSchema = Type.Object({
  date: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD per i log (default oggi)",
    }),
  ),
  mealSlot: Type.Optional(
    Type.Union([
      Type.Literal("breakfast"),
      Type.Literal("snack"),
      Type.Literal("lunch"),
      Type.Literal("dinner"),
    ]),
  ),
});

const DietCalculateRecipeParamsSchema = Type.Object({
  ingredients: Type.Array(
    Type.Object({
      foodId: Type.String({ minLength: 1 }),
      grams: Type.Number({ minimum: 0.1, maximum: 5000 }),
      scalable: Type.Boolean(),
    }),
    { minItems: 1 },
  ),
  targetKcal: Type.Optional(
    Type.Number({
      minimum: 50,
      maximum: 4000,
      description:
        "Se specificato, riscala gli ingredienti scalable a multipli tondi per centrare queste kcal",
    }),
  ),
  gramStep: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 25,
      description: "Passo arrotondamento grammi (default 5g)",
    }),
  ),
});

const DietProposePlanUpdateParamsSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
  planId: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.String({ minLength: 1 }),
  goalType: Type.Union([
    Type.Literal("cut"),
    Type.Literal("recomp"),
    Type.Literal("maintain"),
    Type.Literal("bulk"),
  ]),
  deficitOrSurplusPct: Type.Optional(
    Type.Number({ minimum: -0.4, maximum: 0.35 }),
  ),
  carbCyclingDeltaKcal: Type.Optional(
    Type.Number({ minimum: 0, maximum: 800 }),
  ),
  cheatMealsPerWeek: Type.Optional(Type.Number({ minimum: 0, maximum: 4 })),
  cheatBufferKcalPerMeal: Type.Optional(
    Type.Number({ minimum: 0, maximum: 2000 }),
  ),
  cheatDays: Type.Optional(Type.Array(Type.String())),
  weeklyTemplate: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Array(
        Type.Object({
          slot: Type.Union([
            Type.Literal("breakfast"),
            Type.Literal("snack"),
            Type.Literal("lunch"),
            Type.Literal("dinner"),
          ]),
          recipeId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          label: Type.String({ minLength: 1 }),
          targetKcal: Type.Optional(Type.Number({ minimum: 0 })),
        }),
      ),
    ),
  ),
  // Parametri opzionali nel caso il profilo utente non sia ancora compilato
  tdeeOverrideKcal: Type.Optional(Type.Number({ minimum: 1000, maximum: 7000 })),
  weightKgOverride: Type.Optional(Type.Number({ minimum: 30, maximum: 300 })),
  estimatedBfPctOverride: Type.Optional(
    Type.Number({ minimum: 3, maximum: 60 }),
  ),
  weeklyWorkoutsOverride: Type.Optional(
    Type.Number({ minimum: 0, maximum: 7 }),
  ),
});

const DietProposeRecipeParamsSchema = Type.Object({
  mode: Type.Union([Type.Literal("create"), Type.Literal("update")]),
  recipeId: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.String({ minLength: 1 }),
  mealSlot: Type.Union([
    Type.Literal("breakfast"),
    Type.Literal("snack"),
    Type.Literal("lunch"),
    Type.Literal("dinner"),
  ]),
  ingredients: Type.Array(
    Type.Object({
      foodId: Type.String({ minLength: 1 }),
      grams: Type.Number({ minimum: 0.1, maximum: 5000 }),
      scalable: Type.Boolean(),
    }),
    { minItems: 1 },
  ),
  targetKcal: Type.Optional(Type.Number({ minimum: 50, maximum: 4000 })),
  gramStep: Type.Optional(Type.Number({ minimum: 1, maximum: 25 })),
  instructions: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  prepMinutes: Type.Optional(Type.Number({ minimum: 0, maximum: 600 })),
  tags: Type.Optional(Type.Array(Type.String())),
});

const DietProposeDailyLogParamsSchema = Type.Object({
  kind: Type.Union([Type.Literal("meal"), Type.Literal("checkin")]),
  date: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  // Campi pasto
  mealSlot: Type.Optional(
    Type.Union([
      Type.Literal("breakfast"),
      Type.Literal("snack"),
      Type.Literal("lunch"),
      Type.Literal("dinner"),
      Type.Literal("cheat"),
    ]),
  ),
  recipeId: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  servings: Type.Optional(Type.Number({ minimum: 0.25, maximum: 5 })),
  description: Type.Optional(Type.String({ minLength: 1 })),
  adherence: Type.Optional(
    Type.Union([
      Type.Literal("on_plan"),
      Type.Literal("modified"),
      Type.Literal("cheat"),
    ]),
  ),
  kcal: Type.Optional(Type.Number({ minimum: 0, maximum: 10000 })),
  proteinG: Type.Optional(Type.Number({ minimum: 0, maximum: 600 })),
  carbsG: Type.Optional(Type.Number({ minimum: 0, maximum: 1500 })),
  fatG: Type.Optional(Type.Number({ minimum: 0, maximum: 600 })),
  // Campi check-in
  weightKg: Type.Optional(Type.Number({ minimum: 25, maximum: 350 })),
  bfPct: Type.Optional(
    Type.Union([Type.Number({ minimum: 3, maximum: 65 }), Type.Null()]),
  ),
  waistCm: Type.Optional(
    Type.Union([Type.Number({ minimum: 40, maximum: 200 }), Type.Null()]),
  ),
  energyLevel: Type.Optional(
    Type.Union([Type.Number({ minimum: 1, maximum: 5 }), Type.Null()]),
  ),
  notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const DietProposeCheckinParamsSchema = Type.Object({
  date: Type.Optional(
    Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Data ISO YYYY-MM-DD del check-in (default oggi)",
    }),
  ),
  weightKg: Type.Number({
    minimum: 25,
    maximum: 350,
    description: "Peso corporeo in kg",
  }),
  bfPct: Type.Optional(
    Type.Union([Type.Number({ minimum: 3, maximum: 65 }), Type.Null()]),
  ),
  waistCm: Type.Optional(
    Type.Union([Type.Number({ minimum: 40, maximum: 200 }), Type.Null()]),
  ),
  energyLevel: Type.Optional(
    Type.Union([Type.Integer({ minimum: 1, maximum: 5 }), Type.Null()]),
  ),
  notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const DietProposeProfileSetupParamsSchema = Type.Object({
  sex: Type.Optional(Type.Union([Type.Literal("m"), Type.Literal("f")])),
  birthYear: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  heightCm: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  currentWeightKg: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  estimatedBfPct: Type.Optional(
    Type.Union([
      Type.Number(),
      Type.Null(),
    ]),
  ),
  bfUnknown: Type.Optional(
    Type.Boolean({
      description:
        "Imposta true se l'utente dice 'non lo so' per la BF%: il motore usera' il fallback Mifflin-St Jeor",
    }),
  ),
  targetBfPct: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  targetWeightKg: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  avgDailySteps: Type.Optional(Type.Number()),
  workActivity: Type.Optional(
    Type.Union([
      Type.Literal("sedentary"),
      Type.Literal("light"),
      Type.Literal("moderate"),
      Type.Literal("heavy"),
    ]),
  ),
  weeklyWorkouts: Type.Optional(Type.Number()),
  avgWorkoutMinutes: Type.Optional(Type.Number()),
  goalType: Type.Optional(
    Type.Union([
      Type.Literal("cut"),
      Type.Literal("recomp"),
      Type.Literal("maintain"),
      Type.Literal("bulk"),
    ]),
  ),
});

/**
 * Tool esclusivi del Nutrizionista (`dietitian`):
 * 8 tool dieta/profilo + 2 tool palestra cross-space in sola lettura (`gym_get_metrics`, `gym_get_today_schedule`).
 * Non espone MAI tool di scrittura palestra (`gym_propose_*`).
 */
export function createDietitianTools(
  ctx: ToolContext,
  deps: FitnessToolsDeps = {},
): CustomToolDefinition[] {
  const gymSvc = deps.gymService ?? defaultGymService;
  const dietSvc = deps.dietService ?? defaultDietService;
  const fitnessSvc = resolveFitnessService(deps);
  const database = deps.database;

  return [
    {
      name: "diet_search_foods",
      label: DIET_TOOL_LABELS.diet_search_foods!,
      description:
        "Cerca alimenti per nome SOLO nel DB locale (CREA, USDA, custom utente, cache OpenFoodFacts), filtrando le esclusioni e segnalando la stagionalità (inSeasonNow). Se fornito `barcode` (8-14 cifre), interroga anche OpenFoodFacts per barcode.",
      parameters: DietSearchFoodsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietSearchFoodsParamsSchema>,
      ) {
        if (params.barcode?.trim()) {
          try {
            const byCode = await dietSvc.lookupBarcode(
              instanceIdOf(ctx),
              params.barcode.trim(),
            );
            return textResult({
              mode: "barcode",
              found: Boolean(byCode),
              foods: byCode ? [byCode] : [],
            });
          } catch (err) {
            return textResult({
              status: "error",
              message:
                err instanceof Error ? err.message : "Errore lookup barcode",
            });
          }
        }

        const results = dietSvc.searchFoods(instanceIdOf(ctx), {
          query: params.query,
          category: params.category,
          prepState: params.prepState,
          limit: params.limit,
        });
        return textResult({
          mode: "local_catalog",
          total: results.length,
          foods: results,
        });
      },
    },

    {
      name: "diet_get_plan_and_recipes",
      label: DIET_TOOL_LABELS.diet_get_plan_and_recipes!,
      description:
        "Restituisce il piano alimentare attivo, le ricette salvate dell'utente e i log pasti della data richiesta.",
      parameters: DietGetPlanAndRecipesParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietGetPlanAndRecipesParamsSchema>,
      ) {
        const date = params.date ?? new Date().toISOString().slice(0, 10);
        const profile = fitnessSvc.getProfile(instanceIdOf(ctx));
        const completeness = fitnessSvc.profileCompleteness(profile);
        const activePlan = dietSvc.getActivePlan(instanceIdOf(ctx));
        const recipes = dietSvc.listRecipes(instanceIdOf(ctx), {
          mealSlot: params.mealSlot,
        });
        const logs = dietSvc.listLogs(instanceIdOf(ctx), { date });
        const preferences = dietSvc.listFoodPreferences(instanceIdOf(ctx));
        return textResult({
          date,
          profile,
          profileCompleteness: completeness,
          activePlan,
          recipes,
          logs,
          preferences,
        });
      },
    },

    {
      name: "diet_calculate_recipe",
      label: DIET_TOOL_LABELS.diet_calculate_recipe!,
      description:
        "Calcola con il motore deterministico macro e kcal esatti di una ricetta a partire dagli alimenti nel DB, con scaling opzionale a porzioni tonde (multipli 5g/10g) per centrare `targetKcal`.",
      parameters: DietCalculateRecipeParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietCalculateRecipeParamsSchema>,
      ) {
        try {
          const calculated = dietSvc.calculateRecipeForUser(instanceIdOf(ctx), {
            ingredients: params.ingredients,
            targetKcal: params.targetKcal,
            gramStep: params.gramStep,
          });
          return textResult(calculated);
        } catch (err) {
          return textResult({
            status: "error",
            message:
              err instanceof Error ? err.message : "Errore calcolo ricetta",
          });
        }
      },
    },

    createDietGetNutritionStateTool(ctx, dietSvc, fitnessSvc),

    {
      name: "diet_propose_profile_setup",
      label: DIET_TOOL_LABELS.diet_propose_profile_setup!,
      description:
        "Valida i dati raccolti per il profilo fitness, calcola il TDEE stimato tramite `dietEngine` (Katch-McArdle se BF nota, altrimenti fallback Mifflin-St Jeor se `bfUnknown: true` o BF null) e prepara una card HITL `fitness.profile_upsert` in attesa di conferma utente. Non scrive mai direttamente nel DB.",
      parameters: DietProposeProfileSetupParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietProposeProfileSetupParamsSchema>,
      ) {
        const patch: UpsertFitnessProfileRequest = {
          ...(params.sex !== undefined ? { sex: params.sex } : {}),
          ...(params.birthYear !== undefined
            ? { birthYear: params.birthYear }
            : {}),
          ...(params.heightCm !== undefined
            ? { heightCm: params.heightCm }
            : {}),
          ...(params.currentWeightKg !== undefined
            ? { currentWeightKg: params.currentWeightKg }
            : {}),
          ...(params.bfUnknown
            ? { estimatedBfPct: null }
            : params.estimatedBfPct !== undefined
              ? { estimatedBfPct: params.estimatedBfPct }
              : {}),
          ...(params.targetBfPct !== undefined
            ? { targetBfPct: params.targetBfPct }
            : {}),
          ...(params.targetWeightKg !== undefined
            ? { targetWeightKg: params.targetWeightKg }
            : {}),
          ...(params.avgDailySteps !== undefined
            ? { avgDailySteps: params.avgDailySteps }
            : {}),
          ...(params.workActivity !== undefined
            ? { workActivity: params.workActivity }
            : {}),
          ...(params.weeklyWorkouts !== undefined
            ? { weeklyWorkouts: params.weeklyWorkouts }
            : {}),
          ...(params.avgWorkoutMinutes !== undefined
            ? { avgWorkoutMinutes: params.avgWorkoutMinutes }
            : {}),
          ...(params.goalType !== undefined
            ? { goalType: params.goalType }
            : {}),
        };

        if (Object.keys(patch).length === 0) {
          const current = fitnessSvc.getProfileWithCompleteness(instanceIdOf(ctx));
          return textResult({
            status: "incomplete",
            ...current,
            message: current.completeness.complete
              ? "Nessun campo nuovo specificato: il profilo è già completo."
              : `Mancano dati del profilo (${current.completeness.missingRequired.join(", ")}). Chiedi una domanda per volta partendo da: ${current.completeness.nextFieldToAsk}.`,
          });
        }

        let preview;
        try {
          preview = fitnessSvc.previewUpsertProfile(instanceIdOf(ctx), patch);
        } catch (err) {
          return textResult({
            status: "error",
            message:
              err instanceof Error ? err.message : "Dati profilo non validi",
          });
        }

        const payload: FitnessProfileUpsertPayload = {
          mode: preview.existing ? "update" : "create",
          ...patch,
          ...(params.bfUnknown ? { bfUnknown: true } : {}),
          computedTdeeKcal: preview.tdeeEstimate.ok
            ? preview.tdeeEstimate.tdeeKcal
            : null,
          tdeeFormula: preview.tdeeEstimate.ok
            ? preview.tdeeEstimate.formula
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
            actionType: "fitness.profile_upsert",
            payload,
            // Patch di profilo: nessuna chiave (payload diversi sono proposte diverse).
            dedupeKey: null,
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
          completenessAfterPatch: preview.completeness,
          tdeeEstimate: preview.tdeeEstimate,
          summary: preview.tdeeEstimate.ok
            ? `Proposta profilo fitness (TDEE stimato: ${preview.tdeeEstimate.tdeeKcal} kcal, formula ${preview.tdeeEstimate.formula}) in attesa di conferma.`
            : "Proposta aggiornamento parziale profilo fitness in attesa di conferma.",
        });
      },
    },

    {
      name: "diet_propose_plan_update",
      label: DIET_TOOL_LABELS.diet_propose_plan_update!,
      description:
        "Calcola tramite `dietEngine` i target Training/Rest con redistribuzione sgarri e prepara una card HITL `diet.plan_patch` in attesa di conferma utente. Non scrive mai direttamente nel DB.",
      parameters: DietProposePlanUpdateParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietProposePlanUpdateParamsSchema>,
      ) {
        if (params.mode === "update" && params.planId) {
          const exists = dietSvc
            .listPlans(instanceIdOf(ctx))
            .some((p) => p.id === params.planId);
          if (!exists) {
            return textResult({
              status: "error",
              message: "Piano nutrizionale non trovato.",
            });
          }
        }

        const profile = fitnessSvc.getProfile(instanceIdOf(ctx));
        const completeness = fitnessSvc.profileCompleteness(profile);
        const weightKg = params.weightKgOverride ?? profile?.currentWeightKg;
        const estimatedBfPct =
          params.estimatedBfPctOverride ?? profile?.estimatedBfPct ?? null;
        const weeklyWorkouts =
          params.weeklyWorkoutsOverride ?? profile?.weeklyWorkouts ?? 4;

        let tdeeKcal = params.tdeeOverrideKcal ?? profile?.estimatedTdeeKcal ?? null;
        if (!tdeeKcal && profile) {
          const tdeeRes = fitnessSvc.estimateProfileTdee(
            weightKg
              ? { ...profile, currentWeightKg: weightKg, estimatedBfPct }
              : profile,
          );
          if (tdeeRes.ok) {
            tdeeKcal = tdeeRes.tdeeKcal;
          }
        }

        if (!tdeeKcal || !weightKg) {
          const missingLabel = !profile
            ? "manca il profilo: peso, altezza, anno di nascita, sesso e livello di attività"
            : `dati mancanti nel profilo: ${completeness.missingRequired.join(", ")}`;
          return textResult({
            status: "error",
            missingFields: completeness.missingRequired,
            message: `Impossibile calcolare il piano (${missingLabel}). Usa diet_propose_profile_setup per completare il profilo prima di generare i target.`,
          });
        }

        const cheatConfig = {
          mealsPerWeek: params.cheatMealsPerWeek ?? 0,
          bufferKcalPerMeal: params.cheatBufferKcalPerMeal ?? 0,
          ...(params.cheatDays ? { days: params.cheatDays } : {}),
        };

        const computed = buildNutritionTargets({
          tdeeKcal,
          weightKg,
          estimatedBfPct,
          goalType: params.goalType,
          weeklyWorkouts,
          deficitOrSurplusPct: params.deficitOrSurplusPct,
          carbCyclingDeltaKcal: params.carbCyclingDeltaKcal,
          cheatConfig: {
            mealsPerWeek: cheatConfig.mealsPerWeek,
            bufferKcalPerMeal: cheatConfig.bufferKcalPerMeal,
          },
        });

        const payload: DietPlanPatchPayload = {
          mode: params.mode,
          ...(params.planId ? { planId: params.planId } : {}),
          name: params.name.trim(),
          goalType: params.goalType,
          trainingDayTargets: computed.trainingDay,
          restDayTargets: computed.restDay,
          cheatConfig,
          ...(params.weeklyTemplate
            ? { weeklyTemplate: params.weeklyTemplate }
            : {}),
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
            actionType: "diet.plan_patch",
            payload,
            // Patch di piano: nessuna chiave, un secondo giro è una correzione da mostrare.
            dedupeKey: null,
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
          computedTargets: computed,
          summary: `Proposta piano "${payload.name}" in attesa di conferma utente.`,
        });
      },
    },

    {
      name: "diet_propose_recipe",
      label: DIET_TOOL_LABELS.diet_propose_recipe!,
      description:
        "Calcola e certifica i macro di una ricetta con `dietEngine` e prepara una card HITL `diet.recipe` in attesa di conferma utente. Non scrive mai direttamente nel DB.",
      parameters: DietProposeRecipeParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietProposeRecipeParamsSchema>,
      ) {
        if (params.mode === "update") {
          if (!params.recipeId) {
            return textResult({
              status: "error",
              message: "recipeId obbligatorio quando mode = update.",
            });
          }
          try {
            dietSvc.getRecipe(instanceIdOf(ctx), params.recipeId);
          } catch {
            return textResult({
              status: "error",
              message: "Ricetta non trovata.",
            });
          }
        }

        let calculated;
        try {
          calculated = dietSvc.calculateRecipeForUser(instanceIdOf(ctx), {
            ingredients: params.ingredients,
            targetKcal: params.targetKcal,
            gramStep: params.gramStep,
          });
        } catch (err) {
          return textResult({
            status: "error",
            message:
              err instanceof Error
                ? err.message
                : "Ingredienti non validi o non accessibili",
          });
        }

        const payload: DietRecipePayload = {
          mode: params.mode,
          ...(params.recipeId ? { recipeId: params.recipeId } : {}),
          name: params.name.trim(),
          mealSlot: params.mealSlot,
          ingredients: calculated.ingredients,
          instructions: params.instructions ?? null,
          prepMinutes: params.prepMinutes ?? 15,
          tags: params.tags ?? [],
          computedMacros: calculated.macros,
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
            actionType: "diet.recipe",
            payload,
            dedupeKey: dietRecipeDedupeKey(payload),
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
          computedMacros: calculated.macros,
          summary: `Proposta ricetta "${payload.name}" (${calculated.macros.totalKcal} kcal) in attesa di conferma.`,
        });
      },
    },

    {
      name: "diet_propose_daily_log",
      label: DIET_TOOL_LABELS.diet_propose_daily_log!,
      description:
        "Prepara una card HITL `diet.daily_log` per registrare un pasto, uno sgarro oppure un check-in peso/BF. Non scrive mai direttamente nel DB.",
      parameters: DietProposeDailyLogParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietProposeDailyLogParamsSchema>,
      ) {
        const date = params.date ?? new Date().toISOString().slice(0, 10);
        let payload: DietDailyLogPayload;

        if (params.kind === "checkin") {
          if (params.weightKg === undefined) {
            return textResult({
              status: "error",
              message: "weightKg obbligatorio per un check-in.",
            });
          }
          payload = {
            kind: "checkin",
            date,
            weightKg: params.weightKg,
            bfPct: params.bfPct ?? null,
            waistCm: params.waistCm ?? null,
            energyLevel: params.energyLevel ?? null,
            notes: params.notes ?? null,
          };
        } else {
          if (!params.mealSlot) {
            return textResult({
              status: "error",
              message: "mealSlot obbligatorio per registrare un pasto.",
            });
          }

          let recipeKcal: number | undefined;
          let recipeP: number | undefined;
          let recipeC: number | undefined;
          let recipeF: number | undefined;
          let recipeName: string | undefined;

          if (params.recipeId) {
            try {
              const recipe = dietSvc.getRecipe(instanceIdOf(ctx), params.recipeId);
              const servings = params.servings ?? 1;
              recipeName = recipe.name;
              recipeKcal = Math.round(recipe.totalKcal * servings);
              recipeP = Number((recipe.proteinG * servings).toFixed(1));
              recipeC = Number((recipe.carbsG * servings).toFixed(1));
              recipeF = Number((recipe.fatG * servings).toFixed(1));
            } catch {
              return textResult({
                status: "error",
                message: "Ricetta non trovata.",
              });
            }
          }

          const kcal = params.kcal ?? recipeKcal;
          const proteinG = params.proteinG ?? recipeP;
          const carbsG = params.carbsG ?? recipeC;
          const fatG = params.fatG ?? recipeF;

          if (
            kcal === undefined ||
            proteinG === undefined ||
            carbsG === undefined ||
            fatG === undefined
          ) {
            return textResult({
              status: "error",
              message:
                "Specifica recipeId oppure kcal/proteinG/carbsG/fatG per registrare il pasto.",
            });
          }

          payload = {
            kind: "meal",
            date,
            mealSlot: params.mealSlot,
            recipeId: params.recipeId ?? null,
            description:
              params.description?.trim() || recipeName || "Pasto registrato",
            adherence:
              params.adherence ??
              (params.mealSlot === "cheat" ? "cheat" : "on_plan"),
            kcal,
            proteinG,
            carbsG,
            fatG,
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
            actionType: "diet.daily_log",
            payload,
            dedupeKey: dietDailyLogDedupeKey(payload),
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
            payload.kind === "checkin"
              ? `Proposta check-in (${payload.weightKg} kg) in attesa di conferma.`
              : `Proposta registrazione pasto "${payload.description}" in attesa di conferma.`,
        });
      },
    },

    {
      name: "diet_propose_checkin",
      label: DIET_TOOL_LABELS.diet_propose_checkin!,
      description:
        "Prepara una card HITL «Check-in corpo» (peso, BF, girovita, energia, note) che scrive un check-in e aggiorna il peso del profilo. Non scrive mai direttamente nel DB: alla conferma il check-in è registrato.",
      parameters: DietProposeCheckinParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DietProposeCheckinParamsSchema>,
      ) {
        const payload: DietDailyLogPayload = {
          kind: "checkin",
          date: params.date ?? new Date().toISOString().slice(0, 10),
          weightKg: params.weightKg,
          bfPct: params.bfPct ?? null,
          waistCm: params.waistCm ?? null,
          energyLevel: params.energyLevel ?? null,
          notes: params.notes ?? null,
        };
        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,
            instanceId: ctx.chatInstanceId ?? null,
            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: "diet.daily_log",
            payload,
            dedupeKey: dietDailyLogDedupeKey(payload),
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
          summary: `Proposta check-in (${payload.weightKg} kg) in attesa di conferma.`,
        });
      },
    },


    createGymGetMetricsTool(ctx, gymSvc),
    createGymGetTodayScheduleTool(ctx, gymSvc),
  ];
}
