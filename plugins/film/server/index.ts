import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb, type CoreDb } from "@core/db/client";
import {
  createInstanceResolver,
  roleOf,
  type InstanceResolver,
  type InstanceRole,
} from "@core/instances";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import type {
  BackendAgentDefinition,
  PluginDefaultRoutine,
} from "@core/registry/types";
import type {
  PluginSecretDeleter,
  PluginSecretReader,
  PluginSecretWriter,
} from "@core/secrets/service";
import { filmCapabilities } from "../capabilities";
import {
  createFilmDetailService,
  type FilmDetailServiceOptions,
} from "./detail";
import { createFilmHitlHandlers } from "./hitlHandlers";
import { YACA_SYSTEM_PROMPT } from "./prompt";
import { mountFilmRoutes } from "./routes";
import { createYacaSkillSeeds } from "./skills";
import {
  FILM_TOOL_LABELS,
  YACA_COMMANDS,
  YACA_TOOL_DESCRIPTION,
  YACA_TOOL_LABEL,
  YACA_TOOL_NAME,
  YacaToolParamsSchema,
  createTools,
  createYacaCliTool,
  createYacaCommands,
  parseYacaCommandLine,
  tokenizeCommandLine,
  type FilmToolsDeps,
  type ParsedYacaInvocation,
  type YacaToolInput,
} from "./tools";
import {
  FILM_TOKEN_SECRET_KEY,
  createYacaClient,
  type YacaClientOptions,
} from "./yacaClient";
import {
  DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS,
  DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES,
  DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
} from "./swrCache";

/**
 * Routine di default dell'istanza YACA (film-v2/06): ogni notte alle 03:00 (ora italiana)
 * lavora da sola — ricompila se ci sono segnali nuovi, sistema la cura con mano libera
 * (azioni dirette annotate in `scelte.md`) e crea il post dei voti per i titoli visti e
 * non votati che non sono già in un post aperto. Se non c'è nulla, risponde in una riga
 * senza aprire card né fare rumore. Resta modificabile e disattivabile dalla schermata Routine.
 */
export const FILM_DEFAULT_ROUTINE: PluginDefaultRoutine = {
  agentId: "yaca",
  name: "Revisione notturna",
  instruction:
    'Ogni notte leggi `stato` del profilo attivo (e `semi`/`righe`/`cura` se serve). ' +
    '(a) Se `segnaliDopo` ≥ 1 ricompila la home con `compila` (azione diretta, nessuna card) e annota in `scelte.md`. ' +
    '(b) Hai mano libera sulla cura: riordina, rinomina o sistema le righe quando è chiaramente utile (azioni dirette, annota in `scelte.md`); non fare cambi cosmetici a ogni giro. ' +
    '(c) Crea il post dei voti con `proponi_voti` per i titoli visti e non ancora votati che non sono già in un post voti aperto (fino a 5 titoli): è una card `post`, quindi non chiamare `hitl_wait`. ' +
    '(d) Se non c\'è nulla da fare rispondi in una riga che è tutto tranquillo, senza proporre nulla. ' +
    'Nella routine non chiamare mai `hitl_wait`: `proponi_voti` è una card `post`.',
  triggerKind: "schedule",
  cron: "0 3 * * *",
  timezone: "Europe/Rome",
};

export interface CreateFilmBackendAppOptions {
  db?: CoreDb;
  /** Risolve l'istanza di una rotta (`?instance=` o istanza di default dell'utente). */
  resolveInstance?: InstanceResolver;
  /** Legge il ruolo dell'utente nell'istanza sul db reale del Core (evita lo scoped db). */
  roleOf?: (instanceId: string, userId: string) => InstanceRole | null;
  /** Lettore dei segreti d'istanza passato dal Core. */
  getSecret?: PluginSecretReader;
  /** Scrittore dei segreti d'istanza passato dal Core (evita che il token esca al client). */
  setSecret?: PluginSecretWriter;
  /** Rimozione dei segreti d'istanza passata dal Core (idempotente). */
  deleteSecret?: PluginSecretDeleter;
  /** Configurazione opzionale del client YACA (baseUrl, timeout, fetchImpl nei test). */
  yaca?: Omit<YacaClientOptions, "getSecret">;
  /** Opzioni opzionali per la cache delle schede titolo (ticket 05). */
  detail?: Omit<FilmDetailServiceOptions, "yaca">;
}

export function createFilmBackendApp(
  options: CreateFilmBackendAppOptions = {},
): RegisteredBackendApp {
  const database = options.db ?? defaultDb;
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(database);
  const getRole =
    options.roleOf ??
    ((instanceId: string, userId: string) => roleOf(database, instanceId, userId));
  const { setSecret, deleteSecret } = options;
  const yaca = createYacaClient({
    responseCacheFreshTtlMs: DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS,
    responseCacheStaleMaxMs: DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
    responseCacheMaxEntries: DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES,
    ...(options.yaca ?? {}),
    ...(options.getSecret ? { getSecret: options.getSecret } : {}),
  });
  const detail = createFilmDetailService({
    yaca,
    ...(options.detail ?? {}),
  });

  const hitlHandlers = createFilmHitlHandlers({ yaca });

  const yacaAgent: BackendAgentDefinition = {
    id: "yaca",
    name: "YACA",
    systemPrompt: YACA_SYSTEM_PROMPT,
    thinkingLevel: "low",
    // `workspace: true` + `skills: "readonly"` (senza sandbox/terminale) servono alla skill
    // OpenUI (`skills/widget`) e alla skill condivisa `artefatti` seminate dal Core.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    // I documenti di memoria per profilo (`gusti.md`, `scelte.md`, `contesti/*.md`) vivono
    // in `persone/<profilo>/` come artefatti; `inbox/` e `skills/` restano in sola lettura.
    policy: { writableDirs: ["notes", "scripts", "out", "persone"] },
    // Le 6 skill read-only (`curatela`, `cataloghi`, `libreria-stremio`, `profili-voti`,
    // `documenti-routine`, `cold-start`) vengono seminate dal Core in `<workspace>/skills/<nome>/`.
    skillSeeds: createYacaSkillSeeds(),
    toolLabels: { [YACA_TOOL_NAME]: YACA_TOOL_LABEL },
    createTools: (ctx) => createTools(ctx, { yaca, detail }),
  };

  return defineBackendApp({
    id: "film",
    capabilities: filmCapabilities,
    defaultInstanceName: "Cinema",
    secrets: [{ key: FILM_TOKEN_SECRET_KEY, label: "Token API YACA" }],
    agents: { yaca: yacaAgent },
    defaultRoutine: FILM_DEFAULT_ROUTINE,
    hitlHandlers,
    mountRoutes(api: Hono<AppEnv>) {
      mountFilmRoutes(api, {
        resolveInstance,
        getRole,
        setSecret,
        deleteSecret,
        yaca,
        detail,
      });
    },
  });
}

/** Dichiarazione statica usata dal registry generato (`scripts/gen-plugin-registry.ts`). */
export const filmBackendApp: RegisteredBackendApp = createFilmBackendApp();

export {
  DEFAULT_STREMIO_LOGIN_URL,
  DEFAULT_YACA_BASE_URL,
  DEFAULT_YACA_COMPILE_TIMEOUT_MS,
  DEFAULT_YACA_GRAPH_CONCURRENCY,
  DEFAULT_YACA_GRAPH_TIMEOUT_MS,
  DEFAULT_YACA_PRESET_CACHE_TTL_MS,
  DEFAULT_YACA_SEARCH_RETRY_DELAYS_MS,
  DEFAULT_YACA_SEARCH_TIMEOUT_MS,
  DEFAULT_YACA_TIMEOUT_MS,
  FILM_MAX_ROWS,
  FILM_PREVIEW_MAX_CARDS,
  FILM_TOKEN_SECRET_KEY,
  YACA_EXPLORE_GROUP_ORDER,
  YACA_PROFILE_EMOJI_MAX,
  YACA_PROFILE_NAME_MAX,
  YACA_PROFILE_TYPES,
  YacaApiError,
  buildPresetCategoryMap,
  buildYacaTokenLabel,
  createYacaClient,
  extractSafeHost,
  isYacaProfileTipo,
  lookupPresetCategory,
  normalizzaSemiChiavi,
  normalizeYacaSeed,
  normalizeYacaSeeds,
  normalizeYacaStremioAddons,
  normalizeYacaStremioYacaAction,
  normalizeYacaStremioAddonClone,
  normalizeYacaStremioProfileAddons,
  normalizeYacaStremioProfiles,
  resolveYacaBaseUrl,
  sanitizeStremioAddon,
  sanitizeStremioMutationPayload,
  type TokenReadResult,
  type YacaActivateProfileResult,
  type YacaAuthResponse,
  type YacaClient,
  type YacaClientOptions,
  type YacaDeleteProfileResult,
  type YacaDuplicateProfileResult,
  type YacaErrorKind,
  type YacaExploreEntry,
  type YacaExploreFonte,
  type YacaExploreGroupKey,
  type YacaExploreOrderResult,
  type YacaExploreResult,
  type YacaExploreTipo,
  type YacaExploreToggleResult,
  type YacaHydratedRow,
  type YacaInstallResult,
  type YacaLinkStremioProfileResult,
  type YacaPreviewCard,
  type YacaPreviewDiagnosis,
  type YacaPreviewResult,
  type YacaProfile,
  type YacaProfileMutationResult,
  type YacaProfileTipo,
  type YacaProfilesResult,
  type YacaRowsResult,
  type YacaSanitizedAddon,
  type YacaSeed,
  type YacaStateCompileInfo,
  type YacaStateResult,
  type YacaStateRowSummary,
  type YacaStremioAddonItem,
  type YacaStremioAddonsResult,
  type YacaStremioYacaActionResult,
  type YacaStremioYacaStatus,
  type YacaStremioAddonCloneResult,
  type YacaStremioCloneMode,
  type YacaStremioProfileAddonAction,
  type YacaStremioProfileAddonsResult,
  type YacaStremioProfileLink,
  type YacaStremioProfilesResult,
  type YacaStremioSubProfile,
  type YacaVersioni,
} from "./yacaClient";

export {
  DEFAULT_DETAIL_CACHE_TTL_MS,
  MEDIUM_AMBIGUO_CODE,
  MediumAmbiguoError,
  buildStremioMetaUrl,
  buildStremioMetaUrlById,
  createFilmDetailService,
  extractTmdbIdFromString,
  filmTitlesMatch,
  normalizeFilmMedium,
  normalizeFilmTitle,
  normalizeStremioMeta,
  parseCardId,
  parseMedium,
  parseTmdbId,
  resolveTitleMedium,
  tryGetFilmDetail,
  type ParsedCardId,
  type MediumAmbiguoReason,
  type ResolveFilmMediumOptions,
  type ResolvedFilmMedium,
  type FilmDetail,
  type FilmDetailService,
  type FilmDetailServiceOptions,
  type FilmMedium,
  type FilmRowTitle,
  type FilmRowWidget,
  type FilmTrailer,
} from "./detail";
export {
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  FILM_VOTE_CHOICES,
  FilmMediumSchema,
  FilmVoteChoiceSchema,
  FilmVoteItemSchema,
  FilmVotesPayloadSchema,
  createFilmHitlHandlers,
  filmVotesDedupeKey,
  type FilmHitlHandlersOptions,
  type FilmVoteChoice,
  type FilmVoteItem,
  type FilmVoteOutcome,
  type FilmVoteOutcomeStatus,
  type FilmVotesCompileSummary,
  type FilmVotesPayload,
  type FilmVotesResult,
} from "./hitlHandlers";
export {
  FILM_TOOL_LABELS,
  YACA_COMMANDS,
  YACA_TOOL_DESCRIPTION,
  YACA_TOOL_LABEL,
  YACA_TOOL_NAME,
  YacaToolParamsSchema,
  createTools,
  createYacaCliTool,
  createYacaCommands,
  parseYacaCommandLine,
  tokenizeCommandLine,
  type FilmToolsDeps,
  type ParsedYacaInvocation,
  type YacaToolInput,
};
export { YACA_SYSTEM_PROMPT } from "./prompt";
export {
  DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS,
  DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES,
  DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
  createSwrCache,
  type SwrCache,
  type SwrCacheOptions,
} from "./swrCache";
export default filmBackendApp;
