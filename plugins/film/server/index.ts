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
import {
  createFilmTopicInvalidator,
  filmInvalidationDatabases,
  type FilmTopicInvalidator,
} from "./invalidation";
import { YACA_SYSTEM_PROMPT } from "./prompt";
import { mountFilmRoutes } from "./routes";
import { FILM_TOOL_LABELS, createTools } from "./tools";
import {
  FILM_TOKEN_SECRET_KEY,
  createYacaClient,
  type YacaClientOptions,
} from "./yacaClient";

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
    'Nella routine non usare mai card `confirm` né `hitl_wait`: non c\'è nessuno ad aspettare.',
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
    ...(options.yaca ?? {}),
    ...(options.getSecret ? { getSecret: options.getSecret } : {}),
  });
  const detail = createFilmDetailService({
    yaca,
    ...(options.detail ?? {}),
  });

  // Gli handler servono due volte: al Core (per la natura e i topic delle card) e
  // all'invalidazione delle azioni dirette (per leggere i topic dichiarati dal payload).
  // Il riferimento all'invalidatore è tardivo perché l'invalidatore stesso legge i topic
  // dagli handler: le due cose si costruiscono una dopo l'altra senza ciclo.
  let invalidateTopicsRef: FilmTopicInvalidator | undefined;
  const hitlHandlers = createFilmHitlHandlers({
    yaca,
    invalidateTopics: (input) => invalidateTopicsRef?.(input) ?? 0,
  });
  // Le azioni dirette (tool e rotte del pannello) passano da qui: stesso giro di topic,
  // così una scrittura riuscita scade le card che descrivevano lo stato di prima.
  const invalidateTopics = createFilmTopicInvalidator({
    databases: filmInvalidationDatabases(options.db),
    hitlHandlers,
  });
  invalidateTopicsRef = invalidateTopics;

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
    toolLabels: FILM_TOOL_LABELS,
    createTools: (ctx) => createTools(ctx, { yaca, detail, invalidateTopics }),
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
        invalidateTopics,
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
  buildYacaTokenLabel,
  createYacaClient,
  extractSafeHost,
  isYacaProfileTipo,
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
  createFilmDetailService,
  filmTitlesMatch,
  normalizeFilmMedium,
  normalizeFilmTitle,
  normalizeStremioMeta,
  parseMedium,
  parseTmdbId,
  resolveTitleMedium,
  tryGetFilmDetail,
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
  AGENT_ROW_ID_REGEX,
  FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE,
  FILM_DELETE_PROFILE_ACTION_TYPE,
  FILM_EMPTY_CURE_ACTION_TYPE,
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_PROPOSAL_MAX_SEEDS,
  FILM_PROPOSAL_TYPES,
  FILM_REMOVE_STREMIO_ITEM_ACTION_TYPE,
  FILM_REPAIR_STREMIO_LIBRARY_ACTION_TYPE,
  FILM_RESTORE_STREMIO_LIBRARY_ACTION_TYPE,
  FILM_STREMIO_ADDON_ACTIONS,
  FILM_STREMIO_ADDON_ACTION_TYPE,
  FILM_STREMIO_PROFILE_ADDON_ACTION_TYPE,
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  FILM_VOTE_CHOICES,
  PROFILE_DELETE_LOSSES,
  STREMIO_REPAIR_PREVIEW_MAX_ITEMS,
  FilmChangeProfileTypePayloadSchema,
  FilmEmptyCurePayloadSchema,
  FilmRemoveStremioItemPayloadSchema,
  FilmRepairStremioLibraryPayloadSchema,
  FilmRestoreStremioLibraryPayloadSchema,
  FilmStremioAddonPayloadSchema,
  FilmStremioProfileAddonPayloadSchema,
  createFilmHitlHandlers,
  filmChangeProfileTypeDedupeKey,
  filmDeleteProfileDedupeKey,
  filmEmptyCureDedupeKey,
  filmProposalDedupeKey,
  filmRemoveStremioItemDedupeKey,
  filmRepairStremioLibraryDedupeKey,
  filmRestoreStremioLibraryDedupeKey,
  filmStremioAddonDedupeKey,
  filmStremioProfileAddonDedupeKey,
  filmVotesDedupeKey,
  type FilmChangeProfileTypePayload,
  type FilmChangeProfileTypeResult,
  type FilmDeleteProfilePayload,
  type FilmDeleteProfileResult,
  type FilmEmptyCurePayload,
  type FilmEmptyCureResult,
  type FilmHitlHandlersOptions,
  type FilmProposalCompileSummary,
  type FilmProposalPayload,
  type FilmProposalResult,
  type FilmProposalSeed,
  type FilmProposalType,
  type FilmRemoveStremioItemPayload,
  type FilmRemoveStremioItemResult,
  type FilmRepairStremioLibraryPayload,
  type FilmRepairStremioLibraryResult,
  type FilmRestoreStremioLibraryPayload,
  type FilmRestoreStremioLibraryResult,
  type FilmStremioAddonAction,
  type FilmStremioAddonPayload,
  type FilmStremioAddonResult,
  type FilmStremioProfileAddonPayload,
  type FilmStremioProfileAddonResult,
  type FilmVoteChoice,
  type FilmVoteItem,
  type FilmVoteOutcome,
  type FilmVoteOutcomeStatus,
  type FilmVotesPayload,
  type FilmVotesResult,
} from "./hitlHandlers";
export {
  FILM_APP_ID,
  createFilmTopicInvalidator,
  filmCureTopic,
  filmCureTopics,
  filmInvalidationDatabases,
  filmProfileDeleteTopics,
  filmProfileRenameTopics,
  filmProfileTopic,
  filmProfileTypeChangeTopics,
  filmStremioAddonTopic,
  filmStremioAddonTopics,
  type FilmTopicInvalidator,
  type FilmTopicInvalidatorInput,
  type FilmTopicInvalidatorOptions,
} from "./invalidation";
export { FILM_TOOL_LABELS, createTools, type FilmToolsDeps } from "./tools";
export { YACA_SYSTEM_PROMPT } from "./prompt";
export default filmBackendApp;
