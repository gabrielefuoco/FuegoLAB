import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb } from "@core/db/client";
import type { HitlDatabase } from "@core/hitl/propose";
import {
  createInstanceResolver,
  type InstanceResolver,
} from "@core/instances";
import { defineBackendApp, type RegisteredBackendApp } from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import { fitnessCapabilities } from "../capabilities";
import {
  createDietService,
  dietService as defaultDietService,
  type DietService,
} from "./dietService";
import {
  createFitnessService,
  fitnessService as defaultFitnessService,
  type FitnessService,
} from "./fitnessService";
import type { FetchLike } from "./foodSources";
import {
  createGymService,
  gymService as defaultGymService,
  type FitnessDatabase,
  type GymService,
} from "./gymService";
import { createFitnessHitlHandlers } from "./hitlHandlers";
import { DIETITIAN_SYSTEM_PROMPT, GYM_COACH_SYSTEM_PROMPT } from "./prompts";
import { mountDietRoutes } from "./routes/diet";
import { mountGymRoutes } from "./routes/gym";
import { mountProfileRoutes } from "./routes/profile";
import { mountVbtRoutes } from "./routes/vbt";
import {
  createVbtService,
  vbtService as defaultVbtService,
  type VbtService,
  type VbtServiceDeps,
} from "./vbtService";
import { fitnessSchema } from "./schema";
import { ensureFoodCatalogue } from "./seed/catalogue";
import {
  NUTRIZIONE_SKILL_DIRNAME,
  PALESTRA_SKILL_DIRNAME,
  nutrizioneSkillFiles,
  palestraSkillFiles,
} from "./skill";
import {
  STALE_SESSION_AFTER_MS,
  closeStaleActiveWorkouts,
  staleSessionEventText,
} from "./staleSessions";
import {
  createDietitianTools,
  createGymCoachTools,
  DIET_TOOL_LABELS,
  GYM_TOOL_LABELS,
} from "./tools";

export interface CreateFitnessBackendAppOptions {
  db?: FitnessDatabase;
  now?: () => Date;
  fetchImpl?: FetchLike;
  /**
   * Risolve l'istanza di una rotta (`?instance=` o istanza di default "Palestra").
   * Lo fornisce il core con il db vero; senza core (test) si usa `options.db`.
   */
  resolveInstance?: InstanceResolver;
  vbtService?: VbtService;
  vbt?: Omit<VbtServiceDeps, "db" | "now" | "fetchImpl">;
}

export function createFitnessBackendApp(
  options: CreateFitnessBackendAppOptions = {},
): RegisteredBackendApp {
  const gymSvc: GymService =
    options.db || options.now
      ? createGymService({ db: options.db, now: options.now })
      : defaultGymService;

  const dietSvc: DietService =
    options.db || options.now || options.fetchImpl
      ? createDietService({
          db: options.db,
          now: options.now,
          fetchImpl: options.fetchImpl,
        })
      : defaultDietService;

  const fitnessSvc: FitnessService =
    options.db || options.now
      ? createFitnessService({ db: options.db, now: options.now })
      : defaultFitnessService;

  const vbtSvc: VbtService =
    options.vbtService ??
    (options.db || options.now || options.fetchImpl || options.vbt
      ? createVbtService({
          db: options.db,
          now: options.now,
          fetchImpl: options.fetchImpl,
          ...options.vbt,
        })
      : defaultVbtService);

  const database = options.db as unknown as HitlDatabase | undefined;
  const resolveInstance =
    options.resolveInstance ??
    createInstanceResolver(options.db ?? defaultDb);

  const gymCoachAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "gym-coach",
    name: "Coach Palestra",
    systemPrompt: GYM_COACH_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "gym_list_exercises",
      "gym_get_history",
      "gym_set_session_estimate",
      "gym_get_metrics",
      "gym_propose_template",
      "gym_propose_exercise_tuning",
      "gym_list_templates",
      "gym_list_workouts",
      "gym_propose_delete",
      "gym_vbt_list_captures",
      "gym_vbt_get_analysis",
      "gym_vbt_reanalyze",
      "diet_get_nutrition_state",
    ],
    // File sì, comandi no (come il Libraio): note e schede nel workspace, nessuna shell.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    // Il metodo del Coach (ticket 237): skill seminata in <workspace>/skills/palestra/.
    skillSeeds: { [PALESTRA_SKILL_DIRNAME]: palestraSkillFiles() },
    toolLabels: GYM_TOOL_LABELS,
    createTools: (ctx) =>
      createGymCoachTools(ctx, {
        gymService: gymSvc,
        dietService: dietSvc,
        fitnessService: fitnessSvc,
        vbtService: vbtSvc,
        database,
      }),
  };

  const dietitianAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "dietitian",
    name: "Nutrizionista",
    systemPrompt: DIETITIAN_SYSTEM_PROMPT,
    thinkingLevel: "low",
    toolNames: [
      "diet_search_foods",
      "diet_get_plan_and_recipes",
      "diet_calculate_recipe",
      "diet_get_nutrition_state",
      "diet_propose_profile_setup",
      "diet_propose_plan_update",
      "diet_propose_recipe",
      "diet_propose_daily_log",
      "diet_propose_checkin",
      "gym_get_metrics",
      "gym_get_today_schedule",
    ],
    // File sì, comandi no (come il Libraio e il coach): la pagina File del dietista mostrava
    // «questo agente non ha un workspace» — vera come stato, inutile come prodotto.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    // Il metodo del Nutrizionista (ticket 237): skill in <workspace>/skills/nutrizione/.
    skillSeeds: { [NUTRIZIONE_SKILL_DIRNAME]: nutrizioneSkillFiles() },
    toolLabels: DIET_TOOL_LABELS,
    createTools: (ctx) =>
      createDietitianTools(ctx, {
        gymService: gymSvc,
        dietService: dietSvc,
        fitnessService: fitnessSvc,
        database,
      }),
  };

  return defineBackendApp({
    id: "fitness",
    capabilities: fitnessCapabilities,
    schema: fitnessSchema,
    agents: {
      "gym-coach": gymCoachAgent,
      dietitian: dietitianAgent,
    },
    hitlHandlers: createFitnessHitlHandlers({
      gymService: gymSvc,
      dietService: dietSvc,
      fitnessService: fitnessSvc,
    }),

    // Il battito del plugin (ticket 235): ogni 5 minuti chiude le sessioni attive da più di
    // 4 ore e alza un evento al Coach (che stima RPE e durata e lo dice con una notifica).
    tick: {
      intervalMs: 5 * 60 * 1000,
      run: ({ now, raiseAgentEvent }) => {
        const staleDb = options.db ?? defaultDb;
        for (const closed of closeStaleActiveWorkouts(staleDb, null, now)) {
          raiseAgentEvent({
            agentId: "gym-coach",
            instanceId: closed.instanceId,
            text: staleSessionEventText(closed),
            eventKey: `stale-session:${closed.workoutId}`,
          });
        }
      },
    },

    mountRoutes(api: Hono<AppEnv>) {
      // Catalogo alimenti (ticket 238): alla prima richiesta utile, se `foods` non ha righe
      // base, si importa il CREA (con ripiego sulla base USDA). Best-effort: la richiesta
      // non aspetta l'import e un errore di rete non la fa fallire.
      // Nei test senza un `fetchImpl` finto (NODE_ENV=test) non si tocca la rete: l'import
      // automatico si prova in `catalogue.test.ts`; chi vuole il giro completo dal finto.
      if (options.fetchImpl !== undefined || process.env.NODE_ENV !== "test") {
        api.use("/fitness/*", async (_c, next) => {
          void ensureFoodCatalogue({
            db: options.db ?? defaultDb,
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          }).catch(() => {});
          await next();
        });
      }
      // Un solo punto di composizione: i quattro gruppi di rotte vivono in `./routes/*`.
      mountProfileRoutes(api, { fitnessSvc, resolveInstance });
      mountGymRoutes(api, { gymSvc, resolveInstance });
      mountDietRoutes(api, { dietSvc, resolveInstance });
      mountVbtRoutes(api, { vbtSvc, resolveInstance });
    },
  });
}

export const fitnessBackendApp: RegisteredBackendApp = createFitnessBackendApp();

export {
  createDietService,
  dietService,
  type DietService,
  type DietServiceDeps,
} from "./dietService";
export {
  createFitnessService,
  estimateProfileTdee,
  fitnessService,
  PROFILE_RANGES,
  profileCompleteness,
  validateProfilePatch,
  type FitnessService,
  type FitnessServiceDeps,
} from "./fitnessService";
export {
  backfillCatalogVbtProfiles,
  CATALOG_VBT_PROFILES,
  ensureExercisesSeeded,
  FITNESS_EXERCISES_CATALOG,
  MUSCLE_GROUPS,
  seedExercisesForAllUsers,
  seedExercisesForInstance,
  seedExercisesForUser,
  vbtProfileForCatalogSlug,
  type CatalogExerciseSeed,
  type ExerciseSeedSummary,
} from "./seed/exercisesCatalog";
export {
  createGymService,
  gymService,
  resolveEffectiveVbtProfile,
  type FitnessDatabase,
  type GymService,
  type GymServiceDeps,
} from "./gymService";
export {
  buildVbtNotes,
  countCsvDataRows,
  createVbtService,
  loadVbtConfig,
  VbtConflictError,
  vbtService,
  VBT_ROM_MODES,
  type VbtCaptureLinkedSet,
  type VbtCaptureReportDetail,
  type VbtCaptureReportSummary,
  type VbtConfig,
  type VbtScheduler,
  type VbtService,
  type VbtServiceDeps,
  type VbtTimerHandle,
} from "./vbtService";
export { fitnessCapabilities } from "../capabilities";
export { fitnessSchema } from "./schema";
export {
  createFitnessHitlHandlers,
  fitnessHitlHandlers,
} from "./hitlHandlers";
export {
  DIETITIAN_SYSTEM_PROMPT,
  GYM_COACH_SYSTEM_PROMPT,
} from "./prompts";
export {
  createDietitianTools,
  createGymCoachTools,
  DIET_TOOL_LABELS,
  GYM_TOOL_LABELS,
} from "./tools";

export default fitnessBackendApp;
