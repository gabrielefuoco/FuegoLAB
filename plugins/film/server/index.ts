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
 * Routine di default settimanale dell'istanza YACA (ticket 07): ogni domenica alle 20:00
 * (ora italiana) controlla `stato` e propone voti/ricompilazione solo se ci sono novità;
 * altrimenti risponde in una riga senza aprire card né fare rumore.
 * Restano modificabili e disattivabili dalla schermata Routine del Core.
 */
export const FILM_DEFAULT_ROUTINE: PluginDefaultRoutine = {
  agentId: "yaca",
  name: "Revisione settimanale",
  instruction:
    'Controlla `stato` del profilo attivo (e `semi` se serve). Se `segnaliDopo` ≥ 3 oppure ci sono titoli visti senza voto (`tipo: "watched"`), crea la card `proponi_voti` (è un `post`: non chiamare `hitl_wait`) e, solo se `segnaliDopo` ≥ 3, suggerisci all\'utente di ricompilare con `compila` dopo aver compilato la card dei voti (non lanciare `compila` da sola). Se non c\'è niente di nuovo, rispondi in una riga che è tutto tranquillo senza proporre nulla.',
  triggerKind: "schedule",
  cron: "0 20 * * 0",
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
  const hitlHandlers = createFilmHitlHandlers({ yaca });
  // Le azioni dirette (tool e rotte del pannello) passano da qui: stesso giro di topic,
  // così una scrittura riuscita scade le card che descrivevano lo stato di prima.
  const invalidateTopics = createFilmTopicInvalidator({
    databases: filmInvalidationDatabases(options.db),
    hitlHandlers,
  });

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
  DEFAULT_YACA_TIMEOUT_MS,
  FILM_MAX_ROWS,
  FILM_PREVIEW_MAX_CARDS,
  FILM_TOKEN_SECRET_KEY,
  YACA_EXPLORE_GROUP_ORDER,
  YACA_PROFILE_EMOJI_MAX,
  YACA_PROFILE_NAME_MAX,
  YacaApiError,
  buildYacaTokenLabel,
  createYacaClient,
  resolveYacaBaseUrl,
  type TokenReadResult,
  type YacaActivateProfileResult,
  type YacaAuthResponse,
  type YacaClient,
  type YacaClientOptions,
  type YacaDeleteProfileResult,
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
  type YacaPreviewCard,
  type YacaPreviewDiagnosis,
  type YacaPreviewResult,
  type YacaProfile,
  type YacaProfileMutationResult,
  type YacaProfileTipo,
  type YacaProfilesResult,
  type YacaRowsResult,
  type YacaStateCompileInfo,
  type YacaStateResult,
  type YacaStateRowSummary,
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
  FILM_DELETE_PROFILE_ACTION_TYPE,
  FILM_EMPTY_CURE_ACTION_TYPE,
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_PROPOSAL_MAX_SEEDS,
  FILM_PROPOSAL_TYPES,
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  FILM_VOTE_CHOICES,
  PROFILE_DELETE_LOSSES,
  FilmEmptyCurePayloadSchema,
  createFilmHitlHandlers,
  filmDeleteProfileDedupeKey,
  filmEmptyCureDedupeKey,
  filmProposalDedupeKey,
  filmVotesDedupeKey,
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
  type FilmTopicInvalidator,
  type FilmTopicInvalidatorInput,
  type FilmTopicInvalidatorOptions,
} from "./invalidation";
export { FILM_TOOL_LABELS, createTools, type FilmToolsDeps } from "./tools";
export { YACA_SYSTEM_PROMPT } from "./prompt";
export default filmBackendApp;
