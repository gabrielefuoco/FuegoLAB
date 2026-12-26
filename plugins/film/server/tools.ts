import fs from "node:fs";
import path from "node:path";
import { Type, type Static } from "typebox";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { workspaceDirFor } from "@core/workspace/paths";
import {
  listPendingActionsByType,
  listResolvedActionsByType,
  proposePendingAction,
  type HitlDatabase,
} from "@core/hitl/propose";
import {
  MediumAmbiguoError,
  MEDIUM_AMBIGUO_CODE,
  createFilmDetailService,
  normalizeFilmMedium,
  resolveTitleMedium,
  tryGetFilmDetail,
  type FilmDetail,
  type FilmDetailService,
  type FilmMedium,
} from "./detail";
import {
  CURA_MAX_OPS,
  CureEditError,
  SEME_CHIAVE_PATTERN,
  applicaDeltaCura,
  chiaveSeme,
  parseChiaveSeme,
  type CuraDeltaInput,
  type CuraOperazione,
  type SemeCura,
} from "../shared/cureEditing";
import {
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  filmVotesDedupeKey,
  type FilmVoteItem,
  type FilmVotesPayload,
} from "./hitlHandlers";
import {
  YACA_STREMIO_ADDON_ID,
  sanitizeAddonHealthItem,
  sanitizeAddonHost,
  sanitizeAddonListResponse,
  sanitizeAddonMessage,
  sanitizeSnapshotItem,
  violaShrinkGuard,
} from "./stremioAddon";
import {
  collectCureRowIds,
  extractEffectiveRowOrder,
  extractLiveRowIds,
  extractRequestedOrder,
  findMissingCureRowIds,
  validateNascondiOps,
  validateSemiMotoreOps,
  verifyEngineRowsAfterCompile,
  verifyRequestedOrder,
} from "./cureValidation";
import { translateYacaCureError } from "./errorTranslation";
import {
  YACA_TOOL_DESCRIPTION,
  YACA_TOOL_LABEL,
  YACA_TOOL_NAME,
  YacaToolParamsSchema,
  createYacaCliTool,
  parseYacaCommandLine,
  tokenizeCommandLine,
  type ParsedYacaInvocation,
  type YacaToolInput,
} from "./yacaCli";
import {
  YACA_EXPLORE_GROUP_ORDER,
  YACA_PROFILE_EMOJI_MAX,
  YACA_PROFILE_NAME_MAX,
  YACA_PROFILE_TYPES,
  YacaApiError,
  extractSafeHost,
  isYacaProfileTipo,
  normalizzaIdCard,
  normalizzaSemiChiavi,
  normalizeYacaIgnorati,
  normalizeYacaRisoluzioniSospette,
  normalizeYacaSeeds,
  type YacaClient,
  type YacaExploreEntry,
  type YacaExploreGroupKey,
  type YacaExploreResult,
  type YacaIgnorato,
  type YacaRisoluzioneSospetta,
  type YacaSeed,
} from "./yacaClient";

/**
 * Tool di lettura e scrittura dell'agente **YACA** (`film`, ticket 03–04, 12–13).
 *
 * Scelta progettuale:
 * - Un tool sottile per ogni rotta di YACA (nessuna aggregazione magica né stato locale):
 *   la fonte di verità resta l'API di YACA. Fanno eccezione le auto-compilazioni di
 *   `scrivi_cura`, `attiva_catalogo` e `ordina_cataloghi`, che dopo una scrittura riuscita
 *   lanciano subito `POST /compile` perché senza compilazione la home non si aggiorna.
 * - Ogni chiamata usa `yaca.requestForInstance`, che legge il Bearer dal segreto d'istanza
 *   del Core senza mai esporlo nei risultati o nei log.
 * - Nessun errore di YACA deve far fallire il turno: torna sempre un JSON con
 *   `status: "error"` (o `"partial"` se la modifica è salvata ma la compilazione no),
 *   `code` e `message` leggibile in italiano.
 * - Le liste lunghe vengono troncate in modo esplicito (`troncato: true` + conteggio totale)
 *   per tenere il contesto compatto.
 */

export const FILM_TOOL_LABELS: Record<string, string> = {
  stato: "Leggo lo stato del profilo...",
  semi: "Leggo i semi del profilo...",
  righe: "Leggo le righe della home...",
  cura: "Leggo la cura salvata...",
  spiega: "Spiego il punteggio del titolo...",
  vicini: "Cerco titoli simili...",
  cerca: "Cerco su YACA...",
  anteprima: "Genero l'anteprima...",
  dettaglio_titolo: "Leggo la scheda del titolo...",
  analizza_home: "Analizzo la qualità della home...",
  modifica_cura: "Applico le modifiche alla cura...",
  scrivi_cura: "Salvo e compilo la cura...",
  compila: "Compilo la home...",
  segna_gusto: "Registro il segnale...",
  togli_gusto: "Rimuovo il segnale...",
  ignora_seme: "Ignoro il seme...",
  togli_ignora_seme: "Ripristino il seme ignorato...",
  override_medium_seme: "Correggo il medium del seme...",
  override_item_libreria: "Correggo l'item in libreria...",
  rimuovi_item_libreria: "Rimuovo l'item dalla libreria...",
  profili: "Leggo i profili dell'account...",
  crea_profilo: "Creo il profilo...",
  rinomina_profilo: "Rinomino il profilo...",
  cambia_tipo_profilo: "Cambio il tipo del profilo e ricompilo...",
  attiva_profilo: "Cambio il profilo attivo...",
  elimina_profilo: "Elimino il profilo...",
  profili_stremio: "Leggo i sotto-profili Stremio...",
  addon_profilo_stremio: "Gestisco gli addon del sotto-profilo...",
  collega_profilo_stremio: "Collego il profilo a Stremio...",
  duplica_profilo: "Duplico il profilo...",
  visti_non_votati: "Elenco i titoli visti non votati...",
  proponi_voti: "Preparo la card dei voti...",
  cataloghi: "Leggo i cataloghi del profilo...",
  valuta_cataloghi: "Valuto la qualità dei cataloghi...",
  attiva_catalogo: "Aggiorno il catalogo e compilo...",
  ordina_cataloghi: "Riordino i cataloghi e compilo...",
  storico_cataloghi: "Leggo lo storico dei cataloghi...",
  manifest_stremio: "Leggo il manifest Stremio di YACA...",
  aggiorna_manifest_stremio: "Aggiorno il manifest Stremio...",
  catalogo_manuale: "Leggo i cataloghi manuali...",
  crea_catalogo_manuale: "Creo il catalogo manuale...",
  aggiorna_catalogo_manuale: "Aggiorno il catalogo manuale...",
  elimina_catalogo_manuale: "Elimino il catalogo manuale...",
  libreria: "Leggo la libreria dell'account...",
  aggiungi_watchlist: "Aggiungo il titolo in watchlist...",
  togli_watchlist: "Rimuovo il titolo dalla watchlist...",
  rimuovi_visti: "Gestisco rimozione dei visti...",
  addon_stremio: "Leggo gli addon di Stremio...",
  aggiorna_yaca: "Aggiorno l'addon YACA in Stremio...",
  libreria_stremio: "Leggo la libreria Stremio...",
  correggi_item_stremio: "Correggo l'item su Stremio...",
  rimuovi_item_stremio: "Rimuovo l'item da Stremio...",
  ripara_libreria_stremio: "Riparo la libreria Stremio...",
  snapshot_libreria_stremio: "Gestisco snapshot della libreria Stremio...",
  ripristina_libreria_stremio: "Ripristino la libreria Stremio...",
  gestisci_addon_stremio: "Gestisco gli addon di Stremio...",
  snapshot_addon_stremio: "Gestisco snapshot addon Stremio...",
  ripristina_addon_stremio: "Ripristino snapshot addon Stremio...",
};

/**
 * Elenco canonico dei 58 comandi esposti dal dispatcher CLI `yaca` (film-v10/01),
 * nello stesso ordine di registrazione di `createYacaCommands`.
 */
export const YACA_COMMANDS: readonly string[] = [
  "stato",
  "semi",
  "righe",
  "cura",
  "spiega",
  "vicini",
  "cerca",
  "anteprima",
  "dettaglio_titolo",
  "analizza_home",
  "modifica_cura",
  "scrivi_cura",
  "compila",
  "segna_gusto",
  "togli_gusto",
  "ignora_seme",
  "togli_ignora_seme",
  "override_medium_seme",
  "profili",
  "crea_profilo",
  "rinomina_profilo",
  "cambia_tipo_profilo",
  "attiva_profilo",
  "elimina_profilo",
  "visti_non_votati",
  "proponi_voti",
  "cataloghi",
  "valuta_cataloghi",
  "attiva_catalogo",
  "ordina_cataloghi",
  "storico_cataloghi",
  "manifest_stremio",
  "aggiorna_manifest_stremio",
  "catalogo_manuale",
  "crea_catalogo_manuale",
  "aggiorna_catalogo_manuale",
  "elimina_catalogo_manuale",
  "libreria",
  "aggiungi_watchlist",
  "togli_watchlist",
  "override_item_libreria",
  "rimuovi_item_libreria",
  "rimuovi_visti",
  "addon_stremio",
  "aggiorna_yaca",
  "libreria_stremio",
  "correggi_item_stremio",
  "rimuovi_item_stremio",
  "ripara_libreria_stremio",
  "snapshot_libreria_stremio",
  "ripristina_libreria_stremio",
  "gestisci_addon_stremio",
  "snapshot_addon_stremio",
  "ripristina_addon_stremio",
  "profili_stremio",
  "addon_profilo_stremio",
  "collega_profilo_stremio",
  "duplica_profilo",
];

export {
  YACA_TOOL_DESCRIPTION,
  YACA_TOOL_LABEL,
  YACA_TOOL_NAME,
  YacaToolParamsSchema,
  createYacaCliTool,
  parseYacaCommandLine,
  tokenizeCommandLine,
  type ParsedYacaInvocation,
  type YacaToolInput,
};

const DEFAULT_SEEDS_LIMIT = 50;
const MAX_SEEDS_LIMIT = 200;
const MAX_ROWS = 24;
const MAX_ROW_NAME_CHARS = 32;
const MAX_SEEDS_PER_ROW = 20;
const MAX_TITLES_PER_ROW = 15;
const MAX_TITLES_LIMIT = 60;
const MAX_CURE_OPS = CURA_MAX_OPS;
const MAX_EXPLAIN_CONTRIBUTIONS = 25;
const MAX_NEIGHBORS_K = 100;
const DEFAULT_NEIGHBORS_K = 20;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 15;
const MAX_PREVIEW_CARDS = 20;
const MAX_PREVIEW_BATCH_IDS = 10;
const PREVIEW_BATCH_CONCURRENCY = 3;
const DEFAULT_EVALUATE_SAMPLE = 10;
const MAX_EVALUATE_SAMPLE = 20;
const MAX_EVALUATE_CATALOGS = 30;
const MAX_EVALUATE_EXAMPLES = 5;
const DEFAULT_CATALOG_HISTORY_LIMIT = 20;
const MAX_CATALOG_HISTORY_LIMIT = 50;
const DEFAULT_EVALUATE_GROUPS: readonly YacaExploreGroupKey[] = [
  "suggerimenti",
  "watchlist",
  "creazioni",
];
const MAX_CATALOGS_PER_GROUP = 50;
const MAX_CATALOGS_LIMIT = 200;
const MAX_MANUAL_CATALOG_TITLES = 200;
const MAX_MANUAL_CATALOG_NAME_CHARS = 80;
const MAX_LIBRARY_ITEMS = 60;
const MAX_SUSPICIOUS_LIBRARY_EXAMPLES = 5;
const MAX_STATE_SUSPICIOUS_LIBRARY_EXAMPLES = 3;
const MAX_IGNORATI = 20;
const MAX_WATCHED_PREVIEW_ITEMS = 60;
const STREMIO_REPAIR_PREVIEW_MAX_ITEMS = 25;
const MAX_ANALYSIS_PAIRS = 15;
const MAX_ANALYSIS_EXAMPLES = 3;
const MAX_ANALYSIS_SHARED_SEEDS = 5;
const MAX_ANALYSIS_UNCOVERED_SEEDS = 20;
const MAX_ANALYSIS_EXCLUDED_SEEDS = 50;
const MAX_ANALYSIS_SEED_DETAILS = 60;
const ANALYSIS_DETAIL_CONCURRENCY = 4;
const DEFAULT_ANALYSIS_SHARED_TITLES = 3;
const DEFAULT_ANALYSIS_NEAR_EMPTY = 4;
const DEFAULT_ANALYSIS_SEED_JACCARD = 0.5;

const OptionalProfileId = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      "Id del profilo YACA opzionale. Se omesso, YACA usa il profilo attivo dell'account.",
  }),
);

const OptionalCompleto = Type.Optional(
  Type.Boolean({
    description:
      "Se true restituisce la home compilata intera con i titoli (troncati a 15 per riga). Di default (false) restituisce un riassunto/delta compatto senza la lista dei titoli.",
  }),
);

const OptionalCompila = Type.Optional(
  Type.Boolean({
    description:
      "Se false salta la compilazione automatica (`POST /api/agent/v1/compile`) per accumulare più scritture e compilare una sola volta alla fine. Default: true.",
  }),
);

const StateParamsSchema = Type.Object({
  profileId: OptionalProfileId,
});

const SeedsParamsSchema = Type.Object({
  profileId: OptionalProfileId,
  offset: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Indice iniziale (0-based) da cui leggere i semi per la paginazione (default 0).",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: MAX_SEEDS_LIMIT,
      description: `Numero massimo di semi per pagina (default ${DEFAULT_SEEDS_LIMIT}, max ${MAX_SEEDS_LIMIT}).`,
    }),
  ),
});

const RowsParamsSchema = Type.Object({
  profileId: OptionalProfileId,
  titoliMax: Type.Optional(
    Type.Integer({
      minimum: 0,
      maximum: MAX_TITLES_LIMIT,
      description: `Numero massimo di titoli inclusi per riga (default ${MAX_TITLES_PER_ROW}, max ${MAX_TITLES_LIMIT}). Usa 0 per avere solo nomi e conteggi.`,
    }),
  ),
  maxTitoliPerRiga: Type.Optional(
    Type.Number({
      minimum: 0,
      maximum: MAX_TITLES_LIMIT,
      description: `Alias retrocompatibile di \`titoliMax\` (default ${MAX_TITLES_PER_ROW}, max ${MAX_TITLES_LIMIT}). Usa 0 per avere solo nomi e conteggi.`,
    }),
  ),
  dettagliSemi: Type.Optional(
    Type.Boolean({
      description:
        "Se true richiede `?dettagli=1` a YACA (fallback batch `POST /api/agent/v1/semi/dettagli` se assente) e include per ogni riga `anime` (conteggio semi anime) e `semiDettagli: [{ chiave, titolo, generi, anno, anime }]`. Default false.",
    }),
  ),
  dettagli: Type.Optional(
    Type.Boolean({
      description: "Alias di `dettagliSemi`.",
    }),
  ),
  incluseNascoste: Type.Optional(
    Type.Boolean({
      description:
        "Se true inoltra `?nascoste=1` a YACA per includere anche le righe nascoste con `riga.nascondi` (compaiono con `nascosta: true` e `stato: \"spenta\"`). Default false (escluse).",
    }),
  ),
});

const CureParamsSchema = Type.Object({
  profileId: OptionalProfileId,
});

const ExplainParamsSchema = Type.Object({
  tmdbId: Type.Integer({
    minimum: 1,
    description: "Id TMDB del titolo candidato di cui spiegare la presenza nella riga.",
  }),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series"), Type.Literal("tv")], {
      description: "Medium del candidato (movie, series o tv). Se omesso lo risolve YACA.",
    }),
  ),
  rowId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 128,
      description:
        "Id della riga corrente da cui prendere i semi (alternativo o prioritario rispetto a `semi`).",
    }),
  ),
  semi: Type.Optional(
    Type.Array(Type.Integer({ minimum: 1 }), {
      minItems: 1,
      maxItems: 20,
      description: "Lista di tmdbId seme da usare se non passi `rowId`.",
    }),
  ),
  profileId: OptionalProfileId,
});

const NeighborsParamsSchema = Type.Object({
  tmdbId: Type.Integer({
    minimum: 1,
    description: "Id TMDB del titolo di partenza.",
  }),
  k: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_NEIGHBORS_K,
      description: `Quanti titoli vicini restituire (1-${MAX_NEIGHBORS_K}, default ${DEFAULT_NEIGHBORS_K}).`,
    }),
  ),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series"), Type.Literal("tv")], {
      description: "Medium del titolo (movie, series o tv). Se omesso lo risolve YACA.",
    }),
  ),
  profileId: OptionalProfileId,
});

const SearchParamsSchema = Type.Object({
  tipo: Type.Union(
    [
      Type.Literal("titolo"),
      Type.Literal("genere"),
      Type.Literal("keyword"),
      Type.Literal("persona"),
    ],
    {
      description: "Cosa cercare: titolo, genere, keyword oppure persona.",
    },
  ),
  q: Type.String({
    minLength: 1,
    maxLength: 200,
    description: "Testo della ricerca (es. titolo del film, nome regista, genere).",
  }),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium opzionale (movie o series): inoltrato a YACA e applicato anche come filtro locale sui risultati che hanno medium noto (i risultati con medium null restano inclusi con la loro nota).",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_SEARCH_LIMIT,
      description: `Numero massimo di risultati (1-${MAX_SEARCH_LIMIT}, default ${DEFAULT_SEARCH_LIMIT}).`,
    }),
  ),
});

const PreviewParamsSchema = Type.Object({
  prompt: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 500,
      description:
        "Ricerca in sintassi YACA (es. 'simili interstellar anno 1990-1999 senza horror', 'cast dicaprio voto > 7', 'genere thriller durata < 120').",
    }),
  ),
  testo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 500,
      description: "Alias di `prompt` accettato da YACA.",
    }),
  ),
  id: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 128,
      description:
        "Id catalogo o preset di cui generare l'anteprima (il `type` viene dedotto da `cataloghi` e `righe` se omesso).",
    }),
  ),
  ids: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 128 }), {
      minItems: 1,
      maxItems: MAX_PREVIEW_BATCH_IDS,
      description: `Lista di id catalogo da anteprimare in batch (max ${MAX_PREVIEW_BATCH_IDS}) con concorrenza limitata e forma compatta per id. Non combinabile con \`id\`/\`rowId\`/\`prompt\`/\`testo\`/\`filters\`.`,
    }),
  ),
  rowId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Id di una riga corrente (`rowId` letto con `righe`, es. `r_scifi`): viene mappato automaticamente su `catalog_id` e `type` della riga.",
    }),
  ),
  type: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Tipo di contenuto dell'anteprima: movie o series. Opzionale se passi `rowId` o un `id` di catalogo noto (viene dedotto da `cataloghi`/`righe`); se lo passi comunque deve coincidere con il medium noto.",
    }),
  ),
  filters: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description: "Filtri strutturati opzionali per l'anteprima.",
    }),
  ),
  profileId: OptionalProfileId,
});

const FilmMediumSchema = Type.Union([Type.Literal("movie"), Type.Literal("series")]);

const DetailParamsSchema = Type.Object({
  tmdbId: Type.Integer({
    minimum: 1,
    description: "Id TMDB intero positivo del titolo.",
  }),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium del titolo (movie o series): passalo sempre quando lo conosci. Se manca, il tool lo deduce solo se il tmdbId esiste per un solo medium; se è ambiguo rifiuta con codice medium_ambiguo.",
    }),
  ),
});

const AnalyzeHomeParamsSchema = Type.Object({
  profileId: OptionalProfileId,
  includiSpente: Type.Optional(
    Type.Boolean({
      description:
        "Se true include anche le righe spente nell'analisi (default false: controlla solo la home attiva).",
    }),
  ),
  sogliaTitoliComuni: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 100,
      description: `Minimo di titoli in comune per segnalare una coppia di righe (default ${DEFAULT_ANALYSIS_SHARED_TITLES}).`,
    }),
  ),
  sogliaQuasiVuota: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 20,
      description: `Numero massimo di titoli sotto o pari al quale una riga è considerata quasi vuota (default ${DEFAULT_ANALYSIS_NEAR_EMPTY}; 0 è sempre vuota).`,
    }),
  ),
  sogliaSovrapposizioneSemi: Type.Optional(
    Type.Number({
      minimum: 0.1,
      maximum: 1,
      description: `Soglia minima di Jaccard (0.1-1, default ${DEFAULT_ANALYSIS_SEED_JACCARD}) per segnalare due righe dell'agente con semi molto sovrapposti (set identici e sottoinsiemi sono sempre segnalati).`,
    }),
  ),
  vincoli: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
      maxItems: 20,
      description:
        "Vincoli testuali letti da `gusti.md` (es. `[\"no anime\"]`, `[\"senza anime\"]`). Controlla sia i semi di tutte le righe analizzate (segnalando `violazioniVincolo`) sia i semi scoperti (spostati in `esclusiDaVincolo`).",
    }),
  ),
  escludiSemi: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
      maxItems: 100,
      description:
        "Chiavi tipizzate (`movie:<id>` o `tv:<id>`) di semi da segnalare sempre in `violazioniVincolo` se presenti nelle righe e da escludere da `semiScoperti` (in `esclusiDaVincolo`).",
    }),
  ),
  dettagliSemi: Type.Optional(
    Type.Boolean({
      description:
        "Se true restituisce, per ogni riga analizzata, i semi con `{ chiave, titolo, anno, generi, medium }` usando i metadati presenti in `/rows` oppure la cache di `dettaglio_titolo` con concorrenza limitata (max 60 semi unici per chiamata, con `totale` e `troncato`). Default false.",
    }),
  ),
});

const RowIdSchema = Type.String({
  minLength: 1,
  maxLength: 256,
  description:
    "Id stabile della riga (`catalog_id` per righe del motore, `r_...` per righe dell'agente).",
});

const AgentRowIdSchema = Type.String({
  minLength: 3,
  maxLength: 66,
  pattern: "^r_[A-Za-z0-9_-]{1,64}$",
  description:
    "Id opzionale della riga dell'agente nel formato `r_<id>`. Se omesso lo genera YACA.",
});

const RowNameSchema = Type.String({
  minLength: 1,
  maxLength: MAX_ROW_NAME_CHARS,
  description: `Nome visualizzato della riga (max ${MAX_ROW_NAME_CHARS} caratteri).`,
});

const SeedIdSchema = Type.Integer({
  minimum: 1,
  description: "Id TMDB intero positivo del titolo seme.",
});

/**
 * Chiave canonica tipizzata di un seme (`movie:<id>` | `tv:<id>`): l'unica forma che dice
 * il medium senza indovinare (1420 è sia un film sia una serie).
 */
const SemeChiaveSchema = Type.String({
  pattern: SEME_CHIAVE_PATTERN,
  description:
    "Chiave tipizzata del seme: `movie:<id>` per un film, `tv:<id>` per una serie (es. `tv:1420`). Preferiscila al tmdbId nudo quando il titolo esiste su entrambi i medium.",
});

/** Seme di una cura YACA: numero nudo (retrocompatibile) oppure chiave tipizzata. */
const SemeCuraSchema = Type.Union([SeedIdSchema, SemeChiaveSchema]);

const SeedListSchema = Type.Array(SemeCuraSchema, {
  minItems: 1,
  maxItems: MAX_SEEDS_PER_ROW,
  description: `Lista non vuota di semi unici (max ${MAX_SEEDS_PER_ROW} semi per riga): ogni seme è un tmdbId oppure una chiave tipizzata \`movie:<id>\` | \`tv:<id>\` (consigliata: dichiara il medium).`,
});

const CureOperationSchema = Type.Union(
  [
    Type.Object(
      {
        op: Type.Literal("riga.rinomina"),
        rowId: RowIdSchema,
        nome: RowNameSchema,
      },
      {
        additionalProperties: false,
        description: "Rinomina una riga esistente (anche del motore).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.stato"),
        rowId: RowIdSchema,
        acceso: Type.Boolean({
          description: "true per accendere la riga, false per spegnerla.",
        }),
      },
      {
        additionalProperties: false,
        description: "Accende o spegne una riga.",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.ordina"),
        ids: Type.Array(RowIdSchema, {
          maxItems: MAX_ROWS,
          description: `Ordine esplicito delle righe senza duplicati (max ${MAX_ROWS}).`,
        }),
      },
      {
        additionalProperties: false,
        description: "Imposta l'ordine esplicito delle righe.",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.aggiungi"),
        rowId: Type.Optional(AgentRowIdSchema),
        nome: RowNameSchema,
        semi: SeedListSchema,
      },
      {
        additionalProperties: false,
        description:
          "Aggiunge una nuova riga dell'agente con i semi scelti (semi di curiosità: non scrivono segnali).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.togli"),
        rowId: RowIdSchema,
      },
      {
        additionalProperties: false,
        description:
          "Rimuove una riga dell'agente; su una riga del motore la spegne (non si cancella).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.nascondi"),
        rowId: RowIdSchema,
        nascosto: Type.Optional(
          Type.Boolean({
            description:
              "true (default) per nascondere la riga motore già spenta da righe/pannello/manifest, false per ripristinarla (reversibile).",
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Nasconde in modo reversibile una riga del motore già spenta (default `nascosto: true`; `false` per ripristinarla): è la rimozione reversibile dalla home/manifest (non esiste un `riga.elimina` definitivo). Le righe nascoste spariscono da `righe` (salvo `incluseNascoste: true`), stato, pannello e manifest e compaiono in `righeMotore.nascoste` in compilazione. Non vale per le righe dell'agente (lì usa `riga.togli`).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.semi"),
        rowId: RowIdSchema,
        aggiungi: Type.Optional(
          Type.Array(SemeCuraSchema, {
            maxItems: MAX_SEEDS_PER_ROW,
            description: `Semi da aggiungere alla riga dell'agente (tmdbId o chiave tipizzata \`movie:<id>\`/\`tv:<id>\`, max ${MAX_SEEDS_PER_ROW}).`,
          }),
        ),
        togli: Type.Optional(
          Type.Array(SemeCuraSchema, {
            maxItems: MAX_SEEDS_PER_ROW,
            description: `Semi da togliere dalla riga dell'agente (tmdbId o chiave tipizzata, max ${MAX_SEEDS_PER_ROW}).`,
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Aggiunge e/o toglie semi solo su righe dell'agente (almeno uno tra `aggiungi` e `togli` non vuoto).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.semiMotore"),
        rowId: RowIdSchema,
        aggiungi: Type.Optional(
          Type.Array(SemeChiaveSchema, {
            maxItems: MAX_SEEDS_PER_ROW,
            description: `Chiavi tipizzate (\`movie:<id>\` | \`tv:<id>\`, mai numeri nudi) da aggiungere alla riga del motore (max ${MAX_SEEDS_PER_ROW}).`,
          }),
        ),
        togli: Type.Optional(
          Type.Array(SemeChiaveSchema, {
            maxItems: MAX_SEEDS_PER_ROW,
            description: `Chiavi tipizzate (\`movie:<id>\` | \`tv:<id>\`, mai numeri nudi) da togliere dalla riga del motore (max ${MAX_SEEDS_PER_ROW}).`,
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Aggiunge e/o toglie semi solo tipizzati (`movie:<id>` | `tv:<id>`, mai numeri nudi) solo su righe del motore (almeno uno tra `aggiungi` e `togli` non vuoto).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.sposta"),
        seme: SemeCuraSchema,
        da: RowIdSchema,
        a: RowIdSchema,
      },
      {
        additionalProperties: false,
        description:
          "Macro: sposta un seme (tmdbId o chiave tipizzata) dalla riga `da` alla riga `a` (`da` diversa da `a`).",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.unisci"),
        righe: Type.Array(RowIdSchema, {
          minItems: 2,
          maxItems: 2,
          description: "Esattamente due rowId diversi da fondere nella prima riga.",
        }),
        nome: RowNameSchema,
      },
      {
        additionalProperties: false,
        description:
          "Macro: unisce due righe nella prima con il nuovo nome e rimuove la seconda.",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("riga.separa"),
        rowId: RowIdSchema,
        nome: RowNameSchema,
        semi: SeedListSchema,
      },
      {
        additionalProperties: false,
        description:
          "Macro: estrae i semi indicati da `rowId` in una nuova riga dell'agente.",
      },
    ),
    Type.Object(
      {
        op: Type.Literal("cura.svuota"),
      },
      {
        additionalProperties: false,
        description:
          "Riporta tutto all'automatico. Deve essere l'unica operazione della richiesta: `scrivi_cura` la applica direttamente e ricompila la home.",
      },
    ),
  ],
  {
    description:
      "Una delle 12 operazioni ammesse della cura (lista chiusa, campo discriminante `op`).",
  },
);

const DeltaCureParamsSchema = Type.Object({
  aggiungiRiga: Type.Optional(
    Type.Object(
      {
        rowId: Type.Optional(AgentRowIdSchema),
        nome: RowNameSchema,
        semi: SeedListSchema,
      },
      {
        additionalProperties: false,
        description:
          "Aggiunge una nuova riga dell'agente conservando tutte le righe esistenti.",
      },
    ),
  ),
  modificaRiga: Type.Optional(
    Type.Object(
      {
        rowId: RowIdSchema,
        nome: Type.Optional(RowNameSchema),
        semi: Type.Optional(SeedListSchema),
        acceso: Type.Optional(
          Type.Boolean({
            description: "true per accendere la riga, false per spegnerla.",
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Modifica nome, stato e/o semi (sostituisce il set; sulle righe motore usa chiavi tipizzate via `riga.semiMotore`).",
      },
    ),
  ),
  rimuoviRiga: Type.Optional(
    Type.Object(
      {
        rowId: RowIdSchema,
      },
      {
        additionalProperties: false,
        description:
          "Rimuove una riga dell'agente (toglie le sue op/macro collegate) o spegne una riga del motore (`riga.stato acceso: false`).",
      },
    ),
  ),
  nascondiRiga: Type.Optional(
    Type.Object(
      {
        rowId: RowIdSchema,
        nascosto: Type.Optional(
          Type.Boolean({
            description:
              "true (default) per nascondere la riga del motore già spenta, false per ripristinarla.",
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Nasconde (default) o ripristina (`nascosto: false`) in modo reversibile una riga del motore già spenta (`riga.nascondi`). Le righe nascoste spariscono da `righe`/pannello; non vale per le righe dell'agente.",
      },
    ),
  ),
  ordina: Type.Optional(
    Type.Array(RowIdSchema, {
      minItems: 1,
      maxItems: MAX_ROWS,
      description: `Nuovo ordine esplicito delle righe senza duplicati (max ${MAX_ROWS}).`,
    }),
  ),
  operazioni: Type.Optional(
    Type.Array(CureOperationSchema, {
      maxItems: MAX_CURE_OPS,
      description:
        "Delta grezzo opzionale con una o più delle 11 operazioni puntuali/macro (escluso `cura.svuota`, che resta solo su `scrivi_cura`).",
    }),
  ),
  expectedVersion: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Versione attesa opzionale della cura. Se omessa viene letta server-side da `GET /cure`; su `conflitto_versione` il tool rilegge e ritenta una volta.",
    }),
  ),
  completo: OptionalCompleto,
  profileId: OptionalProfileId,
});

const WriteCureParamsSchema = Type.Object({
  operazioni: Type.Array(CureOperationSchema, {
    maxItems: MAX_CURE_OPS,
    description: `Lista delle operazioni della cura (max ${MAX_CURE_OPS} per richiesta). Sostituisce la lista precedente: per conservare righe dell'agente già esistenti includi le relative \`riga.aggiungi\` lette con \`cura\`.`,
  }),
  expectedVersion: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Versione attesa della cura letta con `cura`. Se diversa dalla versione corrente YACA risponde 409 `conflitto_versione`.",
    }),
  ),
  completo: OptionalCompleto,
  profileId: OptionalProfileId,
});

const CompileParamsSchema = Type.Object({
  completo: OptionalCompleto,
  profileId: OptionalProfileId,
});

const SignalTypeSchema = Type.Union(
  [
    Type.Literal("loved"),
    Type.Literal("liked"),
    Type.Literal("negative"),
    Type.Literal("watched"),
  ],
  {
    description:
      "Tipo di segnale (fatto esplicito): loved (peso 4), liked (3), watched (2), negative (0). `library` non è ammesso.",
  },
);

const AddSignalParamsSchema = Type.Object({
  tmdbId: Type.Union([SeedIdSchema, SemeChiaveSchema], {
    description:
      "Id TMDB del titolo (intero positivo) oppure la sua chiave tipizzata (`movie:<id>` | `tv:<id>`, es. `tv:1420`). La chiave dichiara il medium e YACA non deve indovinare.",
  }),
  tipo: SignalTypeSchema,
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium del titolo (movie o series). Passalo sempre quando lo conosci: senza medium un id che esiste sia come film sia come serie viene rifiutato come ambiguo.",
    }),
  ),
  at: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Data ISO 8601 opzionale del fatto. Se omessa il segnale resta senza data (`at: null`).",
    }),
  ),
  profileId: OptionalProfileId,
});

const RemoveSignalParamsSchema = Type.Object({
  tmdbId: Type.Union([SeedIdSchema, SemeChiaveSchema], {
    description:
      "Id TMDB del titolo (intero positivo) oppure la sua chiave tipizzata (`movie:<id>` | `tv:<id>`, es. `tv:1420`).",
  }),
  tipo: SignalTypeSchema,
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium del titolo (movie o series). YACA non cancella il segnale di un medium diverso da quello dichiarato.",
    }),
  ),
  profileId: OptionalProfileId,
});

const IgnoreSeedParamsSchema = Type.Object({
  chiave: Type.String({
    minLength: 1,
    maxLength: 64,
    description:
      "Chiave canonica tipizzata del seme da ignorare (`movie:<id>` oppure `tv:<id>`, es. `tv:12477`). Mai un numero nudo, `series:` o valori non canonici.",
  }),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile dell'esclusione (es. 'risolto sul medium sbagliato').",
    }),
  ),
  profileId: OptionalProfileId,
});

const UnignoreSeedParamsSchema = Type.Object({
  chiave: Type.String({
    minLength: 1,
    maxLength: 64,
    description:
      "Chiave canonica tipizzata del seme da ripristinare (`movie:<id>` oppure `tv:<id>`, es. `tv:12477`).",
  }),
  profileId: OptionalProfileId,
});

const OverrideSeedMediumParamsSchema = Type.Object({
  da: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Forma 1 ({ da, a }): chiave canonica sorgente errata (`movie:<id>` oppure `tv:<id>`).",
    }),
  ),
  a: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Forma 1 ({ da, a }): chiave canonica corretta di destinazione (`movie:<id>` oppure `tv:<id>`).",
    }),
  ),
  chiave: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Forma 2 ({ chiave, medium }): chiave canonica sorgente (`movie:<id>` oppure `tv:<id>`).",
    }),
  ),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series"), Type.Literal("tv")], {
      description:
        "Forma 2 ({ chiave, medium }): medium corretto (`movie`, `series` o `tv`).",
    }),
  ),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile della correzione.",
    }),
  ),
  profileId: OptionalProfileId,
});

const ProfilesParamsSchema = Type.Object({});

const YacaProfileTipoSchema = Type.Union([
  Type.Literal("generale"),
  Type.Literal("anime"),
  Type.Literal("bambini"),
]);

const CreateProfileParamsSchema = Type.Object({
  nome: Type.String({
    minLength: 1,
    maxLength: YACA_PROFILE_NAME_MAX,
    description: `Nome del nuovo profilo (max ${YACA_PROFILE_NAME_MAX} caratteri).`,
  }),
  emoji: Type.Optional(
    Type.String({
      maxLength: YACA_PROFILE_EMOJI_MAX,
      description: `Emoji opzionale del profilo (max ${YACA_PROFILE_EMOJI_MAX} caratteri).`,
    }),
  ),
  tipo: Type.Optional(
    Type.Union(
      [
        Type.Literal("generale"),
        Type.Literal("anime"),
        Type.Literal("bambini"),
      ],
      {
        description:
          "Tipo opzionale del nuovo profilo: generale (default YACA), anime o bambini.",
      },
    ),
  ),
});

const ChangeProfileTypeParamsSchema = Type.Object({
  profileId: Type.String({
    minLength: 1,
    maxLength: 128,
    description: "Id del profilo di cui cambiare il tipo (leggilo con `profili`).",
  }),
  tipo: YacaProfileTipoSchema,
});

const RenameProfileParamsSchema = Type.Object({
  profileId: Type.String({
    minLength: 1,
    maxLength: 128,
    description: "Id del profilo da rinominare (leggilo con `profili`).",
  }),
  nome: Type.String({
    minLength: 1,
    maxLength: YACA_PROFILE_NAME_MAX,
    description: `Nuovo nome del profilo (max ${YACA_PROFILE_NAME_MAX} caratteri). Il tipo non si cambia qui.`,
  }),
});

const ActivateProfileParamsSchema = Type.Object({
  profileId: Type.String({
    minLength: 1,
    maxLength: 128,
    description: "Id del profilo da attivare (leggilo con `profili`).",
  }),
});

const DeleteProfileParamsSchema = Type.Object({
  profileId: Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      "Id del profilo da eliminare (leggilo con `profili`). Azione diretta irreversibile: usalo solo su richiesta esplicita dell'utente. L'ultimo profilo non può essere eliminato.",
  }),
});

const UnvotedWatchedParamsSchema = Type.Object({
  profileId: OptionalProfileId,
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_SEEDS_LIMIT,
      description: `Numero massimo di titoli da restituire (1-${MAX_SEEDS_LIMIT}, default ${DEFAULT_SEEDS_LIMIT}).`,
    }),
  ),
  ignoraSaltati: Type.Optional(
    Type.Boolean({
      description:
        "Se true (default), esclude i titoli già saltati in precedenti card `film.voti`. Imposta false solo su richiesta esplicita per includerli marcati con `saltato: true`.",
    }),
  ),
});

const VoteCandidateSchema = Type.Union([
  SemeChiaveSchema,
  Type.Object(
    { chiave: SemeChiaveSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      tmdbId: SeedIdSchema,
      medium: Type.Optional(FilmMediumSchema),
    },
    { additionalProperties: false },
  ),
]);

const ProposeVotesParamsSchema = Type.Object({
  candidati: Type.Optional(
    Type.Array(VoteCandidateSchema, {
      minItems: 1,
      maxItems: FILM_VOTES_MAX_ITEMS,
      description: `Lista di 1-${FILM_VOTES_MAX_ITEMS} titoli arbitrari da votare (es. cold start), senza leggere \`/seeds\`: chiavi tipizzate \`movie:<id>\`/\`tv:<id>\` (preferite), \`{ chiave }\` oppure \`{ tmdbId, medium? }\`. Se presente, ignora \`quanti\` e \`medium\` globale; i titoli già saltati restano esclusi salvo \`ignoraSaltati: false\`.`,
    }),
  ),
  quanti: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: FILM_VOTES_MAX_ITEMS,
      description: `Numero massimo di titoli visti senza voto da includere nella card (1-${FILM_VOTES_MAX_ITEMS}, default ${FILM_VOTES_MAX_ITEMS}). Ignorato quando sono passati \`candidati\`.`,
    }),
  ),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium esplicito dei titoli della card (solo modalità semi): se lo dichiari non serve la verifica incrociata (utile dopo un rifiuto medium_ambiguo). Ignorato quando sono passati `candidati`.",
    }),
  ),
  ignoraSaltati: Type.Optional(
    Type.Boolean({
      description:
        "Se true (default), esclude i titoli già saltati in precedenti card `film.voti` (vale sia per i semi sia per `candidati`). Imposta false solo su richiesta esplicita per riproporli.",
    }),
  ),
  profileId: OptionalProfileId,
});

const CatalogsParamsSchema = Type.Object({
  q: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 100,
      description:
        "Filtro testuale opzionale (case-insensitive) su nome o id del catalogo, utile quando i cataloghi disponibili sono molti e troncati.",
    }),
  ),
  gruppo: Type.Optional(
    Type.Union(
      [
        Type.Literal("suggerimenti"),
        Type.Literal("watchlist"),
        Type.Literal("creazioni"),
        Type.Literal("tutti"),
      ],
      {
        description: "Limita la risposta a un solo gruppo di Esplora.",
      },
    ),
  ),
  soloAttivi: Type.Optional(
    Type.Boolean({
      description: "Se true, restituisce solo i cataloghi già attivi sul profilo.",
    }),
  ),
  offset: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Indice iniziale (0-based) applicato per gruppo dopo i filtri (default 0). Utile per scorrere tutte le voci quando `troncato` è true.",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_CATALOGS_LIMIT,
      description: `Numero massimo di cataloghi restituiti per gruppo (default ${MAX_CATALOGS_PER_GROUP}, max ${MAX_CATALOGS_LIMIT}).`,
    }),
  ),
  profileId: OptionalProfileId,
});

const EvaluateCatalogsParamsSchema = Type.Object({
  ids: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 128 }), {
      minItems: 1,
      maxItems: MAX_EVALUATE_CATALOGS,
      description: `Lista di id catalogo da valutare (max ${MAX_EVALUATE_CATALOGS}). Se omessa usa \`gruppi\`.`,
    }),
  ),
  gruppi: Type.Optional(
    Type.Array(
      Type.Union([
        Type.Literal("suggerimenti"),
        Type.Literal("watchlist"),
        Type.Literal("creazioni"),
        Type.Literal("tutti"),
      ]),
      {
        minItems: 1,
        maxItems: 4,
        description:
          "Gruppi di Esplora da valutare (default: `suggerimenti`, `watchlist`, `creazioni`). Ignorato se passi `ids`.",
      },
    ),
  ),
  campione: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_EVALUATE_SAMPLE,
      description: `Numero di card dell'anteprima su cui calcolare le metriche qualità (1-${MAX_EVALUATE_SAMPLE}, default ${DEFAULT_EVALUATE_SAMPLE}).`,
    }),
  ),
  profileId: OptionalProfileId,
});

const ToggleCatalogEntrySchema = Type.Object(
  {
    id: Type.String({
      minLength: 1,
      maxLength: 256,
      description: "Id del catalogo letto con `cataloghi`.",
    }),
    attivo: Type.Boolean({
      description: "true per attivare il catalogo sul profilo, false per disattivarlo.",
    }),
  },
  { additionalProperties: false },
);

const ToggleCatalogParamsSchema = Type.Object({
  id: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Id del catalogo letto con `cataloghi` (modalità singola; alternativa a `voci`).",
    }),
  ),
  attivo: Type.Optional(
    Type.Boolean({
      description:
        "true per attivare il catalogo sul profilo, false per disattivarlo (modalità singola; alternativa a `voci`).",
    }),
  ),
  voci: Type.Optional(
    Type.Array(ToggleCatalogEntrySchema, {
      minItems: 1,
      maxItems: MAX_CATALOGS_PER_GROUP,
      description:
        "Batch di attivazioni/disattivazioni `[{ id, attivo }]`: applica tutte le voci e lancia una sola compilazione alla fine.",
    }),
  ),
  compila: OptionalCompila,
  completo: OptionalCompleto,
  profileId: OptionalProfileId,
});

const ReorderCatalogsParamsSchema = Type.Object({
  ids: Type.Array(Type.String({ minLength: 1, maxLength: 256 }), {
    minItems: 1,
    maxItems: MAX_CATALOGS_PER_GROUP,
    description:
      "Elenco ordinato (anche parziale) degli id dei cataloghi attivi del profilo (leggilo con `cataloghi`). Gli id attivi non citati restano in coda nell'ordine corrente.",
  }),
  compila: OptionalCompila,
  completo: OptionalCompleto,
  profileId: OptionalProfileId,
});

const CatalogHistoryParamsSchema = Type.Object({
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_CATALOG_HISTORY_LIMIT,
      description: `Numero massimo di voci nello storico (default ${DEFAULT_CATALOG_HISTORY_LIMIT}, max ${MAX_CATALOG_HISTORY_LIMIT}).`,
    }),
  ),
  profileId: OptionalProfileId,
});

const ManifestStremioParamsSchema = Type.Object({});

const RefreshManifestStremioParamsSchema = Type.Object({});

const ManualCatalogTipoSchema = Type.Union(
  [
    Type.Literal("movie"),
    Type.Literal("series"),
    Type.Literal("anime"),
    Type.Literal("bambini"),
  ],
  {
    description:
      "Tipo del catalogo manuale: movie, series, anime o bambini (contratto YACA §4.14).",
  },
);

const ManualCatalogTitleRefSchema = Type.Union([
  SemeChiaveSchema,
  Type.Object(
    {
      tmdbId: SeedIdSchema,
      medium: Type.Optional(FilmMediumSchema),
    },
    { additionalProperties: false },
  ),
  SeedIdSchema,
]);

const ManualCatalogTitleListSchema = Type.Array(ManualCatalogTitleRefSchema, {
  minItems: 1,
  maxItems: MAX_MANUAL_CATALOG_TITLES,
  description: `Lista non vuota di titoli (max ${MAX_MANUAL_CATALOG_TITLES}), in ordine di visualizzazione. Usa chiavi tipizzate (\`movie:<id>\` | \`tv:<id>\`) oppure \`{ tmdbId, medium }\`: i numeri nudi ambigui vengono rifiutati con \`medium_ambiguo\` e mai inoltrati a YACA.`,
});

const ManualCatalogListParamsSchema = Type.Object({
  profileId: OptionalProfileId,
});

const CreateManualCatalogParamsSchema = Type.Object({
  nome: Type.String({
    minLength: 1,
    maxLength: MAX_MANUAL_CATALOG_NAME_CHARS,
    description: `Nome del catalogo manuale (max ${MAX_MANUAL_CATALOG_NAME_CHARS} caratteri).`,
  }),
  tipo: ManualCatalogTipoSchema,
  titoli: ManualCatalogTitleListSchema,
  profileId: OptionalProfileId,
});

const UpdateManualCatalogParamsSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      "Id del catalogo manuale (es. `creazione_...`), letto con `catalogo_manuale`.",
  }),
  nome: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_MANUAL_CATALOG_NAME_CHARS,
      description: `Nuovo nome del catalogo manuale (max ${MAX_MANUAL_CATALOG_NAME_CHARS} caratteri).`,
    }),
  ),
  tipo: Type.Optional(ManualCatalogTipoSchema),
  titoli: Type.Optional(ManualCatalogTitleListSchema),
  profileId: OptionalProfileId,
});

const DeleteManualCatalogParamsSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      "Id del catalogo manuale da eliminare (es. `creazione_...`), letto con `catalogo_manuale`.",
  }),
  profileId: OptionalProfileId,
});

const LibraryParamsSchema = Type.Object({
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_LIBRARY_ITEMS,
      description: `Numero massimo di titoli da restituire (1-${MAX_LIBRARY_ITEMS}, default ${MAX_LIBRARY_ITEMS}).`,
    }),
  ),
});

const AddWatchlistParamsSchema = Type.Object({
  tmdbId: SeedIdSchema,
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description: "Medium del titolo: movie (default) o series.",
    }),
  ),
  titolo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description:
        "Titolo leggibile opzionale (consigliato: risolvilo con `cerca`). Il poster viene risolto automaticamente da YACA.",
    }),
  ),
});

const RemoveWatchlistParamsSchema = Type.Object({
  itemId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Id esatto del titolo in libreria (preferito: leggilo con `libreria`, es. `tt...` o `tmdb:603`).",
    }),
  ),
  tmdbId: Type.Optional(SeedIdSchema),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium opzionale del titolo (`movie` o `series`). YACA rimuove per `itemId`, quindi preferisci `itemId` se disponibile.",
    }),
  ),
});

const OverrideLibraryItemParamsSchema = Type.Object({
  itemId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Id raw dell'item in libreria (es. `tmdb:12477`, `tt0133093`, ObjectId) oppure chiave canonica (`movie:<id>`/`tv:<id>`).",
    }),
  ),
  chiave: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Chiave canonica alternativa a `itemId` (`movie:<id>` oppure `tv:<id>`, es. `tv:12477`).",
    }),
  ),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series"), Type.Literal("tv")], {
      description: "Nuovo medium corretto (`movie`, `series` o `tv`).",
    }),
  ),
  tmdbId: Type.Optional(SeedIdSchema),
  a: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Chiave canonica di destinazione alternativa a `medium`/`tmdbId` (`movie:<id>` oppure `tv:<id>`).",
    }),
  ),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile dell'override.",
    }),
  ),
  profileId: OptionalProfileId,
});

const RemoveLibraryItemParamsSchema = Type.Object({
  itemId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Id raw dell'item in libreria oppure chiave canonica (`movie:<id>`/`tv:<id>`).",
    }),
  ),
  chiave: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 64,
      description:
        "Chiave canonica alternativa a `itemId` (`movie:<id>` oppure `tv:<id>`).",
    }),
  ),
  profileId: OptionalProfileId,
});

const StremioProfilesParamsSchema = Type.Object({});

const StremioProfileAddonsParamsSchema = Type.Object({
  stremioProfiloId: Type.String({
    minLength: 1,
    description: "Id del sotto-profilo Stremio letto da `profili_stremio`.",
  }),
  azione: Type.Optional(
    Type.Union([
      Type.Literal("leggi"),
      Type.Literal("installa"),
      Type.Literal("aggiorna"),
      Type.Literal("modifica"),
      Type.Literal("rimuovi"),
    ]),
  ),
  id: Type.Optional(
    Type.String({
      minLength: 1,
      description: "Id manifest dell'addon (per aggiorna/modifica/rimuovi).",
    }),
  ),
  url: Type.Optional(
    Type.String({
      minLength: 1,
      description: "URL `manifest.json` dell'addon da installare (solo lato server, mai mostrato nei risultati).",
    }),
  ),
  abilitato: Type.Optional(
    Type.Boolean({ description: "Abilita o disabilita l'addon (per `modifica`)." }),
  ),
  ordine: Type.Optional(
    Type.Integer({ minimum: 0, description: "Posizione 0-based (per `modifica`)." }),
  ),
  force: Type.Optional(
    Type.Boolean({ description: "Supera shrink guard su `rimuovi` solo se richiesto esplicitamente." }),
  ),
  dryRun: Type.Optional(
    Type.Boolean({ description: "Anteprima senza scrivere (solo per `installa`)." }),
  ),
  motivo: Type.Optional(
    Type.String({ description: "Nota o motivo opzionale dell'operazione." }),
  ),
});

const LinkStremioProfileParamsSchema = Type.Object({
  profileId: Type.String({
    minLength: 1,
    description: "Id del profilo YACA letto da `profili`.",
  }),
  stremioProfiloId: Type.Union([
    Type.String({ minLength: 1 }),
    Type.Null(),
  ], {
    description: "Id del sotto-profilo Stremio da collegare, oppure `null` per sganciare.",
  }),
});

const DuplicateProfileParamsSchema = Type.Object({
  profileId: Type.String({
    minLength: 1,
    description: "Id del profilo YACA sorgente da duplicare.",
  }),
  nome: Type.String({
    minLength: 1,
    maxLength: YACA_PROFILE_NAME_MAX,
    description: "Nome del nuovo profilo (univoco nell'account).",
  }),
  ereditaSemiDa: Type.Optional(
    Type.String({
      minLength: 1,
      description: "Id del profilo da cui copiare la cronologia `WatchHistory`.",
    }),
  ),
  tipo: Type.Optional(
    Type.Union([
      Type.Literal("generale"),
      Type.Literal("anime"),
      Type.Literal("bambini"),
    ]),
  ),
  emoji: Type.Optional(
    Type.String({ maxLength: YACA_PROFILE_EMOJI_MAX }),
  ),
  stremioProfiloDestinazione: Type.Optional(
    Type.String({
      minLength: 1,
      description: "Sotto-profilo Stremio Supporters di destinazione per il clone degli addon.",
    }),
  ),
  stremioModalita: Type.Optional(
    Type.Union([Type.Literal("append"), Type.Literal("overwrite")]),
  ),
});

const RemoveWatchedParamsSchema = Type.Object({
  conferma: Type.Optional(
    Type.Boolean({
      description:
        "false o omesso (default): restituisce solo l'anteprima (`GET /api/profilo/libreria/visti`) senza rimuovere nulla. true: esegue la rimozione definitiva (`POST /api/profilo/libreria/visti`) solo dopo conferma esplicita dell'utente in chat.",
    }),
  ),
});

const StremioAddonParamsSchema = Type.Object({});

const UpdateYacaAddonParamsSchema = Type.Object({
  azione: Type.Optional(
    Type.Union([Type.Literal("installa"), Type.Literal("aggiorna")], {
      description:
        "Azione richiesta sull'addon YACA in Stremio: `installa` se non è ancora installato, `aggiorna` (default) per aggiornare la versione esistente.",
    }),
  ),
});

const StremioLibraryParamsSchema = Type.Object({
  soloSospetti: Type.Optional(
    Type.Boolean({
      description:
        "Se true restituisce solo gli item con problemi di risoluzione o sospetti (`?soloSospetti=1`).",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 200,
      description: "Numero massimo di item per pagina (default 50, max 200).",
    }),
  ),
  offset: Type.Optional(
    Type.Integer({
      minimum: 0,
      description: "Offset di paginazione (default 0).",
    }),
  ),
  diagnostica: Type.Optional(
    Type.Boolean({
      description:
        "Se true include anche il riepilogo diagnostico (`GET /stremio/libreria/diagnostica`: attivi, tombstones, sospetti, orfani, perMotivo).",
    }),
  ),
  meta: Type.Optional(
    Type.Boolean({
      description:
        "Se true include anche i metadati di sincronizzazione (`GET /stremio/libreria/meta`: mtime, ultimoSync, cambiata).",
    }),
  ),
  profileId: OptionalProfileId,
});

const CorrectStremioItemParamsSchema = Type.Object({
  chiave: Type.String({
    minLength: 1,
    maxLength: 64,
    description:
      "Chiave canonica dell'item da correggere (`movie:<id>` oppure `tv:<id>`, es. `tv:12477`).",
  }),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series"), Type.Literal("tv")], {
      description: "Nuovo medium corretto (`movie`, `series` o `tv`).",
    }),
  ),
  tmdbId: Type.Optional(SeedIdSchema),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile della correzione.",
    }),
  ),
  profileId: OptionalProfileId,
});

const RemoveStremioItemParamsSchema = Type.Object({
  chiave: Type.String({
    minLength: 1,
    maxLength: 64,
    description:
      "Chiave canonica dell'item da rimuovere dalla libreria Stremio (`movie:<id>` oppure `tv:<id>`).",
  }),
  dryRun: Type.Optional(
    Type.Boolean({
      description:
        "Se true restituisce solo l'anteprima senza rimuovere. Default false: esegue la rimozione diretta.",
    }),
  ),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile opzionale della rimozione.",
    }),
  ),
  profileId: OptionalProfileId,
});

const RepairStremioLibraryParamsSchema = Type.Object({
  dryRun: Type.Optional(
    Type.Boolean({
      description:
        "Default false: ripara subito la libreria Stremio (YACA salva uno snapshot prima della scrittura). Passa true per la sola anteprima senza scrivere.",
    }),
  ),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile opzionale della riparazione.",
    }),
  ),
});

const SnapshotStremioLibraryParamsSchema = Type.Object({
  azione: Type.Optional(
    Type.Union([Type.Literal("elenca"), Type.Literal("crea")], {
      description:
        "`elenca` (default) mostra gli snapshot sanificati; `crea` salva uno snapshot manuale della libreria Stremio.",
    }),
  ),
  causa: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 160,
      description: "Descrizione opzionale quando `azione: \"crea\"`.",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 50,
      description: "Numero massimo di snapshot da elencare (default 20, max 50).",
    }),
  ),
});

const RestoreStremioLibraryParamsSchema = Type.Object({
  snapshotId: Type.String({
    minLength: 1,
    maxLength: 128,
    description: "Id dello snapshot da ripristinare (letto da `snapshot_libreria_stremio`).",
  }),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 240,
      description: "Motivo leggibile opzionale del ripristino.",
    }),
  ),
});

const ManageStremioAddonParamsSchema = Type.Object({
  azione: Type.Union(
    [
      Type.Literal("abilita"),
      Type.Literal("disabilita"),
      Type.Literal("riordina"),
      Type.Literal("rimuovi"),
      Type.Literal("aggiorna"),
      Type.Literal("installa"),
      Type.Literal("collezione-ripara"),
    ],
    {
      description:
        "Operazione diretta sulla collezione addon Stremio: abilita, disabilita, riordina, rimuovi, aggiorna, installa oppure collezione-ripara (ripara una collezione corrotta `addons: null`).",
    },
  ),
  id: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description:
        "Identificativo manifest (`manifest.id`) dell'addon. Obbligatorio per abilita/disabilita/riordina/rimuovi/aggiorna; opzionale per installa (default: addon YACA).",
    }),
  ),
  url: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 2048,
      description:
        "Solo per `azione: \"installa\"`: URL del manifest inoltrato solo lato server a YACA. NON viene mai esposta nelle risposte.",
    }),
  ),
  ordine: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Solo per `azione: \"riordina\"`: nuova posizione 0-based nella collezione (`0..n-1`).",
    }),
  ),
  force: Type.Optional(
    Type.Boolean({
      description:
        "Solo per `azione: \"rimuovi\"`: true per autorizzare il superamento dello shrink guard (`addon_collezione_sospetta`) quando la rimozione dimezza o azzera la collezione.",
    }),
  ),
  dryRun: Type.Optional(
    Type.Boolean({
      description:
        "Se true restituisce un'anteprima sanificata senza scrivere sulla collezione addon. Default false: esegue subito l'operazione.",
    }),
  ),
  motivo: Type.Optional(
    Type.String({
      maxLength: 280,
      description: "Motivo sintetico opzionale (senza URL o token).",
    }),
  ),
});

const SnapshotStremioAddonParamsSchema = Type.Object({
  azione: Type.Union([Type.Literal("crea"), Type.Literal("elenca")], {
    description: "`crea` salva subito uno snapshot della collezione addon; `elenca` mostra gli snapshot sanificati salvati.",
  }),
  causa: Type.Optional(
    Type.String({
      maxLength: 120,
      description: "Solo per `crea`: nota breve sulla causa dello snapshot (default: \"manuale\").",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 50,
      description: "Solo per `elenca`: numero massimo di snapshot da restituire (default: 20, max: 50).",
    }),
  ),
});

const RestoreStremioAddonParamsSchema = Type.Object({
  snapshotId: Type.String({
    minLength: 1,
    maxLength: 120,
    description: "Identificativo dello snapshot addon da ripristinare (letto da `snapshot_addon_stremio`).",
  }),
  motivo: Type.Optional(
    Type.String({
      maxLength: 280,
      description: "Motivo sintetico opzionale del ripristino.",
    }),
  ),
});

/** Sanitizza un singolo item di libreria Stremio (mai URL, token, authKey o `dati`). */
function sanitizeStremioLibraryItem(raw: unknown): Record<string, unknown> {
  const item = asRecord(raw);
  const out: Record<string, unknown> = {};
  const fields = [
    "_id",
    "chiave",
    "idStremio",
    "type",
    "name",
    "year",
    "state",
    "removed",
    "_ctime",
    "_mtime",
    "tmdbId",
    "medium",
    "fonte",
    "risoluzione",
    "ignorato",
    "visione",
  ] as const;
  for (const field of fields) {
    if (item[field] !== undefined) {
      out[field] = item[field];
    }
  }
  return out;
}

/** Sanitizza un riepilogo snapshot della libreria Stremio (esclude sempre `dati` e segreti). */
function sanitizeStremioSnapshot(raw: unknown): Record<string, unknown> {
  const rec = asRecord(raw);
  const out: Record<string, unknown> = {};
  for (const key of ["id", "_id", "tipo", "causa", "creatoIl", "riepilogo"]) {
    if (rec[key] !== undefined) out[key] = rec[key];
  }
  return out;
}

function sanitizeStremioRepairChanges(
  raw: unknown,
): { modifiche: Array<{ id: string; campi: string[] }>; troncato: boolean } {
  const list = Array.isArray(raw) ? raw : [];
  const modifiche = list
    .slice(0, STREMIO_REPAIR_PREVIEW_MAX_ITEMS)
    .map((entry) => {
      const rec = asRecord(entry);
      const id = asString(rec.id) ?? "";
      const campi = Array.isArray(rec.campi)
        ? rec.campi.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        : [];
      return id ? { id, campi } : null;
    })
    .filter((entry): entry is { id: string; campi: string[] } => entry !== null);
  return { modifiche, troncato: list.length > STREMIO_REPAIR_PREVIEW_MAX_ITEMS };
}
export interface FilmToolsDeps {
  yaca: YacaClient;
  detail?: FilmDetailService;
  /** Database HITL opzionale (usato nei test per isolare `proposePendingAction` di `proponi_voti`). */
  database?: HitlDatabase;
  /**
   * Workspace dell'istanza (usato nei test per verificare `persone/<slug>/*.md`
   * senza dipendere da `DATA_DIR`). Default: `workspaceDirFor(instanceId)`.
   */
  workspaceDir?: string;
  /**
   * Attese (ms) tra i retry di auto-compilazione su `409 compilazione_in_corso`.
   * Default `[350, 700]` (max 3 tentativi totali, ~1 s). Sovrascrivibile nei test.
   */
  compileRetryDelaysMs?: readonly number[];
}

const MAX_VOTE_EXAMPLES = 5;

/**
 * Normalizza il nome del profilo attivo nello slug usato per `persone/<slug>/`:
 * minuscolo, senza accenti, spazi e caratteri non alfanumerici → `-`.
 */
export function slugProfilo(nome: string): string {
  const slug = nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "profilo";
}

const MAX_PROFILE_DOCUMENTS = 20;

export interface ProfileDocumentEntry {
  path: string;
  kind?: string;
}

export interface ProfileDocumentsSummary {
  slug: string;
  file: ProfileDocumentEntry[];
  totale: number;
  troncato: boolean;
}

/**
 * Riassunto deterministico del cold start esposto in `stato.coldStart` (v11/01).
 * `documentiMancanti` è true se almeno uno tra `gusti.md` e `scelte.md` manca o è vuoto.
 */
export interface ColdStartSummary {
  profiloVuoto: boolean;
  semi: number;
  votiEspliciti: number;
  righe: number;
  haGusti: boolean;
  haScelte: boolean;
  documentiMancanti: boolean;
}

function nonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

/**
 * Verifica in modo tollerante (nessun symlink, nessun lancio) che un file di profilo
 * esista localmente e contenga testo non vuoto dopo `trim()`.
 */
function isNonEmptyProfileFile(filePath: string): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile()) return false;
    return fs.readFileSync(filePath, "utf8").trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Calcola `stato.coldStart` senza chiamate extra a YACA: usa `statePayload.semi`,
 * `statePayload.righe` (normalizzato sia da array sia da conteggio) e i file locali
 * `persone/<slug>/gusti.md` e `persone/<slug>/scelte.md` (immune al troncamento di `documenti`).
 */
function resolveColdStartSummary(
  statePayload: Record<string, unknown>,
  workspaceDir: string | undefined,
  slug: string | undefined,
): ColdStartSummary {
  const semiRec = asRecord(statePayload.semi);
  const semi = nonNegativeInt(semiRec.totale);
  // Conta solo voti espliciti (loved + liked + negative se esposto); mai watched o libreria.
  const votiEspliciti =
    nonNegativeInt(semiRec.loved) +
    nonNegativeInt(semiRec.liked) +
    nonNegativeInt(semiRec.negative);
  const righe = Array.isArray(statePayload.righe)
    ? statePayload.righe.length
    : nonNegativeInt(statePayload.righe);
  const hasDir = Boolean(workspaceDir && slug);
  const haGusti = hasDir
    ? isNonEmptyProfileFile(path.join(workspaceDir!, "persone", slug!, "gusti.md"))
    : false;
  const haScelte = hasDir
    ? isNonEmptyProfileFile(path.join(workspaceDir!, "persone", slug!, "scelte.md"))
    : false;
  return {
    profiloVuoto: semi === 0,
    semi,
    votiEspliciti,
    righe,
    haGusti,
    haScelte,
    documentiMancanti: !haGusti || !haScelte,
  };
}

function classifyProfileDocumentKind(relInsideProfile: string): string | undefined {
  const lower = relInsideProfile.toLowerCase();
  if (lower === "gusti.md") return "gusti";
  if (lower === "scelte.md") return "scelte";
  if (lower.startsWith("contesti/")) return "contesto";
  if (lower.startsWith("note/")) return "note";
  return undefined;
}

/**
 * Elenca in modo ricorsivo i file sotto `persone/<slug>/` (solo path relativi e metadati
 * minimi, max `MAX_PROFILE_DOCUMENTS`): nessun contenuto viene letto né iniettato nello stato.
 */
function resolveProfileDocuments(
  workspaceDir: string,
  profileName: string,
): ProfileDocumentsSummary {
  const slug = slugProfilo(profileName);
  const profileDir = path.join(workspaceDir, "persone", slug);
  const collected: ProfileDocumentEntry[] = [];

  const walk = (currentDir: string, relPrefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      // Ignoriamo i symlink per evitare che un link esca dalla cartella del profilo.
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);
      const relInside = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relInside);
      } else if (entry.isFile()) {
        const kind = classifyProfileDocumentKind(relInside);
        collected.push({
          path: `persone/${slug}/${relInside}`,
          ...(kind ? { kind } : {}),
        });
      }
    }
  };

  walk(profileDir, "");
  collected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const totale = collected.length;
  return {
    slug,
    file: collected.slice(0, MAX_PROFILE_DOCUMENTS),
    totale,
    troncato: totale > MAX_PROFILE_DOCUMENTS,
  };
}

/**
 * Seleziona i semi visti (`watched`) non ancora votati escludendo quelli già presenti
 * in un post `film.voti` aperto dello stesso profilo (tranne il turno corrente, gestito
 * dalla deduplica per chiave in `proponi_voti`). Usato sia da `stato` sia da `proponi_voti`.
 */
/**
 * Valida una chiave seme canonica `movie:<id>` | `tv:<id>` (rifiuto locale esplicito su
 * numeri nudi, `series:<id>`, maiuscole o id non numerici).
 */
function validateCanonicalSeedKey(
  raw: unknown,
  fieldName = "chiave",
): { ok: true; chiave: string } | { ok: false; error: ReturnType<typeof textResult> } {
  if (typeof raw !== "string") {
    return {
      ok: false,
      error: textResult({
        status: "error",
        code: "richiesta_non_valida",
        message: `Il campo \`${fieldName}\` deve essere una chiave canonica \`movie:<id>\` o \`tv:<id>\` (non un numero nudo).`,
      }),
    };
  }
  const trimmed = raw.trim();
  const parsed = parseChiaveSeme(trimmed);
  if (!parsed) {
    return {
      ok: false,
      error: textResult({
        status: "error",
        code: "richiesta_non_valida",
        message: `Valore non valido per \`${fieldName}\`: "${trimmed}". Usa solo chiavi canoniche \`movie:<id>\` o \`tv:<id>\` (es. \`tv:12477\`).`,
      }),
    };
  }
  return { ok: true, chiave: chiaveSeme(parsed.medium, parsed.tmdbId) };
}

/** Esclude dai semi normalizzati eventuali chiavi presenti in `ignorati` (difesa in profondità). */
function filterIgnoredSeeds(seeds: YacaSeed[], ignorati: readonly YacaIgnorato[]): YacaSeed[] {
  if (ignorati.length === 0) return seeds;
  const ignoredKeys = new Set(ignorati.map((entry) => entry.chiave.toLowerCase()));
  return seeds.filter((seed) => {
    const key =
      seed.chiave ??
      (seed.medium ? chiaveSeme(seed.medium, seed.tmdbId) : undefined);
    if (!key) return true;
    return !ignoredKeys.has(key.toLowerCase());
  });
}

interface SkippedVoteSeeds {
  /** Chiavi canoniche (`movie:<id>` / `tv:<id>`) dei titoli saltati. */
  keys: Set<string>;
  /** `tmdbId` nudi provenienti da card legacy senza `medium`. */
  ids: Set<number>;
}

/**
 * Legge gli esiti `saltato` (con scelta utente `salta`) dalle azioni `film.voti` risolte
 * (`confirmed`) nello stesso perimetro profilo/istanza. Memoria persistente senza finestra
 * temporale: il risultato viene calcolato una sola volta per chiamata al tool.
 */
function collectSkippedVoteSeeds(params: {
  profileId: string | undefined;
  ctx: ToolContext;
  database?: HitlDatabase;
}): SkippedVoteSeeds {
  const keys = new Set<string>();
  const ids = new Set<number>();
  const profileKey = params.profileId ?? "active";
  const resolvedRows = listResolvedActionsByType(
    {
      appId: params.ctx.appId,
      actionType: FILM_VOTES_ACTION_TYPE,
      userId: params.ctx.userId,
      instanceId: params.ctx.chatInstanceId ?? null,
    },
    { database: params.database },
  );

  for (const row of resolvedRows) {
    if (!row.resultJson) continue;
    let cardPayload: unknown;
    let resultPayload: unknown;
    try {
      cardPayload = JSON.parse(row.payloadJson);
      resultPayload = JSON.parse(row.resultJson);
    } catch {
      continue;
    }
    const card = asRecord(cardPayload);
    const cardProfile = asString(card.profileId) ?? "active";
    if (cardProfile !== profileKey) continue;

    const cardItems = Array.isArray(card.items) ? card.items : [];
    const result = asRecord(resultPayload);
    const outcomes = Array.isArray(result.outcomes) ? result.outcomes : [];

    for (let i = 0; i < outcomes.length; i += 1) {
      const outcome = asRecord(outcomes[i]);
      if (outcome.status !== "saltato") continue;
      // Distingue il "Salta" dell'utente da uno skip tecnico per duplicato nella stessa card.
      if (outcome.choice !== "salta") continue;

      const tmdbId = outcome.tmdbId;
      if (typeof tmdbId !== "number" || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
        continue;
      }

      // Recupera il medium dalla card (indice corrispondente o fallback per tmdbId),
      // perché `FilmVoteOutcome` non sempre serializza `medium`.
      const itemByIndex = asRecord(cardItems[i]);
      const matchedItem =
        itemByIndex.tmdbId === tmdbId
          ? itemByIndex
          : asRecord(
              cardItems.find((entry) => asRecord(entry).tmdbId === tmdbId),
            );
      const medium =
        normalizeFilmMedium(outcome.medium) ??
        normalizeFilmMedium(matchedItem.medium);
      if (medium) {
        keys.add(chiaveSeme(medium, tmdbId).toLowerCase());
      } else {
        ids.add(tmdbId);
      }
    }
  }

  return { keys, ids };
}

function isSeedSkipped(seed: YacaSeed, skipped: SkippedVoteSeeds): boolean {
  if (skipped.ids.has(seed.tmdbId)) return true;
  const key =
    seed.chiave ?? (seed.medium ? chiaveSeme(seed.medium, seed.tmdbId) : undefined);
  if (key && skipped.keys.has(key.toLowerCase())) return true;
  return false;
}

interface NormalizedVoteCandidate {
  tmdbId: number;
  medium: FilmMedium | null;
}

/**
 * Normalizza e deduplica i candidati espliciti di `proponi_voti` (`movie:<id>`/`tv:<id>`,
 * `{ chiave }` oppure `{ tmdbId, medium? }`). `movie:1420` e `tv:1420` restano distinti.
 */
function normalizeVoteCandidates(
  rawCandidates: readonly unknown[],
):
  | { ok: true; candidates: NormalizedVoteCandidate[] }
  | { ok: false; error: ReturnType<typeof textResult> } {
  const candidates: NormalizedVoteCandidate[] = [];
  const seen = new Set<string>();

  for (const raw of rawCandidates) {
    let tmdbId: number | null = null;
    let medium: FilmMedium | null = null;

    if (typeof raw === "string") {
      const parsed = parseChiaveSeme(raw);
      if (!parsed) {
        return {
          ok: false,
          error: textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: `Candidato non valido: "${raw}". Usa chiavi canoniche \`movie:<id>\` o \`tv:<id>\`.`,
          }),
        };
      }
      tmdbId = parsed.tmdbId;
      medium = parsed.medium;
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>;
      if ("chiave" in rec) {
        const parsed = parseChiaveSeme(rec.chiave);
        if (!parsed) {
          return {
            ok: false,
            error: textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: `Chiave candidato non valida: "${String(rec.chiave)}". Usa \`movie:<id>\` o \`tv:<id>\`.`,
            }),
          };
        }
        tmdbId = parsed.tmdbId;
        medium = parsed.medium;
      } else {
        const rawId = rec.tmdbId;
        if (typeof rawId !== "number" || !Number.isSafeInteger(rawId) || rawId <= 0) {
          return {
            ok: false,
            error: textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: `tmdbId candidato non valido: ${String(rawId)}.`,
            }),
          };
        }
        tmdbId = rawId;
        if (rec.medium !== undefined && rec.medium !== null) {
          const parsedMedium = normalizeFilmMedium(rec.medium);
          if (!parsedMedium) {
            return {
              ok: false,
              error: textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Medium candidato non valido: "${String(rec.medium)}". Usa "movie" oppure "series".`,
              }),
            };
          }
          medium = parsedMedium;
        }
      }
    } else {
      return {
        ok: false,
        error: textResult({
          status: "error",
          code: "richiesta_non_valida",
          message:
            "Formato candidato non valido: passa `movie:<id>`/`tv:<id>`, `{ chiave }` oppure `{ tmdbId, medium? }`.",
        }),
      };
    }

    const identity = medium ? chiaveSeme(medium, tmdbId) : `#${tmdbId}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    candidates.push({ tmdbId, medium });
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      error: textResult({
        status: "error",
        code: "richiesta_non_valida",
        message: "Nessun candidato valido rimasto dopo la deduplica.",
      }),
    };
  }

  return { ok: true, candidates };
}

function isVoteCandidateSkipped(
  candidate: { tmdbId: number; medium: FilmMedium | null },
  skipped: SkippedVoteSeeds,
): boolean {
  if (skipped.ids.has(candidate.tmdbId)) return true;
  if (
    candidate.medium &&
    skipped.keys.has(chiaveSeme(candidate.medium, candidate.tmdbId).toLowerCase())
  ) {
    return true;
  }
  return false;
}

function collectUnvotedWatchedSeeds(
  rawSeeds: unknown,
  params: {
    profileId: string | undefined;
    ctx: ToolContext;
    database?: HitlDatabase;
    ignorati?: unknown;
    ignoraSaltati?: boolean;
    escludiAperti?: boolean;
  },
): {
  seeds: YacaSeed[];
  skipped: SkippedVoteSeeds;
  excludedCount: number;
  skippedCount: number;
  esclusiSaltati: number;
} {
  const ignoraSaltati = params.ignoraSaltati ?? true;
  const escludiAperti = params.escludiAperti ?? true;
  const ignorati = normalizeYacaIgnorati(params.ignorati);
  const seeded = filterIgnoredSeeds(
    normalizeYacaSeeds(Array.isArray(rawSeeds) ? rawSeeds : []),
    ignorati,
  );

  // `/seeds` riporta il segnale più forte per `tmdbId`: `watched` significa visto e non ancora votato.
  const watched = seeded
    .map((seed, idx) => ({ seed, idx }))
    .filter(({ seed }) => seed.tipo === "watched" && seed.tmdbId > 0)
    .sort((a, b) => {
      const ta = typeof a.seed.at === "string" ? Date.parse(a.seed.at) : Number.NaN;
      const tb = typeof b.seed.at === "string" ? Date.parse(b.seed.at) : Number.NaN;
      const aValid = Number.isFinite(ta);
      const bValid = Number.isFinite(tb);
      if (aValid && bValid && ta !== tb) return tb - ta;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return a.idx - b.idx;
    });

  // Deduplica canonica prima dei filtri: `movie:1420` e `tv:1420` restano due titoli distinti.
  const dedupedWatched: YacaSeed[] = [];
  const seenIds = new Set<string>();
  for (const { seed } of watched) {
    const identita = seed.chiave ?? `#${seed.tmdbId}`;
    if (seenIds.has(identita)) continue;
    seenIds.add(identita);
    dedupedWatched.push(seed);
  }

  // Titoli già in un altro post voti aperto dello stesso profilo: si escludono
  // prima di scegliere i più recenti, così più run senza utente accumulano card
  // con titoli disgiunti invece di riproporre sempre i primi 5. Il turno corrente
  // resta fuori dall'esclusione: lì la deduplica per chiave (filmVotesDedupeKey)
  // decide, come prima (es. una richiesta con `quanti` più piccolo nello stesso turno).
  const profileKey = params.profileId ?? "active";
  const openIds = new Set<number>();
  if (escludiAperti) {
    const openRows = listPendingActionsByType(
      {
        appId: params.ctx.appId,
        actionType: FILM_VOTES_ACTION_TYPE,
        userId: params.ctx.userId,
        instanceId: params.ctx.chatInstanceId ?? null,
      },
      { database: params.database },
    );
    for (const row of openRows) {
      if (row.chatId === params.ctx.chatId && row.turnId === params.ctx.turnId) continue;
      let cardPayload: unknown;
      try {
        cardPayload = JSON.parse(row.payloadJson);
      } catch {
        continue;
      }
      const card = asRecord(cardPayload);
      const cardProfile = asString(card.profileId) ?? "active";
      if (cardProfile !== profileKey) continue;
      for (const rawItem of Array.isArray(card.items) ? card.items : []) {
        const item = asRecord(rawItem);
        const id = item.tmdbId;
        if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) {
          openIds.add(id);
        }
      }
    }
  }

  const skipped = collectSkippedVoteSeeds({
    profileId: params.profileId,
    ctx: params.ctx,
    database: params.database,
  });

  const seeds: YacaSeed[] = [];
  let excludedCount = 0;
  let skippedCount = 0;
  let esclusiSaltati = 0;

  for (const seed of dedupedWatched) {
    if (escludiAperti && openIds.has(seed.tmdbId)) {
      excludedCount += 1;
      continue;
    }
    if (isSeedSkipped(seed, skipped)) {
      skippedCount += 1;
      if (ignoraSaltati) {
        esclusiSaltati += 1;
        continue;
      }
    }
    seeds.push(seed);
  }

  return { seeds, skipped, excludedCount, skippedCount, esclusiSaltati };
}

/** Backoff breve per i retry automatici su `409 compilazione_in_corso` (ticket film-v3/03). */
export const DEFAULT_COMPILE_RETRY_DELAYS_MS: readonly number[] = [350, 700];

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: {},
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const str = typeof value === "string" ? value.trim() : String(value);
    if (!str) continue;
    qs.set(key, str);
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

function missingInstanceResult() {
  return textResult({
    status: "error",
    code: "istanza_mancante",
    message: "Contesto senza istanza: impossibile interrogare l'account YACA.",
  });
}

function formatConflictDiagnostic(err: YacaApiError): string | undefined {
  const details = err.details;
  if (!details) return undefined;
  const parts: string[] = [];
  if (details.versioneAttuale !== undefined) {
    parts.push(`versione attuale ${details.versioneAttuale}`);
  }
  if (details.origine === "agente") {
    parts.push("scritta dall'agente");
  } else if (details.origine === "pannello") {
    parts.push("scritta dal pannello");
  } else if (details.origine === "migrazione") {
    parts.push("scritta da migrazione");
  } else if (details.origine) {
    parts.push(`origine: ${details.origine}`);
  }
  if (details.aggiornataIl) {
    parts.push(`il ${details.aggiornataIl}`);
  }
  if (details.soloId === true) {
    parts.push("solo migrazione id");
  }
  if (details.operazioniCambiate !== undefined) {
    parts.push(`${details.operazioniCambiate} operazioni cambiate`);
  }
  return parts.length > 0 ? parts.join(", ") : undefined;
}

function hintForYacaError(err: YacaApiError): string | undefined {
  if (err.kind === "secret_missing") {
    return "L'account YACA non è ancora collegato: invita l'utente a collegarlo dal pannello laterale.";
  }
  if (err.kind === "auth") {
    return "Il token YACA è scaduto o revocato: invita l'utente a scollegare e ricollegare l'account dal pannello.";
  }
  if (err.code === "conflitto_versione") {
    const diag = formatConflictDiagnostic(err);
    return diag
      ? `La cura è cambiata nel frattempo (${diag}): rileggila con \`cura\` per ottenere la versione aggiornata e riprova.`
      : "La cura è cambiata nel frattempo: rileggila con `cura` per ottenere la versione aggiornata e riprova.";
  }
  if (err.code === "compilazione_in_corso") {
    return "È già in corso una compilazione o attivazione per questo profilo: riprova tra poco, la home precedente resta online.";
  }
  if (err.kind === "timeout" || err.kind === "unreachable") {
    return "YACA o il motore a grafo non rispondono ora: dillo all'utente senza inventare titoli o stati.";
  }
  if (err.status === 404) {
    return "Profilo, riga o risorsa inesistente su YACA.";
  }
  return undefined;
}

function toErrorInfo(err: unknown) {
  if (err instanceof YacaApiError) {
    const hint = hintForYacaError(err);
    return {
      status: "error" as const,
      code: err.code,
      httpStatus: err.status,
      message: err.message,
      ...(err.details ?? {}),
      ...(hint ? { hint } : {}),
    };
  }
  return {
    status: "error" as const,
    code: "errore_interno",
    message: err instanceof Error ? err.message : "Errore imprevisto nella chiamata a YACA.",
  };
}

function errorResult(err: unknown) {
  return textResult(toErrorInfo(err));
}

interface CompactRowSeedDetail {
  chiave: string;
  titolo: string | null;
  generi: string[];
  anno: string | null;
  anime: boolean;
}

interface CompactRowTitleDetail {
  chiave: string;
  tmdbId?: number;
  medium: FilmMedium;
  titolo: string | null;
  anno: string | null;
  generi: string[];
  voto?: number | null;
  anime: boolean;
}

function normalizeAnnoString(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return String(Math.trunc(raw));
  }
  return asString(raw) ?? null;
}

function compactRowSeedDetail(
  raw: unknown,
  fallbackMedium: FilmMedium | null,
): CompactRowSeedDetail | null {
  const key = canonicalTitleKey(raw, fallbackMedium);
  if (!key) return null;
  const d = asRecord(raw);
  const generi = extractStringList(d.generi ?? d.genres);
  const originalLang = asString(d.original_language ?? d.linguaOriginale)?.toLowerCase();
  const isJaAnimation =
    originalLang === "ja" &&
    generi.some((g) => {
      const lower = g.trim().toLowerCase();
      return lower === "animation" || lower === "animazione";
    });
  const anime =
    typeof d.anime === "boolean"
      ? d.anime
      : typeof d._isAnime === "boolean"
        ? d._isAnime
        : hasAnimeGenre(generi) || isJaAnimation;
  return {
    chiave: key,
    titolo: titleDisplayName(d) ?? null,
    generi,
    anno: normalizeAnnoString(d.anno ?? d.year ?? d.releaseInfo),
    anime,
  };
}

function compactRowTitleDetail(
  raw: unknown,
  fallbackMedium: FilmMedium | null,
): CompactRowTitleDetail | null {
  const key = canonicalTitleKey(raw, fallbackMedium);
  if (!key) return null;
  const d = asRecord(raw);
  const parsed = parseChiaveSeme(key);
  const tmdbId =
    typeof d.tmdbId === "number" && Number.isSafeInteger(d.tmdbId) && d.tmdbId > 0
      ? d.tmdbId
      : parsed?.tmdbId;
  const medium: FilmMedium =
    parsed?.medium ?? normalizeFilmMedium(d.medium ?? d.type) ?? fallbackMedium ?? "movie";
  const generi = extractStringList(d.generi ?? d.genres);
  const originalLang = asString(d.original_language ?? d.linguaOriginale)?.toLowerCase();
  const isJaAnimation =
    originalLang === "ja" &&
    generi.some((g) => {
      const lower = g.trim().toLowerCase();
      return lower === "animation" || lower === "animazione";
    });
  const anime =
    typeof d.anime === "boolean"
      ? d.anime
      : typeof d._isAnime === "boolean"
        ? d._isAnime
        : hasAnimeGenre(generi) || isJaAnimation;
  const voto =
    typeof d.voto === "number" && Number.isFinite(d.voto)
      ? d.voto
      : d.voto === null
        ? null
        : undefined;
  return {
    chiave: key,
    ...(tmdbId !== undefined ? { tmdbId } : {}),
    medium,
    titolo: titleDisplayName(d) ?? null,
    anno: normalizeAnnoString(d.anno ?? d.year ?? d.releaseInfo),
    generi,
    ...(voto !== undefined ? { voto } : {}),
    anime,
  };
}

function compactRow(entry: unknown, maxTitoli: number) {
  const row = asRecord(entry);
  const rawTitoli = Array.isArray(row.titoli) ? row.titoli : [];
  return {
    rowId: row.rowId,
    ...(row.catalog_id !== undefined ? { catalog_id: row.catalog_id } : {}),
    nome: row.nome,
    ordine: row.ordine,
    origine: row.origine,
    stato: row.stato,
    medium: row.medium,
    semi: Array.isArray(row.semi) ? row.semi : [],
    // Chiavi canoniche allineate a `semi`: senza, l'agente non può scrivere cure
    // tipizzate (movie:1420 vs tv:1420) e finirebbe per indovinare il medium.
    semiChiavi: normalizzaSemiChiavi(row),
    ...(typeof row.anteprimabile === "boolean"
      ? { anteprimabile: row.anteprimabile }
      : {}),
    ...(typeof row.nascosta === "boolean" ? { nascosta: row.nascosta } : {}),
    totaleTitoli: rawTitoli.length,
    titoliTroncati: rawTitoli.length > maxTitoli,
    titoli: rawTitoli.slice(0, maxTitoli),
  };
}

type AnalysisSeverity = "alta" | "media" | "bassa";

const SEVERITY_RANK: Record<AnalysisSeverity, number> = {
  alta: 3,
  media: 2,
  bassa: 1,
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function canonicalTitleKey(raw: unknown, rowMedium: FilmMedium | null): string | null {
  const item = asRecord(raw);
  const rawKey = asString(item.key) ?? asString(item.chiave);
  if (rawKey && parseChiaveSeme(rawKey)) {
    const parsed = parseChiaveSeme(rawKey)!;
    return chiaveSeme(parsed.medium, parsed.tmdbId);
  }
  const tmdbId =
    typeof item.tmdbId === "number" && Number.isSafeInteger(item.tmdbId) && item.tmdbId > 0
      ? item.tmdbId
      : null;
  if (tmdbId !== null) {
    const medium = normalizeFilmMedium(item.medium ?? item.type) ?? rowMedium;
    return medium ? chiaveSeme(medium, tmdbId) : `#${tmdbId}`;
  }
  return rawKey ?? asString(item.id);
}

function titleDisplayName(raw: unknown): string | undefined {
  const item = asRecord(raw);
  return asString(item.titolo) ?? asString(item.title) ?? asString(item.name) ?? undefined;
}

function extractStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push(item.trim());
    }
  }
  return out;
}

function hasAnimeGenre(genres: readonly string[]): boolean {
  return genres.some((g) => g.trim().toLowerCase() === "anime");
}

function findNoAnimeConstraint(vincoli?: readonly string[]): string | null {
  if (!vincoli || vincoli.length === 0) return null;
  for (const raw of vincoli) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = trimmed.toLowerCase().replace(/[-_\s]+/g, " ");
    if (/\b(?:no|senza|niente|escludi|evita)\s+anime\b/.test(normalized)) {
      return trimmed;
    }
  }
  return null;
}

function normalizeExcludedSeedKeys(rawList?: readonly string[]): Set<string> {
  const excluded = new Set<string>();
  if (!rawList) return excluded;
  for (const raw of rawList) {
    const parsed = parseChiaveSeme(raw);
    if (parsed) {
      excluded.add(chiaveSeme(parsed.medium, parsed.tmdbId));
    } else {
      const trimmed = raw.trim().toLowerCase();
      if (trimmed) excluded.add(trimmed);
    }
  }
  return excluded;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]!);
    }
  });
  await Promise.all(runners);
  return results;
}

interface SeedAuditDetail {
  chiave: string;
  titolo: string | null;
  anno: string | null;
  generi: string[];
  medium: FilmMedium;
  anime?: boolean;
}

interface SeedRawMetadata {
  anime?: boolean;
  titolo?: string | null;
  anno?: string | null;
  generi: string[];
}

function readRawSeedMetadata(
  rawSeeds: readonly unknown[],
  rawRows: readonly unknown[],
): Map<string, SeedRawMetadata> {
  const map = new Map<string, SeedRawMetadata>();
  const merge = (key: string, patch: Partial<SeedRawMetadata>) => {
    const existing = map.get(key) ?? { generi: [] };
    if (typeof patch.anime === "boolean" && existing.anime === undefined) {
      existing.anime = patch.anime;
    }
    if (patch.titolo && !existing.titolo) {
      existing.titolo = patch.titolo;
    }
    if (patch.anno && !existing.anno) {
      existing.anno = patch.anno;
    }
    if (patch.generi && patch.generi.length > 0 && existing.generi.length === 0) {
      existing.generi = [...patch.generi];
    }
    map.set(key, existing);
  };

  for (const entry of rawSeeds) {
    const rec = asRecord(entry);
    const parsedKey = parseChiaveSeme(rec.chiave);
    const tmdbId =
      typeof rec.tmdbId === "number" && Number.isSafeInteger(rec.tmdbId) && rec.tmdbId > 0
        ? rec.tmdbId
        : parsedKey?.tmdbId ?? null;
    if (tmdbId === null) continue;
    const medium =
      parsedKey?.medium ?? normalizeFilmMedium(rec.medium ?? rec.type) ?? null;
    const key = medium ? chiaveSeme(medium, tmdbId) : `#${tmdbId}`;
    const generi = extractStringList(rec.generi ?? rec.genres);
    const rawType = asString(rec.tipoContenuto ?? rec.mediaType ?? rec.stremioType ?? rec.category);
    const originalLang = asString(rec.original_language ?? rec.linguaOriginale)?.toLowerCase();
    const isJaAnimation =
      originalLang === "ja" &&
      generi.some((g) => {
        const lower = g.trim().toLowerCase();
        return lower === "animation" || lower === "animazione";
      });
    const anime =
      typeof rec.anime === "boolean"
        ? rec.anime
        : typeof rec._isAnime === "boolean"
          ? rec._isAnime
          : rawType?.toLowerCase() === "anime" || hasAnimeGenre(generi) || isJaAnimation
            ? true
            : undefined;
    merge(key, {
      anime,
      titolo: asString(rec.titolo ?? rec.title) ?? undefined,
      anno: asString(rec.anno ?? rec.year ?? rec.releaseInfo) ?? undefined,
      generi,
    });
  }

  for (const entry of rawRows) {
    const row = asRecord(entry);
    const rowMedium = normalizeFilmMedium(row.medium);
    const rawTitoli = Array.isArray(row.titoli) ? row.titoli : [];
    for (const rawTitle of rawTitoli) {
      const key = canonicalTitleKey(rawTitle, rowMedium);
      if (!key) continue;
      const t = asRecord(rawTitle);
      const generi = extractStringList(t.generi ?? t.genres);
      const anime =
        typeof t.anime === "boolean"
          ? t.anime
          : hasAnimeGenre(generi)
            ? true
            : undefined;
      merge(key, {
        anime,
        titolo: titleDisplayName(rawTitle),
        anno: asString(t.anno ?? t.year ?? t.releaseInfo) ?? undefined,
        generi,
      });
    }
    const rawSemiDettagli = Array.isArray(row.semiDettagli) ? row.semiDettagli : [];
    for (const rawDet of rawSemiDettagli) {
      const d = asRecord(rawDet);
      const key = canonicalTitleKey(d, rowMedium);
      if (!key) continue;
      const generi = extractStringList(d.generi ?? d.genres);
      const anime =
        typeof d.anime === "boolean"
          ? d.anime
          : hasAnimeGenre(generi)
            ? true
            : undefined;
      merge(key, {
        anime,
        titolo: titleDisplayName(d),
        anno: asString(d.anno ?? d.year ?? d.releaseInfo) ?? undefined,
        generi,
      });
    }
  }

  return map;
}

/**
 * Calcola in locale la qualità della home viva (`righe` + `semi`) senza chiamate extra.
 *
 * Perché: evita all'agente di confrontare a mano decine di titoli per accorgersi di righe
 * doppie o sinonime, righe vuote, semi del profilo scoperti o righe dell'agente con gli
 * stessi semi. Usa le chiavi canoniche `movie:<id>` / `tv:<id>` così film e serie con lo
 * stesso tmdbId (es. 1420) non risultano falsamente duplicati.
 */
function analyzeHomeSnapshot(
  rawRows: readonly unknown[],
  seeds: readonly YacaSeed[],
  options: {
    includiSpente: boolean;
    sogliaTitoliComuni: number;
    sogliaQuasiVuota: number;
    sogliaSovrapposizioneSemi: number;
    esclusiKeys?: Set<string>;
    animeEsclusi?: Map<string, string>;
    seedDetailTitles?: Map<string, string>;
    noAnimeConstraint?: string | null;
  },
) {
  const seedTitles = new Map<string, string>();
  for (const seed of seeds) {
    if (seed.chiave && seed.titolo) {
      seedTitles.set(seed.chiave, seed.titolo);
    }
  }

  let righeSpenteEscluse = 0;
  const analyzedRows: Array<{
    rowId: string;
    nome: string;
    origine: string;
    stato: string;
    medium: string;
    titoliSet: Set<string>;
    titoliLabel: Map<string, string>;
    titoliDettagli: CompactRowTitleDetail[];
    semiSet: Set<string>;
    semiTmdbIds: Set<number>;
  }> = [];

  for (const entry of rawRows) {
    const row = asRecord(entry);
    const stato = asString(row.stato) ?? "accesa";
    if (!options.includiSpente && stato === "spenta") {
      righeSpenteEscluse++;
      continue;
    }
    const rowId = asString(row.rowId) ?? "";
    const nome = asString(row.nome) ?? rowId;
    const origine = asString(row.origine) ?? "motore";
    const mediumStr = asString(row.medium) ?? "";
    const rowMedium = normalizeFilmMedium(row.medium);

    const titoliSet = new Set<string>();
    const titoliLabel = new Map<string, string>();
    const rawTitoli = Array.isArray(row.titoli) ? row.titoli : [];
    for (const rawTitle of rawTitoli) {
      const key = canonicalTitleKey(rawTitle, rowMedium);
      if (!key) continue;
      titoliSet.add(key);
      const label = titleDisplayName(rawTitle) ?? seedTitles.get(key);
      if (label && !titoliLabel.has(key)) {
        titoliLabel.set(key, label);
      }
    }

    const semiSet = new Set<string>();
    const semiTmdbIds = new Set<number>();
    const normalizedKeys = normalizzaSemiChiavi(row).filter((k) => k.length > 0);
    for (const key of normalizedKeys) {
      semiSet.add(key);
      const parsed = parseChiaveSeme(key);
      if (parsed) semiTmdbIds.add(parsed.tmdbId);
    }
    if (semiSet.size === 0 && Array.isArray(row.semiChiavi)) {
      for (const rawKey of row.semiChiavi) {
        const parsed = parseChiaveSeme(rawKey);
        if (!parsed) continue;
        semiSet.add(chiaveSeme(parsed.medium, parsed.tmdbId));
        semiTmdbIds.add(parsed.tmdbId);
      }
    }

    const titoliDettagli: CompactRowTitleDetail[] = Array.isArray(row.titoliDettagli)
      ? row.titoliDettagli
          .map((item) => compactRowTitleDetail(item, rowMedium))
          .filter((item): item is CompactRowTitleDetail => item !== null)
      : [];

    analyzedRows.push({
      rowId,
      nome,
      origine,
      stato,
      medium: mediumStr,
      titoliSet,
      titoliLabel,
      titoliDettagli,
      semiSet,
      semiTmdbIds,
    });
  }

  // 1. Righe vuote o quasi vuote (0 = alta, <= soglia = media).
  const righeVuoteAll = analyzedRows
    .filter((r) => r.titoliSet.size <= options.sogliaQuasiVuota)
    .map((r) => ({
      rowId: r.rowId,
      nome: r.nome,
      origine: r.origine,
      stato: r.stato,
      medium: r.medium,
      totaleTitoli: r.titoliSet.size,
      tipo: (r.titoliSet.size === 0 ? "vuota" : "quasi_vuota") as "vuota" | "quasi_vuota",
      gravita: (r.titoliSet.size === 0 ? "alta" : "media") as "alta" | "media",
    }))
    .sort((a, b) => a.totaleTitoli - b.totaleTitoli || a.rowId.localeCompare(b.rowId));

  // 2. Righe dell'agente con set di semi identici, sottoinsiemi o in forte sovrapposizione.
  const agentRows = analyzedRows.filter((r) => r.origine === "agente" && r.semiSet.size > 0);
  const coppieSemiAgenteAll: Array<{
    rigaA: { rowId: string; nome: string; semi: number };
    rigaB: { rowId: string; nome: string; semi: number };
    semiComuni: number;
    jaccard: number;
    quotaMin: number;
    identici: boolean;
    motivo: "semi_identici" | "sottoinsieme" | "sovrapposizione_semi";
    gravita: "alta" | "media";
    esempiSemi: string[];
  }> = [];

  for (let i = 0; i < agentRows.length; i++) {
    const a = agentRows[i]!;
    for (let j = i + 1; j < agentRows.length; j++) {
      const b = agentRows[j]!;
      const shared: string[] = [];
      for (const key of a.semiSet) {
        if (b.semiSet.has(key)) shared.push(key);
      }
      if (shared.length === 0) continue;

      const union = a.semiSet.size + b.semiSet.size - shared.length;
      const minSize = Math.min(a.semiSet.size, b.semiSet.size);
      const jaccard = shared.length / union;
      const quotaMin = shared.length / minSize;
      const identici = a.semiSet.size === b.semiSet.size && shared.length === a.semiSet.size;
      const isSubset = !identici && quotaMin === 1;

      if (!identici && !isSubset && jaccard < options.sogliaSovrapposizioneSemi) continue;

      const motivo = identici
        ? "semi_identici"
        : isSubset
          ? "sottoinsieme"
          : "sovrapposizione_semi";
      const gravita: "alta" | "media" =
        identici || isSubset || jaccard >= 0.75 ? "alta" : "media";

      coppieSemiAgenteAll.push({
        rigaA: { rowId: a.rowId, nome: a.nome, semi: a.semiSet.size },
        rigaB: { rowId: b.rowId, nome: b.nome, semi: b.semiSet.size },
        semiComuni: shared.length,
        jaccard: round2(jaccard),
        quotaMin: round2(quotaMin),
        identici,
        motivo,
        gravita,
        esempiSemi: shared.sort().slice(0, MAX_ANALYSIS_SHARED_SEEDS),
        ...(shared.length > MAX_ANALYSIS_SHARED_SEEDS
          ? { esempiSemiTroncati: true, esempiSemiTotale: shared.length }
          : {}),
      });
    }
  }
  coppieSemiAgenteAll.sort(
    (a, b) =>
      SEVERITY_RANK[b.gravita] - SEVERITY_RANK[a.gravita] ||
      Number(b.identici) - Number(a.identici) ||
      b.jaccard - a.jaccard ||
      b.semiComuni - a.semiComuni ||
      a.rigaA.rowId.localeCompare(b.rigaA.rowId) ||
      a.rigaB.rowId.localeCompare(b.rigaB.rowId),
  );

  // 3. Titoli in comune tra coppie di righe (con 2–3 esempi compatti per coppia).
  const coppieTitoliComuniAll: Array<{
    rigaA: { rowId: string; nome: string; origine: string; titoli: number };
    rigaB: { rowId: string; nome: string; origine: string; titoli: number };
    titoliComuni: number;
    jaccard: number;
    quotaMin: number;
    gravita: AnalysisSeverity;
    esempi: Array<{ chiave: string; titolo?: string }>;
  }> = [];

  for (let i = 0; i < analyzedRows.length; i++) {
    const a = analyzedRows[i]!;
    if (a.titoliSet.size === 0) continue;
    for (let j = i + 1; j < analyzedRows.length; j++) {
      const b = analyzedRows[j]!;
      if (b.titoliSet.size === 0) continue;

      const shared: Array<{ chiave: string; titolo?: string }> = [];
      for (const key of a.titoliSet) {
        if (!b.titoliSet.has(key)) continue;
        const titolo = a.titoliLabel.get(key) ?? b.titoliLabel.get(key);
        shared.push(titolo ? { chiave: key, titolo } : { chiave: key });
      }
      if (shared.length < options.sogliaTitoliComuni) continue;

      const union = a.titoliSet.size + b.titoliSet.size - shared.length;
      const minSize = Math.min(a.titoliSet.size, b.titoliSet.size);
      const jaccard = shared.length / union;
      const quotaMin = shared.length / minSize;
      const gravita: AnalysisSeverity =
        quotaMin >= 0.5 || jaccard >= 0.4
          ? "alta"
          : quotaMin >= 0.25 || shared.length >= 5
            ? "media"
            : "bassa";

      // Preferisce mostrare prima gli esempi con titolo leggibile.
      shared.sort(
        (x, y) =>
          Number(Boolean(y.titolo)) - Number(Boolean(x.titolo)) ||
          x.chiave.localeCompare(y.chiave),
      );

      coppieTitoliComuniAll.push({
        rigaA: { rowId: a.rowId, nome: a.nome, origine: a.origine, titoli: a.titoliSet.size },
        rigaB: { rowId: b.rowId, nome: b.nome, origine: b.origine, titoli: b.titoliSet.size },
        titoliComuni: shared.length,
        jaccard: round2(jaccard),
        quotaMin: round2(quotaMin),
        gravita,
        esempi: shared.slice(0, MAX_ANALYSIS_EXAMPLES),
        ...(shared.length > MAX_ANALYSIS_EXAMPLES
          ? { esempiTroncati: true, esempiTotale: shared.length }
          : {}),
      });
    }
  }
  coppieTitoliComuniAll.sort(
    (a, b) =>
      SEVERITY_RANK[b.gravita] - SEVERITY_RANK[a.gravita] ||
      b.quotaMin - a.quotaMin ||
      b.titoliComuni - a.titoliComuni ||
      a.rigaA.rowId.localeCompare(b.rigaA.rowId) ||
      a.rigaB.rowId.localeCompare(b.rigaB.rowId),
  );

  // 4. Semi positivi del profilo non coperti da nessuna riga analizzata.
  // I `negative` si escludono di proposito: un titolo scartato non deve finire in una riga.
  const coveredKeys = new Set<string>();
  const coveredTmdbIds = new Set<number>();
  for (const r of analyzedRows) {
    for (const key of r.semiSet) coveredKeys.add(key);
    for (const id of r.semiTmdbIds) coveredTmdbIds.add(id);
  }

  const seenSeeds = new Set<string>();
  const positiveSeeds: YacaSeed[] = [];
  for (const seed of seeds) {
    if (seed.tipo === "negative") continue;
    const identity = seed.chiave ?? `#${seed.tmdbId}`;
    if (seenSeeds.has(identity)) continue;
    seenSeeds.add(identity);
    positiveSeeds.push(seed);
  }

  const uncoveredCandidates = positiveSeeds.filter((seed) =>
    seed.chiave ? !coveredKeys.has(seed.chiave) : !coveredTmdbIds.has(seed.tmdbId),
  );

  const esclusiKeys = options.esclusiKeys ?? new Set<string>();
  const animeEsclusi = options.animeEsclusi ?? new Map<string, string>();
  const seedDetailTitles = options.seedDetailTitles ?? new Map<string, string>();

  // 5. Violazioni dei vincoli (`vincoli` / `escludiSemi`) dentro tutte le righe analizzate:
  // controlla sia i semi sia (quando YACA li fornisce con `?dettagli=1`) i `titoliDettagli`
  // serviti dalla riga, così un titolo anime servito da un seme non anime viene comunque
  // segnalato. Non duplica i `semiScoperti`.
  const violazioniVincolo: Array<{
    rowId: string;
    nome: string;
    stato: string;
    titoli: Array<{
      chiave: string;
      titolo: string | null;
      motivo: string;
      sorgente?: "servito";
    }>;
  }> = [];
  let totaleViolazioniVincolo = 0;
  const noAnimeConstraint = options.noAnimeConstraint ?? null;

  if (esclusiKeys.size > 0 || animeEsclusi.size > 0 || noAnimeConstraint !== null) {
    for (const row of analyzedRows) {
      const titoliViolati: Array<{
        chiave: string;
        titolo: string | null;
        motivo: string;
        sorgente?: "servito";
      }> = [];
      const seenKeys = new Set<string>();
      for (const key of row.semiSet) {
        const keyLower = key.toLowerCase();
        const parsed = parseChiaveSeme(key);
        const isManualExcluded =
          esclusiKeys.has(keyLower) ||
          (parsed !== null && esclusiKeys.has(String(parsed.tmdbId)));
        const animeReason =
          animeEsclusi.get(keyLower) ??
          (parsed !== null ? animeEsclusi.get(`#${parsed.tmdbId}`) : undefined);
        if (!isManualExcluded && !animeReason) continue;
        seenKeys.add(keyLower);
        const titolo =
          seedDetailTitles.get(keyLower) ??
          seedTitles.get(key) ??
          row.titoliLabel.get(key) ??
          null;
        titoliViolati.push({
          chiave: key,
          titolo,
          motivo: isManualExcluded ? "escludiSemi" : animeReason!,
        });
      }

      for (const item of row.titoliDettagli) {
        const keyLower = item.chiave.toLowerCase();
        if (seenKeys.has(keyLower)) continue;
        const parsed = parseChiaveSeme(item.chiave);
        const isManualExcluded =
          esclusiKeys.has(keyLower) ||
          (parsed !== null && esclusiKeys.has(String(parsed.tmdbId)));
        const isAnimeServed =
          noAnimeConstraint !== null &&
          (item.anime === true ||
            hasAnimeGenre(item.generi) ||
            animeEsclusi.has(keyLower) ||
            (parsed !== null && animeEsclusi.has(`#${parsed.tmdbId}`)));
        if (!isManualExcluded && !isAnimeServed) continue;
        seenKeys.add(keyLower);
        titoliViolati.push({
          chiave: item.chiave,
          titolo:
            item.titolo ??
            row.titoliLabel.get(item.chiave) ??
            seedTitles.get(item.chiave) ??
            null,
          motivo: isManualExcluded ? "escludiSemi" : `vincolo: ${noAnimeConstraint}`,
          sorgente: "servito",
        });
      }

      if (titoliViolati.length > 0) {
        totaleViolazioniVincolo += titoliViolati.length;
        violazioniVincolo.push({
          rowId: row.rowId,
          nome: row.nome,
          stato: row.stato,
          titoli: titoliViolati,
        });
      }
    }
  }

  const esclusiDaVincoloAll: Array<{
    tmdbId: number;
    chiave?: string;
    medium?: string;
    titolo: string | null;
    tipo: string;
    peso?: number;
    motivo: string;
  }> = [];
  const semiScopertiNonEsclusi: YacaSeed[] = [];

  for (const seed of uncoveredCandidates) {
    const key = seed.chiave ? seed.chiave.toLowerCase() : null;
    const isManualExcluded =
      (key !== null && esclusiKeys.has(key)) ||
      esclusiKeys.has(String(seed.tmdbId));
    const animeReason =
      (key !== null ? animeEsclusi.get(key) : undefined) ??
      animeEsclusi.get(`#${seed.tmdbId}`);

    if (isManualExcluded || animeReason) {
      esclusiDaVincoloAll.push({
        tmdbId: seed.tmdbId,
        ...(seed.chiave ? { chiave: seed.chiave } : {}),
        ...(seed.medium ? { medium: seed.medium } : {}),
        titolo: seed.titolo,
        tipo: seed.tipo,
        ...(seed.peso !== undefined ? { peso: seed.peso } : {}),
        motivo: isManualExcluded ? "escludiSemi" : animeReason!,
      });
    } else {
      semiScopertiNonEsclusi.push(seed);
    }
  }

  const semiScopertiAll = semiScopertiNonEsclusi
    .map((seed) => {
      const gravita: AnalysisSeverity =
        seed.tipo === "loved" ? "alta" : seed.tipo === "liked" ? "media" : "bassa";
      return {
        tmdbId: seed.tmdbId,
        ...(seed.chiave ? { chiave: seed.chiave } : {}),
        ...(seed.medium ? { medium: seed.medium } : {}),
        titolo: seed.titolo,
        tipo: seed.tipo,
        ...(seed.peso !== undefined ? { peso: seed.peso } : {}),
        gravita,
        _atMs: seed.at ? Date.parse(seed.at) : Number.NaN,
      };
    })
    .sort((a, b) => {
      const sev = SEVERITY_RANK[b.gravita] - SEVERITY_RANK[a.gravita];
      if (sev !== 0) return sev;
      const pesoDiff = (b.peso ?? -1) - (a.peso ?? -1);
      if (pesoDiff !== 0) return pesoDiff;
      const aValid = Number.isFinite(a._atMs);
      const bValid = Number.isFinite(b._atMs);
      if (aValid && bValid && a._atMs !== b._atMs) return b._atMs - a._atMs;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return a.tmdbId - b.tmdbId;
    })
    .map(({ _atMs: _, ...rest }) => rest);

  let maxRank = 0;
  for (const item of righeVuoteAll) maxRank = Math.max(maxRank, SEVERITY_RANK[item.gravita]);
  for (const item of coppieSemiAgenteAll) maxRank = Math.max(maxRank, SEVERITY_RANK[item.gravita]);
  for (const item of coppieTitoliComuniAll) {
    maxRank = Math.max(maxRank, SEVERITY_RANK[item.gravita]);
  }
  for (const item of semiScopertiAll) maxRank = Math.max(maxRank, SEVERITY_RANK[item.gravita]);
  if (totaleViolazioniVincolo > 0) maxRank = Math.max(maxRank, SEVERITY_RANK.alta);
  const gravitaMassima: AnalysisSeverity | "nessuna" =
    maxRank === 3 ? "alta" : maxRank === 2 ? "media" : maxRank === 1 ? "bassa" : "nessuna";

  const coppieSemiAgente = coppieSemiAgenteAll.slice(0, MAX_ANALYSIS_PAIRS);
  const coppieTitoliComuni = coppieTitoliComuniAll.slice(0, MAX_ANALYSIS_PAIRS);
  const semiScoperti = semiScopertiAll.slice(0, MAX_ANALYSIS_UNCOVERED_SEEDS);
  const esclusiDaVincolo = esclusiDaVincoloAll.slice(0, MAX_ANALYSIS_EXCLUDED_SEEDS);
  const troncato =
    coppieSemiAgenteAll.length > coppieSemiAgente.length ||
    coppieTitoliComuniAll.length > coppieTitoliComuni.length ||
    semiScopertiAll.length > semiScoperti.length ||
    esclusiDaVincoloAll.length > esclusiDaVincolo.length;

  return {
    sommario: {
      righeAnalizzate: analyzedRows.length,
      righeAgente: analyzedRows.filter((r) => r.origine === "agente").length,
      righeMotore: analyzedRows.filter((r) => r.origine === "motore").length,
      righeSpenteEscluse,
      semiProfilo: positiveSeeds.length,
      coppieTitoliComuni: coppieTitoliComuniAll.length,
      righeVuoteOQuasi: righeVuoteAll.length,
      semiScoperti: semiScopertiAll.length,
      esclusiDaVincolo: esclusiDaVincoloAll.length,
      violazioniVincolo: totaleViolazioniVincolo,
      coppieSemiAgente: coppieSemiAgenteAll.length,
      gravitaMassima,
      soglie: {
        includiSpente: options.includiSpente,
        sogliaTitoliComuni: options.sogliaTitoliComuni,
        sogliaQuasiVuota: options.sogliaQuasiVuota,
        sogliaSovrapposizioneSemi: options.sogliaSovrapposizioneSemi,
      },
    },
    troncato,
    totali: {
      righe: analyzedRows.length,
      righeVuote: righeVuoteAll.length,
      coppieSemiAgente: coppieSemiAgenteAll.length,
      coppieTitoliComuni: coppieTitoliComuniAll.length,
      semiScoperti: semiScopertiAll.length,
      esclusiDaVincolo: esclusiDaVincoloAll.length,
      violazioniVincolo: totaleViolazioniVincolo,
    },
    righeVuote: righeVuoteAll,
    coppieSemiAgente,
    coppieTitoliComuni,
    semiScoperti,
    esclusiDaVincolo,
    violazioniVincolo,
    ...(gravitaMassima === "nessuna"
      ? { nota: "Nessuna sovrapposizione, riga vuota o seme scoperto rilevato." }
      : {}),
    analyzedRows,
  };
}

function optionalVersioni(raw: unknown): { versioni?: Record<string, unknown> } {
  if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  // Tollera l'eventuale presenza di `versioni.istantanea` sullo YACA pre-v7 senza propagarla.
  const { istantanea: _ignored, ...rest } = raw as Record<string, unknown>;
  return { versioni: rest };
}

function compactCureResponse(payload: Record<string, unknown>) {
  const rawOps = Array.isArray(payload.operazioni) ? payload.operazioni : [];
  return {
    ...optionalVersioni(payload.versioni),
    ...(payload.profileId !== undefined ? { profileId: payload.profileId } : {}),
    versione: payload.versione ?? 0,
    aggiornataIl: payload.aggiornataIl ?? null,
    totaleOperazioni: rawOps.length,
    troncato: rawOps.length > MAX_CURE_OPS,
    operazioni: rawOps.slice(0, MAX_CURE_OPS),
  };
}

function compactCompileResponse(payload: Record<string, unknown>) {
  const rawRows = Array.isArray(payload.righe) ? payload.righe : [];
  return {
    ...optionalVersioni(payload.versioni),
    id: payload.id ?? null,
    creataIl: payload.creataIl ?? null,
    durataMs: payload.durataMs ?? null,
    totaleRighe: rawRows.length,
    troncato: rawRows.length > MAX_ROWS,
    righe: rawRows.slice(0, MAX_ROWS).map((entry) => compactRow(entry, MAX_TITLES_PER_ROW)),
    ...(payload.righeMotore !== undefined ? { righeMotore: payload.righeMotore } : {}),
    ...(payload.righeMotoreNonRispettate !== undefined
      ? { righeMotoreNonRispettate: payload.righeMotoreNonRispettate }
      : {}),
    ...(payload.righeCambiate !== undefined ? { righeCambiate: payload.righeCambiate } : {}),
    ...(payload.migrazioniRighe !== undefined
      ? { migrazioniRighe: payload.migrazioniRighe }
      : {}),
  };
}

function compactRowDelta(entry: unknown) {
  const row = asRecord(entry);
  const rawTitoli = Array.isArray(row.titoli) ? row.titoli : [];
  const rawSemi = Array.isArray(row.semi) ? row.semi : [];
  return {
    rowId: row.rowId,
    nome: row.nome,
    ordine: row.ordine,
    origine: row.origine,
    stato: row.stato,
    medium: row.medium,
    semi:
      typeof row.semi === "number" && Number.isFinite(row.semi)
        ? row.semi
        : rawSemi.length,
    totaleTitoli:
      typeof row.totaleTitoli === "number" && Number.isFinite(row.totaleTitoli)
        ? row.totaleTitoli
        : rawTitoli.length,
  };
}

type ChangedRowDelta = ReturnType<typeof compactRowDelta> & {
  azione: "aggiunta" | "modificata" | "rimossa";
};

function diffRowsDelta(
  beforeById: ReadonlyMap<string, Record<string, unknown>>,
  afterEntries: readonly unknown[],
): ChangedRowDelta[] {
  const changed: ChangedRowDelta[] = [];
  const seenAfter = new Set<string>();

  for (const entry of afterEntries) {
    const after = compactRowDelta(entry);
    const rowId = asString(after.rowId);
    if (!rowId) continue;
    seenAfter.add(rowId);

    const rawBefore = beforeById.get(rowId);
    if (!rawBefore) {
      changed.push({ ...after, azione: "aggiunta" });
      continue;
    }
    const before = compactRowDelta(rawBefore);
    if (
      before.nome !== after.nome ||
      before.ordine !== after.ordine ||
      before.stato !== after.stato ||
      before.semi !== after.semi ||
      before.totaleTitoli !== after.totaleTitoli
    ) {
      changed.push({ ...after, azione: "modificata" });
    }
  }

  for (const [rowId, rawBefore] of beforeById.entries()) {
    if (!seenAfter.has(rowId)) {
      changed.push({ ...compactRowDelta(rawBefore), azione: "rimossa" });
    }
  }

  return changed;
}

type DeltaRowModifica =
  | "aggiunta"
  | "rinomina"
  | "semi"
  | "stato"
  | "ordine"
  | "rimozione"
  | "nascosta"
  | "ripristinata";

interface DeltaModifiedRow {
  rowId: string | null;
  nome: string | null;
  modifiche: DeltaRowModifica[];
}

/**
 * Calcola le righe toccate esplicitamente dal delta di `modifica_cura` partendo dalle
 * operazioni richieste, non dal diff di compilazione.
 *
 * Perché: `/compile` può modificare anche righe non toccate dal delta (nuovi segnali,
 * rigenerazioni motore). Separare le due liste permette all'agente di riportare all'utente
 * solo le modifiche che ha davvero applicato.
 */
function calcolaRigheModificateDalDelta(
  delta: CuraDeltaInput,
  beforeById: ReadonlyMap<string, Record<string, unknown>>,
  currentOps: readonly CuraOperazione[],
  afterEntries: readonly unknown[] = [],
): DeltaModifiedRow[] {
  const byKey = new Map<
    string,
    { rowId: string | null; nome: string | null; modifiche: Set<DeltaRowModifica> }
  >();
  const order: string[] = [];

  const getRowName = (rowId: string): string | null => {
    const live = beforeById.get(rowId);
    const liveName = live ? asString(live.nome) : null;
    if (liveName) return liveName;
    for (let i = currentOps.length - 1; i >= 0; i -= 1) {
      const op = currentOps[i]!;
      if (op.op === "riga.rinomina" && op.rowId === rowId) return op.nome;
      if (op.op === "riga.aggiungi" && op.rowId === rowId) return op.nome;
    }
    return null;
  };

  const resolveOrigin = (rowId: string): "agente" | "motore" | null => {
    if (currentOps.some((op) => op.op === "riga.aggiungi" && op.rowId === rowId)) {
      return "agente";
    }
    const live = beforeById.get(rowId);
    if (!live) return null;
    if (live.origine === "motore") return "motore";
    if (live.origine === "agente") return "agente";
    return null;
  };

  const resolveGeneratedRowId = (nome: string): string | null => {
    const normalized = nome.trim();
    if (!normalized) return null;
    for (const entry of afterEntries) {
      const row = asRecord(entry);
      const id = asString(row.rowId);
      if (!id || beforeById.has(id)) continue;
      if (asString(row.nome) === normalized) return id;
    }
    return null;
  };

  const record = (
    rowId: string | null,
    nome: string | null,
    ...mods: DeltaRowModifica[]
  ) => {
    const key = rowId ? `id:${rowId}` : `new:${nome ?? ""}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        rowId,
        nome: nome ?? (rowId ? getRowName(rowId) : null),
        modifiche: new Set(),
      };
      byKey.set(key, entry);
      order.push(key);
    } else {
      if (nome !== null) entry.nome = nome;
      else if (entry.nome === null && rowId) entry.nome = getRowName(rowId);
    }
    for (const mod of mods) entry.modifiche.add(mod);
  };

  if (delta.aggiungiRiga) {
    const nome = delta.aggiungiRiga.nome.trim();
    const rowId = delta.aggiungiRiga.rowId?.trim() || resolveGeneratedRowId(nome);
    record(rowId, nome, "aggiunta");
  }

  if (delta.modificaRiga) {
    const mod = delta.modificaRiga;
    const rowId = mod.rowId.trim();
    const mods: DeltaRowModifica[] = [];
    if (mod.nome !== undefined) mods.push("rinomina");
    if (mod.semi !== undefined) mods.push("semi");
    if (mod.acceso !== undefined) mods.push("stato");
    if (mods.length > 0) {
      record(rowId, mod.nome !== undefined ? mod.nome.trim() : null, ...mods);
    }
  }

  if (delta.rimuoviRiga) {
    const rowId = delta.rimuoviRiga.rowId.trim();
    // Su una riga del motore `rimuoviRiga` viene tradotto in `riga.stato acceso: false`.
    const mod: DeltaRowModifica =
      resolveOrigin(rowId) === "motore" ? "stato" : "rimozione";
    record(rowId, null, mod);
  }

  if (delta.nascondiRiga) {
    const rowId = delta.nascondiRiga.rowId.trim();
    const mod: DeltaRowModifica =
      delta.nascondiRiga.nascosto === false ? "ripristinata" : "nascosta";
    record(rowId, null, mod);
  }

  if (Array.isArray(delta.operazioni)) {
    for (const op of delta.operazioni) {
      if (op.op === "riga.aggiungi") {
        const nome = op.nome.trim();
        const rowId = op.rowId?.trim() || resolveGeneratedRowId(nome);
        record(rowId, nome, "aggiunta");
      } else if (op.op === "riga.rinomina") {
        record(op.rowId.trim(), op.nome.trim(), "rinomina");
      } else if (op.op === "riga.stato") {
        record(op.rowId.trim(), null, "stato");
      } else if (op.op === "riga.semi" || op.op === "riga.semiMotore") {
        record(op.rowId.trim(), null, "semi");
      } else if (op.op === "riga.togli") {
        const rowId = op.rowId.trim();
        const mod: DeltaRowModifica =
          resolveOrigin(rowId) === "motore" ? "stato" : "rimozione";
        record(rowId, null, mod);
      } else if (op.op === "riga.nascondi") {
        const rowId = op.rowId.trim();
        const mod: DeltaRowModifica =
          op.nascosto === false ? "ripristinata" : "nascosta";
        record(rowId, null, mod);
      } else if (op.op === "riga.ordina") {
        for (const id of op.ids) {
          record(id.trim(), null, "ordine");
        }
      } else if (op.op === "riga.sposta") {
        record(op.da.trim(), null, "semi");
        record(op.a.trim(), null, "semi");
      } else if (op.op === "riga.unisci") {
        record(op.righe[0].trim(), op.nome.trim(), "rinomina", "semi");
        record(op.righe[1].trim(), null, "rimozione");
      } else if (op.op === "riga.separa") {
        const nome = op.nome.trim();
        record(op.rowId.trim(), null, "semi");
        record(resolveGeneratedRowId(nome), nome, "aggiunta");
      }
    }
  }

  if (delta.ordina !== undefined) {
    for (const id of delta.ordina) {
      record(id.trim(), null, "ordine");
    }
  }

  return order.map((key) => {
    const entry = byKey.get(key)!;
    return {
      rowId: entry.rowId,
      nome: entry.nome,
      modifiche: Array.from(entry.modifiche),
    };
  });
}

function extractSegnaliDopo(payload: Record<string, unknown>): number | undefined {
  return typeof payload.segnaliDopo === "number" && Number.isFinite(payload.segnaliDopo)
    ? payload.segnaliDopo
    : undefined;
}

function compactCompileDelta(
  payload: Record<string, unknown>,
  options: {
    tentativi?: number;
    beforeById?: ReadonlyMap<string, Record<string, unknown>>;
  } = {},
) {
  const rawRows = Array.isArray(payload.righe) ? payload.righe : [];
  const segnaliDopo = extractSegnaliDopo(payload);
  const righeCambiate = options.beforeById
    ? diffRowsDelta(options.beforeById, rawRows)
    : undefined;

  return {
    esito: "ok" as const,
    ...optionalVersioni(payload.versioni),
    creataIl: payload.creataIl ?? null,
    durataMs: payload.durataMs ?? null,
    ...(segnaliDopo !== undefined ? { segnaliDopo } : {}),
    ...(options.tentativi !== undefined ? { tentativi: options.tentativi } : {}),
    totaleRighe: rawRows.length,
    troncato: rawRows.length > MAX_ROWS,
    ...(righeCambiate !== undefined
      ? { righeCambiate }
      : { righe: rawRows.slice(0, MAX_ROWS).map(compactRowDelta) }),
  };
}

function compactCureSummary(savedCure: ReturnType<typeof compactCureResponse>) {
  return {
    versione: savedCure.versione,
    aggiornataIl: savedCure.aggiornataIl,
    totaleOperazioni: savedCure.totaleOperazioni,
  };
}

function compactCatalogSummary(catalogo: Record<string, unknown>) {
  const attivi = Array.isArray(catalogo.attivi) ? catalogo.attivi : [];
  const out: Record<string, unknown> = {
    ...(catalogo.profiloId !== undefined ? { profiloId: catalogo.profiloId } : {}),
    ...(catalogo.id !== undefined ? { id: catalogo.id } : {}),
    ...(catalogo.attivo !== undefined ? { attivo: catalogo.attivo } : {}),
    ...(catalogo.voci !== undefined ? { voci: catalogo.voci } : {}),
    ...(catalogo.aggiornati !== undefined ? { aggiornati: catalogo.aggiornati } : {}),
    attivi,
    attiviCount: attivi.length,
    ...(catalogo.configVersion !== undefined
      ? { configVersion: catalogo.configVersion }
      : {}),
    ...(catalogo.manifestChanged !== undefined
      ? { manifestChanged: catalogo.manifestChanged }
      : {}),
  };
  return out;
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isCompileInProgressError(err: unknown): boolean {
  return (
    err instanceof YacaApiError &&
    err.status === 409 &&
    err.code === "compilazione_in_corso"
  );
}

/**
 * Ritenta `POST /compile` solo su `409 compilazione_in_corso` con backoff breve: una
 * compilazione precedente può liberarsi entro ~1 s, evitando falsi parziali subito dopo
 * una scrittura riuscita. Qualsiasi altro errore risale immediatamente.
 */
async function compileWithRetry(
  runCompile: () => Promise<unknown>,
  delaysMs: readonly number[],
): Promise<
  | { ok: true; payload: Record<string, unknown>; tentativi: number }
  | { ok: false; error: unknown; tentativi: number }
> {
  const maxAttempts = 1 + delaysMs.length;
  let tentativi = 0;
  while (true) {
    tentativi += 1;
    try {
      const payload = asRecord(await runCompile());
      return { ok: true, payload, tentativi };
    } catch (err) {
      if (isCompileInProgressError(err) && tentativi < maxAttempts) {
        await sleepMs(delaysMs[tentativi - 1] ?? 0);
        continue;
      }
      return { ok: false, error: err, tentativi };
    }
  }
}

function extractOrderedActiveCatalogIds(explore: {
  gruppi: Partial<Record<YacaExploreGroupKey, YacaExploreEntry[]>>;
}): string[] {
  const attiviMap = new Map<string, number>();
  for (const key of YACA_EXPLORE_GROUP_ORDER) {
    const list = explore.gruppi[key];
    if (!list) continue;
    for (const entry of list) {
      if (entry.attivo && !attiviMap.has(entry.id)) {
        attiviMap.set(entry.id, entry.ordine ?? Number.MAX_SAFE_INTEGER);
      }
    }
  }
  return [...attiviMap.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id);
}

function compactPreviewCard(raw: unknown) {
  const c = asRecord(raw);
  const titolo = asString(c.titolo) ?? asString(c.title) ?? asString(c.name) ?? "";
  const rawAnno = c.anno ?? c.year ?? "";
  const anno =
    typeof rawAnno === "string"
      ? rawAnno.trim().slice(0, 4)
      : typeof rawAnno === "number" && Number.isFinite(rawAnno)
        ? String(rawAnno)
        : "";
  const durata =
    typeof c.durata === "number" && Number.isFinite(c.durata)
      ? c.durata
      : typeof c.duration === "number" && Number.isFinite(c.duration)
        ? c.duration
        : undefined;
  const voto = typeof c.voto === "number" && Number.isFinite(c.voto) ? c.voto : undefined;

  return {
    id: normalizzaIdCard(c.id),
    titolo,
    anno,
    poster: asString(c.poster),
    type: c.type === "series" || c.type === "tv" ? "series" : "movie",
    ...(voto !== undefined ? { voto } : {}),
    ...(durata !== undefined ? { durata } : {}),
    ...(typeof c.badgeIta === "boolean" ? { badgeIta: c.badgeIta } : {}),
    ...(typeof c.anime === "boolean" ? { anime: c.anime } : {}),
  };
}

type CompactPreviewCard = ReturnType<typeof compactPreviewCard>;

interface CatalogPreviewHint {
  id: string;
  nome?: string;
  type: FilmMedium | null;
  source: "catalogo" | "riga";
  rowId?: string;
  catalogId?: string;
  spenta?: boolean;
  anteprimabile?: boolean;
}

function inferTypeFromExploreEntry(entry: YacaExploreEntry): FilmMedium | null {
  if (entry.media === "movie" || entry.media === "series") return entry.media;
  if (entry.stremioType === "movie" || entry.stremioType === "series") {
    return entry.stremioType;
  }
  if (entry.tipo === "film") return "movie";
  if (entry.tipo === "serie") return "series";
  return inferTypeFromCatalogId(entry.id);
}

function inferTypeFromCatalogId(id: string): FilmMedium | null {
  const lower = id.trim().toLowerCase();
  if (/(?:^|_)(?:movie|film)$/.test(lower)) return "movie";
  if (/(?:^|_)(?:series|serie|tv)$/.test(lower)) return "series";
  return null;
}

/**
 * Costruisce un indice unificato `id -> { type, nome, source }` combinando Esplora
 * (`/api/profilo/cataloghi`: watchlist, preset, creazioni, suggerimenti) e righe vive.
 * Così `anteprima` e `valuta_cataloghi` deducono il `type` senza chiedere all'utente.
 */
function buildCatalogPreviewIndex(
  explore: YacaExploreResult | null,
  liveRows: Array<Record<string, unknown>> | null,
): Map<string, CatalogPreviewHint> {
  const index = new Map<string, CatalogPreviewHint>();
  if (explore) {
    for (const key of YACA_EXPLORE_GROUP_ORDER) {
      const list = explore.gruppi[key];
      if (!list) continue;
      for (const entry of list) {
        if (!entry.id || index.has(entry.id)) continue;
        index.set(entry.id, {
          id: entry.id,
          nome: entry.nome || undefined,
          type: inferTypeFromExploreEntry(entry),
          source: "catalogo",
          catalogId: entry.id,
        });
      }
    }
  }
  if (liveRows) {
    for (const row of liveRows) {
      const rowId = asString(row.rowId);
      const catalogId = asString(row.catalog_id);
      const rowMedium = normalizeFilmMedium(row.medium);
      const rowName = asString(row.nome) ?? undefined;
      const spenta = asString(row.stato) === "spenta";
      const anteprimabile =
        typeof row.anteprimabile === "boolean" ? row.anteprimabile : undefined;
      if (catalogId && !index.has(catalogId)) {
        index.set(catalogId, {
          id: catalogId,
          nome: rowName,
          type: rowMedium,
          source: "riga",
          rowId: rowId ?? undefined,
          catalogId,
          spenta,
          anteprimabile,
        });
      } else if (catalogId) {
        const existing = index.get(catalogId)!;
        if (!existing.type && rowMedium) existing.type = rowMedium;
        if (!existing.nome && rowName) existing.nome = rowName;
        if (!existing.rowId && rowId) existing.rowId = rowId;
      }
      if (rowId && !index.has(rowId)) {
        index.set(rowId, {
          id: rowId,
          nome: rowName,
          type: rowMedium,
          source: "riga",
          rowId,
          catalogId: catalogId ?? undefined,
          spenta,
          anteprimabile,
        });
      }
    }
  }
  return index;
}

async function loadCatalogPreviewContext(
  yaca: YacaClient,
  instanceId: string,
  profileId: string | undefined,
): Promise<{
  explore: YacaExploreResult | null;
  liveRows: Array<Record<string, unknown>> | null;
  index: Map<string, CatalogPreviewHint>;
}> {
  const [exploreRes, rowsRes] = await Promise.allSettled([
    yaca.getExploreForInstance(instanceId, profileId),
    fetchLiveRows(yaca, instanceId, profileId),
  ]);
  const explore = exploreRes.status === "fulfilled" ? exploreRes.value : null;
  const liveRows = rowsRes.status === "fulfilled" ? rowsRes.value : null;
  return {
    explore,
    liveRows,
    index: buildCatalogPreviewIndex(explore, liveRows),
  };
}

function collectLiveRowCardIds(
  liveRows: Array<Record<string, unknown>> | null,
): Set<string> {
  const ids = new Set<string>();
  if (!liveRows) return ids;
  for (const row of liveRows) {
    if (asString(row.stato) === "spenta") continue;
    const rawCards = Array.isArray(row.card)
      ? row.card
      : Array.isArray(row.titoli)
        ? row.titoli
        : [];
    for (const raw of rawCards) {
      const rec = asRecord(raw);
      const id = normalizzaIdCard(rec.id ?? rec.chiave);
      if (id) ids.add(id);
    }
  }
  return ids;
}

function isTransientPreviewError(err: unknown): boolean {
  return (
    err instanceof YacaApiError &&
    (err.kind === "timeout" ||
      err.httpStatus === 502 ||
      err.httpStatus === 503 ||
      err.httpStatus === 504)
  );
}

function isTypeRelatedPreviewError(code: string | undefined, message: string | undefined): boolean {
  const haystack = `${code ?? ""} ${message ?? ""}`.toLowerCase();
  return haystack.includes("tipo incoerente") || haystack.includes("type_incoerente") || haystack.includes("tipo non");
}

interface CatalogPreviewOutcome {
  ok: boolean;
  id: string;
  nome?: string;
  type?: FilmMedium;
  total?: number;
  troncato?: boolean;
  cards?: CompactPreviewCard[];
  spenta?: boolean;
  diagnosi?: unknown;
  tentativi: number;
  code?: string;
  httpStatus?: number;
  message?: string;
  hint?: string;
}

/**
 * Esegue l'anteprima di un singolo catalogo `id`, riusando l'indice precaricato di
 * Esplora/righe per dedurre `type` e un breve retry sui timeout/502/503/504 transitori.
 */
async function executeCatalogIdPreview(
  yaca: YacaClient,
  instanceId: string,
  options: {
    id: string;
    explicitType?: FilmMedium;
    profileId?: string;
    index: Map<string, CatalogPreviewHint>;
  },
): Promise<CatalogPreviewOutcome> {
  const hintEntry = options.index.get(options.id);
  const nome = hintEntry?.nome;
  const knownType = hintEntry?.type ?? inferTypeFromCatalogId(options.id);

  if (options.explicitType && knownType && options.explicitType !== knownType) {
    return {
      ok: false,
      id: options.id,
      ...(nome ? { nome } : {}),
      tentativi: 0,
      code: "type_incoerente",
      httpStatus: 400,
      message: `Il \`type\` richiesto ("${options.explicitType}") non coincide con il tipo del catalogo "${options.id}" ("${knownType}").`,
      hint: `Riprova con \`type: "${knownType}"\` oppure ometti \`type\`.`,
    };
  }

  const resolvedId =
    hintEntry?.source === "riga" && hintEntry.catalogId && hintEntry.rowId === options.id
      ? hintEntry.catalogId
      : options.id;
  const resolvedType = options.explicitType ?? knownType ?? undefined;

  const body: Record<string, unknown> = { id: resolvedId };
  if (resolvedType) body.type = resolvedType;
  if (options.profileId) body.profileId = options.profileId;

  let tentativi = 0;
  let payload: Record<string, unknown> | null = null;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    tentativi = attempt;
    try {
      payload = asRecord(
        await yaca.requestForInstance(instanceId, "/api/configurazione/anteprima", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isTransientPreviewError(err)) {
        continue;
      }
      break;
    }
  }

  if (lastErr !== null) {
    const errCode = lastErr instanceof YacaApiError ? lastErr.code : "anteprima_errore";
    const errMsg =
      lastErr instanceof Error ? lastErr.message : "Errore nella generazione dell'anteprima.";
    const httpStatus =
      lastErr instanceof YacaApiError ? lastErr.httpStatus ?? lastErr.status : undefined;
    const isTypeErr = isTypeRelatedPreviewError(errCode, errMsg);
    const suggestedHint = isTypeErr
      ? knownType
        ? `Usa \`type: "${knownType}"\`.`
        : "Specifica esplicitamente `type: \"movie\"` oppure `type: \"series\"`."
      : undefined;
    return {
      ok: false,
      id: options.id,
      ...(nome ? { nome } : {}),
      tentativi,
      code: errCode,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      message: errMsg,
      ...(suggestedHint ? { hint: suggestedHint } : {}),
    };
  }

  const safePayload = payload ?? {};
  if (safePayload.error || safePayload.errore) {
    const errObj = asRecord(safePayload.error ?? safePayload.errore);
    const code = asString(errObj.code) ?? "anteprima_errore";
    const message =
      asString(errObj.message) ??
      asString(safePayload.error) ??
      asString(safePayload.errore) ??
      "Errore nella generazione dell'anteprima.";
    const suggestedHint = isTypeRelatedPreviewError(code, message)
      ? knownType
        ? `Usa \`type: "${knownType}"\`.`
        : "Specifica esplicitamente `type: \"movie\"` oppure `type: \"series\"`."
      : undefined;
    return {
      ok: false,
      id: options.id,
      ...(nome ? { nome } : {}),
      tentativi,
      code,
      message,
      ...(suggestedHint ? { hint: suggestedHint } : {}),
    };
  }

  const rawCards = Array.isArray(safePayload.cards)
    ? safePayload.cards
    : Array.isArray(safePayload.items)
      ? safePayload.items
      : [];
  const total = typeof safePayload.total === "number" ? safePayload.total : rawCards.length;

  if (rawCards.length === 0 && total === 0 && !diagnosiHasCandidates(safePayload.diagnosi)) {
    const typeHint = knownType
      ? `Verifica con \`type: "${knownType}"\` o controlla l'id in \`cataloghi\`/\`righe\`.`
      : `Se il tipo non è deducibile, riprova passando \`type: "movie"\` oppure \`type: "series"\`.`;
    return {
      ok: false,
      id: options.id,
      ...(nome ? { nome } : {}),
      tentativi,
      code: "non_trovato",
      httpStatus: 404,
      message: resolvedType
        ? `Catalogo o id non trovato (o type "${resolvedType}" incoerente) per "${options.id}": YACA ha restituito 0 card senza candidati.`
        : `Catalogo o id non trovato (o \`type\` non deducibile) per "${options.id}": specifica \`type: "movie"\` o \`type: "series"\`.`,
      hint: typeHint,
    };
  }

  const cards = rawCards.slice(0, MAX_PREVIEW_CARDS).map(compactPreviewCard);
  const payloadType = normalizeFilmMedium(safePayload.type) ?? resolvedType;

  return {
    ok: true,
    id: options.id,
    nome: asString(safePayload.name) ?? nome,
    ...(payloadType ? { type: payloadType } : {}),
    ...(safePayload.spenta === true ? { spenta: true } : {}),
    ...(safePayload.diagnosi !== undefined ? { diagnosi: safePayload.diagnosi } : {}),
    total,
    troncato: rawCards.length > MAX_PREVIEW_CARDS,
    cards,
    tentativi,
  };
}

/**
 * Calcola le metriche sintetiche di qualità di un catalogo a partire dalle card
 * dell'anteprima (nessun URL, poster o token negli esempi).
 */
export function calcolaMetricheQualitaCatalogo(
  cards: readonly CompactPreviewCard[],
  campione: number,
  liveRowCardIds?: ReadonlySet<string>,
): {
  votoMedio: number | null;
  quotaSotto7: number | null;
  quotaAnime: number | null;
  esempi: Array<{ titolo: string; anno: string; voto: number | null }>;
  sovrapposizioneConRighe?: number;
} {
  const sample = cards.slice(0, Math.max(1, campione));
  const voti = sample
    .map((c) => c.voto)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  const votoMedio =
    voti.length > 0 ? round2(voti.reduce((acc, v) => acc + v, 0) / voti.length) : null;
  const quotaSotto7 =
    voti.length > 0 ? round2(voti.filter((v) => v < 7).length / voti.length) : null;
  const quotaAnime =
    sample.length > 0
      ? round2(sample.filter((c) => c.anime === true).length / sample.length)
      : null;
  const esempi = sample.slice(0, MAX_EVALUATE_EXAMPLES).map((c) => ({
    titolo: c.titolo,
    anno: c.anno,
    voto: typeof c.voto === "number" && Number.isFinite(c.voto) && c.voto > 0 ? c.voto : null,
  }));
  const overlap =
    liveRowCardIds && liveRowCardIds.size > 0
      ? sample.filter((c) => c.id && liveRowCardIds.has(c.id)).length
      : undefined;

  return {
    votoMedio,
    quotaSotto7,
    quotaAnime,
    esempi,
    ...(overlap !== undefined ? { sovrapposizioneConRighe: overlap } : {}),
  };
}

function diagnosiHasCandidates(diagnosi: unknown): boolean {
  const rec = asRecord(diagnosi);
  return typeof rec.candidati === "number" && Number.isFinite(rec.candidati) && rec.candidati > 0;
}

async function fetchLiveRows(
  yaca: YacaClient,
  instanceId: string,
  profileId: string | undefined,
): Promise<Array<Record<string, unknown>>> {
  const qs = buildQuery({ profileId });
  const payload = asRecord(
    await yaca.requestForInstance(instanceId, `/api/agent/v1/rows${qs}`, {
      method: "GET",
    }),
  );
  return Array.isArray(payload.righe)
    ? payload.righe.map((entry) => asRecord(entry))
    : [];
}

export const CERCA_MEDIUM_NON_DEDUCIBILE_NOTA =
  "medium non deducibile: usa dettaglio_titolo o cerca con medium";

export interface NormalizedSearchResult {
  chiave?: string;
  tmdbId: number;
  medium: "movie" | "series" | null;
  titolo: string;
  anno?: string;
  poster?: string;
  voto?: number;
  nota?: string;
}

function parseSearchMedium(raw: unknown): "movie" | "series" | null {
  if (raw === "movie") return "movie";
  if (raw === "series" || raw === "tv") return "series";
  return null;
}

/**
 * Normalizza i due formati restituiti oggi da YACA (`/api/ricerca`):
 * - tipizzato: `{ id: "tmdb:550", type: "movie", name, releaseInfo, poster }`
 * - numerico/senza type: `{ id: 85720, name, vote_average }`
 * Restituisce sempre `tmdbId` numerico (mai `id` nudo) e `medium` esplicito oppure `null`
 * con `nota` che invita a confermare il medium.
 */
export function normalizeSearchResult(raw: unknown): NormalizedSearchResult | null {
  const item = asRecord(raw);
  const fromChiave = parseChiaveSeme(item.chiave);
  const fromTypedId = parseChiaveSeme(item.id);

  let tmdbId: number | null = fromChiave?.tmdbId ?? fromTypedId?.tmdbId ?? null;
  if (tmdbId === null) {
    if (
      typeof item.tmdbId === "number" &&
      Number.isSafeInteger(item.tmdbId) &&
      item.tmdbId > 0
    ) {
      tmdbId = item.tmdbId;
    } else if (
      typeof item.id === "number" &&
      Number.isSafeInteger(item.id) &&
      item.id > 0
    ) {
      tmdbId = item.id;
    } else if (typeof item.id === "string") {
      const trimmed = item.id.trim();
      const match = trimmed.match(/^(?:tmdb:)?([1-9]\d*)$/);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isSafeInteger(parsed) && parsed > 0) {
          tmdbId = parsed;
        }
      }
    }
  }
  if (tmdbId === null) return null;

  // Una chiave tipizzata (`movie:<id>` / `tv:<id>`) ha la precedenza sul campo `type`.
  const medium: "movie" | "series" | null =
    fromChiave?.medium ??
    fromTypedId?.medium ??
    parseSearchMedium(item.medium) ??
    parseSearchMedium(item.type) ??
    parseSearchMedium(item.media_type) ??
    parseSearchMedium(item.media);

  const titolo =
    asString(item.titolo) ??
    asString(item.title) ??
    asString(item.name) ??
    `TMDB ${tmdbId}`;

  const rawAnno =
    item.anno ?? item.year ?? item.releaseInfo ?? item.release_date ?? item.first_air_date;
  const anno =
    typeof rawAnno === "string"
      ? rawAnno.trim().slice(0, 4) || undefined
      : typeof rawAnno === "number" && Number.isFinite(rawAnno)
        ? String(Math.trunc(rawAnno))
        : undefined;

  const poster = asString(item.poster) ?? undefined;

  const rawVoto = item.voto ?? item.vote_average;
  const voto =
    typeof rawVoto === "number" && Number.isFinite(rawVoto) ? rawVoto : undefined;

  return {
    ...(medium ? { chiave: chiaveSeme(medium, tmdbId) } : {}),
    tmdbId,
    medium,
    titolo,
    ...(anno ? { anno } : {}),
    ...(poster ? { poster } : {}),
    ...(voto !== undefined ? { voto } : {}),
    ...(medium === null ? { nota: CERCA_MEDIUM_NON_DEDUCIBILE_NOTA } : {}),
  };
}

function compactExploreEntry(entry: YacaExploreEntry) {
  return {
    id: entry.id,
    nome: entry.nome,
    ...(entry.descrizione ? { descrizione: entry.descrizione } : {}),
    tipo: entry.tipo,
    media: entry.media,
    stremioType: entry.stremioType,
    fonte: entry.fonte,
    attivo: entry.attivo,
    ordine: entry.ordine,
    ...(entry.nomeFonte ? { nomeFonte: entry.nomeFonte } : {}),
    ...(entry.confidenza !== undefined && entry.confidenza !== null
      ? { confidenza: entry.confidenza }
      : {}),
  };
}

function compactLibraryItem(raw: unknown) {
  const item = asRecord(raw);
  const itemId = asString(item.itemId) ?? asString(item._id) ?? "";
  const rawItemId = asString(item.rawItemId);
  const titolo = asString(item.name) ?? asString(item.titolo) ?? "";
  const tipo = asString(item.type) ?? asString(item.tipo) ?? "";
  const medium = asString(item.medium);
  const fonte = asString(item.fonte);
  const rawYear = item.year ?? item.anno;
  const anno =
    typeof rawYear === "string"
      ? rawYear.trim().slice(0, 4) || null
      : typeof rawYear === "number" && Number.isFinite(rawYear)
        ? String(rawYear)
        : null;
  const timesWatched =
    typeof item.timesWatched === "number" && Number.isFinite(item.timesWatched)
      ? item.timesWatched
      : 0;
  const visto = item.flaggedWatched === true || timesWatched > 0;
  const stato = item.removed === true ? "rimosso" : visto ? "visto" : "in_watchlist";
  const tmdbId =
    typeof item.tmdbId === "number" && Number.isFinite(item.tmdbId)
      ? item.tmdbId
      : undefined;
  const rating =
    typeof item.rating === "number" && Number.isFinite(item.rating)
      ? item.rating
      : undefined;

  let risoluzione: { ok: boolean; motivo?: string; override?: boolean } | undefined;
  if (item.risoluzione && typeof item.risoluzione === "object") {
    const ris = asRecord(item.risoluzione);
    if (typeof ris.ok === "boolean") {
      const motivo = asString(ris.motivo);
      risoluzione = {
        ok: ris.ok,
        ...(motivo ? { motivo } : {}),
        ...(typeof ris.override === "boolean" ? { override: ris.override } : {}),
      };
    }
  }

  let override: { da: string; a: string; motivo: string | null; il: string | null } | undefined;
  if (item.override && typeof item.override === "object") {
    const ov = asRecord(item.override);
    const da = asString(ov.da);
    const a = asString(ov.a);
    if (da && a) {
      override = {
        da,
        a,
        motivo: asString(ov.motivo) ?? null,
        il: asString(ov.il) ?? null,
      };
    }
  }

  return {
    itemId,
    ...(rawItemId ? { rawItemId } : {}),
    titolo,
    tipo,
    ...(medium ? { medium } : {}),
    ...(fonte ? { fonte } : {}),
    anno,
    stato,
    visto,
    ...(tmdbId !== undefined ? { tmdbId } : {}),
    ...(rating !== undefined ? { rating } : {}),
    ...(risoluzione ? { risoluzione } : {}),
    ...(override ? { override } : {}),
  };
}

/** Dati uniformi dei tool quando un tmdbId è ambiguo tra film e serie. */
function mediumAmbiguoData(err: MediumAmbiguoError) {
  return {
    status: "error" as const,
    code: MEDIUM_AMBIGUO_CODE,
    tmdbId: err.tmdbId,
    message: err.message,
    hint: "Passa il medium esplicito (movie oppure series) per questo titolo e riprova: senza medium il plugin non indovina.",
  };
}

/** Risposta testuale dei tool (fuori da `runCall`) quando un tmdbId è ambiguo. */
function mediumAmbiguoResult(err: MediumAmbiguoError) {
  return textResult(mediumAmbiguoData(err));
}

/**
 * Normalizza il bersaglio di un segnale: `tmdbId` intero oppure chiave tipizzata
 * (`"tv:1420"`), con eventuale `medium` esplicito che deve concordare col prefisso.
 *
 * Perché: YACA dal contratto medium-esplicito accetta entrambi e li considera
 * autoritativi; mandargli la chiave evita che un 1420 nudo finisca sulla serie sbagliata.
 */
function parseSegnaleSeme(
  rawTmdbId: unknown,
  rawMedium: unknown,
): { ok: true; tmdbId: number; medium: FilmMedium | null } | { ok: false; message: string } {
  let tmdbId: number | null = null;
  let keyMedium: FilmMedium | null = null;
  if (typeof rawTmdbId === "string") {
    const parsed = parseChiaveSeme(rawTmdbId);
    if (!parsed) {
      return { ok: false, message: `Chiave del seme non valida: "${rawTmdbId}". Usa movie:<id> oppure tv:<id>.` };
    }
    tmdbId = parsed.tmdbId;
    keyMedium = parsed.medium;
  } else if (
    typeof rawTmdbId === "number" &&
    Number.isSafeInteger(rawTmdbId) &&
    rawTmdbId > 0
  ) {
    tmdbId = rawTmdbId;
  }
  if (tmdbId === null) {
    return { ok: false, message: `Seme non valido: ${String(rawTmdbId)}.` };
  }

  let explicit: FilmMedium | null = null;
  if (rawMedium !== undefined && rawMedium !== null) {
    explicit = normalizeFilmMedium(rawMedium);
    if (!explicit) {
      return { ok: false, message: "Medium non valido: usa movie oppure series." };
    }
  }
  if (explicit && keyMedium && explicit !== keyMedium) {
    return {
      ok: false,
      message: `Il medium "${explicit}" non concorda con la chiave "${String(rawTmdbId)}".`,
    };
  }
  return { ok: true, tmdbId, medium: explicit ?? keyMedium };
}

/**
 * Risolve in modo fail-closed la chiave canonica (`movie:<id>` | `tv:<id>`) per
 * `segna_gusto` e `togli_gusto`.
 *
 * Perché fail-closed: YACA interpreta un `tmdbId` numerico nudo come film (l'incidente
 * *New Girl* → *Breakfast on Pluto*). Senza chiave né medium si tenta la verifica tramite
 * `resolveTitleMedium`; se il titolo esiste su entrambi i medium, manca o la verifica non
 * è possibile, si rifiuta con `medium_ambiguo` invece di scrivere o cancellare il titolo
 * sbagliato. Gli errori di configurazione/auth risalgono tali e quali così l'utente sa
 * che va collegato o ricollegato l'account.
 */
async function resolveSegnaleChiave(
  detail: FilmDetailService,
  instanceId: string,
  rawTmdbId: unknown,
  rawMedium: unknown,
): Promise<
  | { ok: true; chiave: string; medium: FilmMedium; tmdbId: number }
  | { ok: false; error: Record<string, unknown> }
> {
  const parsed = parseSegnaleSeme(rawTmdbId, rawMedium);
  if (!parsed.ok) {
    return {
      ok: false,
      error: {
        status: "error",
        code: "richiesta_non_valida",
        message: parsed.message,
      },
    };
  }
  const { tmdbId } = parsed;
  let medium = parsed.medium;

  if (!medium) {
    try {
      const resolved = await resolveTitleMedium(detail, instanceId, tmdbId, {});
      medium = resolved.medium;
    } catch (err) {
      if (err instanceof MediumAmbiguoError) {
        return { ok: false, error: mediumAmbiguoData(err) };
      }
      if (
        err instanceof YacaApiError &&
        (err.kind === "secret_missing" || err.kind === "auth")
      ) {
        throw err;
      }
      return {
        ok: false,
        error: {
          status: "error",
          code: MEDIUM_AMBIGUO_CODE,
          tmdbId,
          message: `Impossibile verificare se il titolo ${tmdbId} è un film o una serie: specifica il medium.`,
          hint: "Passa la chiave tipizzata (movie:<id> o tv:<id>) oppure il campo medium (movie o series) e riprova: senza medium il plugin non invia il segnale.",
        },
      };
    }
  }

  return { ok: true, chiave: chiaveSeme(medium, tmdbId), medium, tmdbId };
}

/**
 * Normalizza e valida la lista `titoli` di un catalogo manuale in sole chiavi canoniche
 * (`movie:<id>` | `tv:<id>`).
 *
 * Perché: YACA rifiuta i numeri nudi (`400`) sui cataloghi manuali perché TMDB condivide
 * gli id fra film e serie (es. 1420). Riusa `resolveSegnaleChiave`: una chiave o un
 * `{ tmdbId, medium }` passa subito senza chiamate extra; un numero nudo ambiguo o non
 * verificabile si ferma con `medium_ambiguo` senza mai inoltrare un numero nudo a YACA.
 */
async function resolveManualCatalogTitoli(
  detail: FilmDetailService,
  instanceId: string,
  rawTitoli: readonly (string | number | { tmdbId: number; medium?: FilmMedium })[],
): Promise<
  | { ok: true; titoli: string[] }
  | { ok: false; error: Record<string, unknown> }
> {
  if (rawTitoli.length === 0) {
    return {
      ok: false,
      error: {
        status: "error",
        code: "richiesta_non_valida",
        message: "La lista `titoli` non può essere vuota.",
      },
    };
  }
  if (rawTitoli.length > MAX_MANUAL_CATALOG_TITLES) {
    return {
      ok: false,
      error: {
        status: "error",
        code: "richiesta_non_valida",
        message: `La lista \`titoli\` supera il limite di ${MAX_MANUAL_CATALOG_TITLES} titoli.`,
      },
    };
  }

  const titoli: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawTitoli) {
    let rawId: unknown;
    let rawMedium: unknown;
    if (typeof entry === "object" && entry !== null) {
      rawId = entry.tmdbId;
      rawMedium = entry.medium;
    } else {
      rawId = entry;
      rawMedium = undefined;
    }

    const resolved = await resolveSegnaleChiave(detail, instanceId, rawId, rawMedium);
    if (!resolved.ok) return resolved;

    if (seen.has(resolved.chiave)) {
      return {
        ok: false,
        error: {
          status: "error",
          code: "richiesta_non_valida",
          message: `Titolo duplicato nel catalogo manuale: ${resolved.chiave}.`,
        },
      };
    }
    seen.add(resolved.chiave);
    titoli.push(resolved.chiave);
  }
  return { ok: true, titoli };
}

/**
 * Legge la scheda del titolo per la card dei voti (`film.voti`): usa il medium esplicito
 * se c'è, altrimenti verifica il titolo del seme contro i due medium. Un titolo ambiguo
 * lancia `MediumAmbiguoError`; gli altri errori degradano sul titolo del seme (nessun
 * poster/anno sbagliato) perché il voto resta possibile anche senza scheda.
 */
async function resolveVoteCardTitle(
  detail: FilmDetailService,
  instanceId: string,
  args: { tmdbId: number; seedTitle: string | null; medium?: FilmMedium | null },
): Promise<{
  tmdbId: number;
  medium: FilmMedium | null;
  titolo: string;
  anno: string | null;
  poster: string | null;
}> {
  const fallbackTitle = args.seedTitle ?? `TMDB ${args.tmdbId}`;
  try {
    const resolved = await resolveTitleMedium(detail, instanceId, args.tmdbId, {
      medium: args.medium ?? null,
      expectedTitle: args.seedTitle,
    });
    return {
      tmdbId: args.tmdbId,
      medium: resolved.medium,
      titolo: resolved.detail?.titolo || fallbackTitle,
      anno: resolved.detail?.anno ?? null,
      poster: resolved.detail?.poster ?? null,
    };
  } catch (err) {
    if (err instanceof MediumAmbiguoError) throw err;
    return {
      tmdbId: args.tmdbId,
      medium: args.medium ?? null,
      titolo: fallbackTitle,
      anno: null,
      poster: null,
    };
  }
}

async function compileAfterCatalogChange(
  yaca: YacaClient,
  instanceId: string,
  profileId: string | undefined,
  catalogo: Record<string, unknown>,
  options: {
    compila?: boolean;
    completo?: boolean;
    retryDelaysMs: readonly number[];
  },
) {
  const completo = options.completo === true;
  const catalogOut = completo ? catalogo : compactCatalogSummary(catalogo);

  if (options.compila === false) {
    return {
      status: "ok" as const,
      esito: "ok" as const,
      catalogo: catalogOut,
      compilazione: {
        esito: "saltata" as const,
        nota: "Compilazione automatica saltata (`compila: false`). Esegui `compila` quando hai finito le modifiche.",
      },
    };
  }

  // Attivazione e ordine dei cataloghi modificano lo strato manuale del profilo (non la cura):
  // senza `POST /compile` le righe correnti e la Home resterebbero alla versione precedente.
  const compileBody = profileId ? { profileId } : undefined;
  const compiled = await compileWithRetry(
    () => yaca.compileForInstance(instanceId, compileBody),
    options.retryDelaysMs,
  );

  if (!compiled.ok) {
    const attemptNote =
      compiled.tentativi > 1 ? ` dopo ${compiled.tentativi} tentativi` : "";
    return {
      status: "partial" as const,
      esito: "errore" as const,
      tentativi: compiled.tentativi,
      message: `Catalogo aggiornato, compilazione fallita${attemptNote}: la home precedente resta online.`,
      catalogo: catalogOut,
      compilazione: {
        esito: "errore" as const,
        tentativi: compiled.tentativi,
        ...toErrorInfo(compiled.error),
      },
    };
  }

  const compilePayload = compiled.payload;
  if (completo) {
    return {
      status: "ok" as const,
      ...(compilePayload.versioni !== undefined
        ? { versioni: compilePayload.versioni }
        : {}),
      tentativi: compiled.tentativi,
      catalogo,
      compilazione: {
        esito: "ok" as const,
        tentativi: compiled.tentativi,
        ...compactCompileResponse(compilePayload),
      },
    };
  }

  const rawRows = Array.isArray(compilePayload.righe) ? compilePayload.righe : [];
  const segnaliDopo = extractSegnaliDopo(compilePayload);
  return {
    status: "ok" as const,
    esito: "ok" as const,
    ...optionalVersioni(compilePayload.versioni),
    creataIl: compilePayload.creataIl ?? null,
    durataMs: compilePayload.durataMs ?? null,
    ...(segnaliDopo !== undefined ? { segnaliDopo } : {}),
    tentativi: compiled.tentativi,
    catalogo: catalogOut,
    totaleRighe: rawRows.length,
    troncato: rawRows.length > MAX_ROWS,
    righe: rawRows.slice(0, MAX_ROWS).map(compactRowDelta),
    compilazione: {
      esito: "ok" as const,
      durataMs: compilePayload.durataMs ?? null,
      totaleRighe: rawRows.length,
      tentativi: compiled.tentativi,
    },
  };
}

/**
 * Crea i tool di lettura (ticket 03) e scrittura (ticket 04) verso YACA per l'agente `yaca`.
 */
/**
 * Riepilogo compatto di `risoluzioniSospette` per `stato`: evita di duplicare
 * l'elenco completo (es. 67 flag di provenienza) nel payload di orientamento.
 * Se YACA v8 §8 espone `gravita`/`richiedeIntervento`, conta gli errori reali e
 * li privilegia negli esempi; altrimenti ripiega sul conteggio per motivo.
 */
function summarizeLibreriaSospette(sospette: YacaRisoluzioneSospetta[]) {
  const perMotivo: Record<string, number> = {};
  const hasSeverity = sospette.some(
    (s) => s.gravita !== undefined || s.richiedeIntervento !== undefined,
  );
  const erroriList: YacaRisoluzioneSospetta[] = [];

  for (const s of sospette) {
    const motivo = s.motivo ?? "sconosciuto";
    perMotivo[motivo] = (perMotivo[motivo] ?? 0) + 1;
    if (
      s.richiedeIntervento === true ||
      (typeof s.gravita === "string" && s.gravita.toLowerCase() === "errore")
    ) {
      erroriList.push(s);
    }
  }

  // Se ci sono errori reali li mostriamo per primi; altrimenti i primi 3 sospetti.
  const picked = (erroriList.length > 0 ? erroriList : sospette).slice(
    0,
    MAX_STATE_SUSPICIOUS_LIBRARY_EXAMPLES,
  );
  const esempi = picked.map((s) => ({
    itemId: s.itemId,
    ...(s.rawItemId ? { rawItemId: s.rawItemId } : {}),
    titolo: s.titolo,
    motivo: s.motivo,
    ...(s.chiaveSuggerita ? { chiaveSuggerita: s.chiaveSuggerita } : {}),
    ...(typeof s.ignorato === "boolean" ? { ignorato: s.ignorato } : {}),
    ...(s.gravita ? { gravita: s.gravita } : {}),
    ...(typeof s.richiedeIntervento === "boolean"
      ? { richiedeIntervento: s.richiedeIntervento }
      : {}),
  }));

  return {
    totale: sospette.length,
    ...(hasSeverity ? { errori: erroriList.length } : {}),
    perMotivo,
    esempi,
  };
}

/**
 * Costruisce il registro completo dei 58 comandi YACA (nomi storici, schemi, descrizioni e handler).
 * In produzione viene incapsulato nell'unico tool `yaca` restituito da `createTools`.
 */
export function createYacaCommands(
  ctx: ToolContext,
  deps: FilmToolsDeps,
): CustomToolDefinition[] {
  const { yaca } = deps;
  const detail = deps.detail ?? createFilmDetailService({ yaca });
  const compileRetryDelaysMs =
    deps.compileRetryDelaysMs ?? DEFAULT_COMPILE_RETRY_DELAYS_MS;

  const runCall = async (
    handler: (instanceId: string) => Promise<unknown>,
  ) => {
    const instanceId = ctx.instanceId;
    if (!instanceId) return missingInstanceResult();
    try {
      const data = await handler(instanceId);
      return textResult(data);
    } catch (err) {
      return errorResult(err);
    }
  };

  /** Helper unico per aprire una proposta HITL nel Core ed emettere l'evento SSE se nuova. */
  const proposeFilmAction = (
    actionType: string,
    payload: unknown,
    dedupeKey: string | null,
  ) => {
    const result = proposePendingAction(
      {
        userId: ctx.userId,
        instanceId: ctx.chatInstanceId ?? null,
        proposedBy: ctx.authorId ?? ctx.userId,
        appId: ctx.appId,
        chatId: ctx.chatId,
        turnId: ctx.turnId,
        actionType,
        payload,
        dedupeKey,
      },
      { database: deps.database },
    );
    if (!result.deduplicated) {
      ctx.emitHitlProposed(result.action);
    }
    return result;
  };

  return [
    {
      name: "stato",
      label: FILM_TOOL_LABELS.stato!,
      description:
        "Legge lo stato compatto del profilo attivo (o di `profileId`): profilo (id, nome, tipo, attivo), conteggi dei semi, `ignorati` (lista di `{ chiave, titolo, motivo, il }`, max 20 con `ignoratiTotale`), `libreriaSospette` (`{ totale, errori?, perMotivo, esempi }` con al massimo 3 esempi compatti e conteggio per motivo, senza duplicare `risoluzioniSospette`; per il dettaglio completo usa `libreria` o `libreria_stremio`), elenco sintetico delle righe con conteggio semi e stato, versione della cura, esito dell'ultima compilazione, `segnaliDopo`, versioni del grafo, `documenti` (`{ slug, file: [{ path, kind? }], totale, troncato }`: elenco ricorsivo dei file sotto `persone/<slug>/`, max 20, solo path/esistenza e mai contenuto), `coldStart` (`{ profiloVuoto, semi, votiEspliciti, righe, haGusti, haScelte, documentiMancanti }`: rilevamento deterministico senza chiamate extra; `votiEspliciti` conta solo loved/liked/negative, `documentiMancanti` è true se almeno uno tra `gusti.md` e `scelte.md` manca o è vuoto) e `voti` (`vistiSenzaVoto`, `saltati` ed `esempi`, esclusi i titoli già in un post voti aperto, saltati o ignorati).",
      parameters: StateParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof StateParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const qs = buildQuery({ profileId });
          // Avvia `/state` e `/seeds` in parallelo: sono indipendenti e riduce la latenza
          // complessiva di `stato`. Il fallimento di `/seeds` resta best-effort.
          const [stateRaw, seedsRaw] = await Promise.all([
            yaca.requestForInstance(instanceId, `/api/agent/v1/state${qs}`, {
              method: "GET",
            }),
            yaca
              .requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
                method: "GET",
              })
              .catch(() => null),
          ]);
          const statePayload = asRecord(stateRaw);
          const profileName = asString(asRecord(statePayload.profilo).nome);
          const resolvedWorkspaceDir = profileName
            ? (deps.workspaceDir ?? workspaceDirFor(instanceId))
            : undefined;
          const documenti =
            profileName && resolvedWorkspaceDir
              ? resolveProfileDocuments(resolvedWorkspaceDir, profileName)
              : undefined;
          const coldStart = resolveColdStartSummary(
            statePayload,
            resolvedWorkspaceDir,
            documenti?.slug,
          );

          // Conteggio dei titoli visti senza voto con la stessa logica di `proponi_voti`.
          let voti: { vistiSenzaVoto: number; saltati: number; esempi: string[] } | undefined;
          let ignoratiFromSeeds: YacaIgnorato[] | undefined;
          if (seedsRaw !== null) {
            try {
              const seedsPayload = asRecord(seedsRaw);
              if (Array.isArray(seedsPayload.ignorati)) {
                ignoratiFromSeeds = normalizeYacaIgnorati(seedsPayload.ignorati);
              }
              if (Array.isArray(seedsPayload.semi)) {
                const { seeds, skippedCount } = collectUnvotedWatchedSeeds(seedsPayload.semi, {
                  profileId,
                  ctx,
                  database: deps.database,
                  ignorati: ignoratiFromSeeds ?? statePayload.ignorati,
                  ignoraSaltati: true,
                });
                voti = {
                  vistiSenzaVoto: seeds.length,
                  saltati: skippedCount,
                  esempi: seeds
                    .slice(0, MAX_VOTE_EXAMPLES)
                    .map((seed) => seed.titolo ?? seed.chiave ?? String(seed.tmdbId)),
                };
              }
            } catch {
              // Nessun blocco su `stato` se l'elaborazione dei semi fallisce.
            }
          }

          const allIgnorati = Array.isArray(statePayload.ignorati)
            ? normalizeYacaIgnorati(statePayload.ignorati)
            : (ignoratiFromSeeds ?? []);
          const ignorati = allIgnorati.slice(0, MAX_IGNORATI);
          const allSospette = normalizeYacaRisoluzioniSospette(
            statePayload.risoluzioniSospette,
          );
          const libreriaSospette = summarizeLibreriaSospette(allSospette);
          // Esclude l'elenco completo `risoluzioniSospette` da `stato`: resta in `libreria`/`libreria_stremio`.
          const { risoluzioniSospette: _risoluzioniSospette, ...stateRest } = statePayload;

          return {
            ...stateRest,
            ignorati,
            ignoratiTotale: allIgnorati.length,
            ...(allIgnorati.length > MAX_IGNORATI ? { ignoratiTroncato: true } : {}),
            libreriaSospette,
            coldStart,
            ...(documenti ? { documenti } : {}),
            ...(voti ? { voti } : {}),
          };
        });
      },
    },

    {
      name: "semi",
      label: FILM_TOOL_LABELS.semi!,
      description:
        `Legge i semi del profilo attivo (titoli visti, amati, piaciuti o in libreria): per ogni titolo restituisce \`tmdbId\`, \`medium\` (movie|series), \`chiave\` (chiave canonica tipizzata \`movie:<id>\` | \`tv:<id>\`, da usare in \`segna_gusto\`, \`togli_gusto\` e nelle operazioni della cura), \`titolo\`, \`tipo\` (loved|liked|watched|library), \`peso\`, \`sorgente\` (agent|stremio|manuale) e \`at\`. Supporta paginazione con \`offset\` (default 0) e \`limit\` (default ${DEFAULT_SEEDS_LIMIT}, max ${MAX_SEEDS_LIMIT}) e restituisce \`totale\`, \`offset\`, \`limit\` e \`troncato\`.`,
      parameters: SeedsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof SeedsParamsSchema>) {
        return runCall(async (instanceId) => {
          const offset = clampInt(params.offset, 0, 0, Number.MAX_SAFE_INTEGER);
          const limit = clampInt(params.limit, DEFAULT_SEEDS_LIMIT, 1, MAX_SEEDS_LIMIT);
          const qs = buildQuery({ profileId: params.profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
              method: "GET",
            }),
          );
          // Normalizza i semi portando `medium` e `chiave` (YACA li manda su ogni seme dal
          // contratto medium-esplicito): senza, l'agente non sa distinguere 1420 film da 1420 serie.
          // Esclude inoltre eventuali chiavi presenti in `ignorati` (difesa in profondità).
          const ignorati = normalizeYacaIgnorati(payload.ignorati);
          const seeds = filterIgnoredSeeds(normalizeYacaSeeds(payload.semi), ignorati);
          const page = seeds.slice(offset, offset + limit);
          return {
            ...optionalVersioni(payload.versioni),
            totale: seeds.length,
            offset,
            limit,
            troncato: offset + page.length < seeds.length,
            semi: page,
            ...(ignorati.length > 0 ? { ignorati } : {}),
          };
        });
      },
    },

    {
      name: "righe",
      label: FILM_TOOL_LABELS.righe!,
      description:
        `Legge le righe correnti della home con i titoli dentro: \`rowId\`, \`nome\`, \`ordine\`, \`origine\` (motore|agente), \`stato\` (accesa|spenta), \`medium\`, \`anteprimabile\` (quando esposto da YACA v5), \`nascosta\` (quando presente, con \`incluseNascoste: true\`), \`semi\` (tmdbId), \`semiChiavi\` (chiavi canoniche allineate a \`semi\`: \`movie:<id>\` | \`tv:<id>\`, da passare a \`modifica_cura\` e \`scrivi_cura\`), \`totaleTitoli\`, \`titoliTroncati\` e i \`titoli\`. Di default esclude le righe nascoste: passa \`incluseNascoste: true\` (\`?nascoste=1\`) per vederle (compaiono con \`nascosta: true\` e \`stato: "spenta"\`; per ripristinarle usa \`modifica_cura\` con \`nascondiRiga { rowId, nascosto: false }\`). Usa \`titoliMax\` (default ${MAX_TITLES_PER_ROW}, max ${MAX_TITLES_LIMIT}; 0 = solo nomi e conteggi; alias retrocompatibile \`maxTitoliPerRiga\`). Con \`dettagliSemi: true\` (o \`dettagli: true\`) passa \`?dettagli=1\` a YACA: quando YACA fornisce \`titoliDettagli\`/\`titoliTotale\`, riporta per ogni riga \`titoliTotale\`, \`titoliDettagli\` (compatti, troncati a \`titoliMax\`), \`anime\` (conteggio titoli anime serviti + semi anime) e \`semiDettagli\` (con fallback batch \`POST /api/agent/v1/semi/dettagli\` se \`semiDettagli\` assente).`,
      parameters: RowsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RowsParamsSchema>) {
        return runCall(async (instanceId) => {
          const maxTitoli = clampInt(
            params.titoliMax ?? params.maxTitoliPerRiga,
            MAX_TITLES_PER_ROW,
            0,
            MAX_TITLES_LIMIT,
          );
          const wantDetails = params.dettagliSemi === true || params.dettagli === true;
          const wantHidden = params.incluseNascoste === true;
          const qs = buildQuery({
            profileId: params.profileId,
            ...(wantDetails ? { dettagli: "1" } : {}),
            ...(wantHidden ? { nascoste: "1" } : {}),
          });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/rows${qs}`, {
              method: "GET",
            }),
          );
          const rawRows = Array.isArray(payload.righe) ? payload.righe : [];
          const slicedRows = rawRows.slice(0, MAX_ROWS);

          let fallbackBatchMap = new Map<string, CompactRowSeedDetail>();
          if (wantDetails) {
            const missingKeys: string[] = [];
            for (const entry of slicedRows) {
              const row = asRecord(entry);
              if (Array.isArray(row.semiDettagli)) continue;
              for (const k of normalizzaSemiChiavi(row)) {
                if (k) missingKeys.push(k);
              }
            }
            if (missingKeys.length > 0) {
              try {
                const items = await yaca.getSeedDetailsBatchForInstance(instanceId, missingKeys);
                fallbackBatchMap = new Map(
                  items.map((item) => [
                    item.chiave.toLowerCase(),
                    {
                      chiave: item.chiave,
                      titolo: item.titolo,
                      generi: item.generi,
                      anno: item.anno,
                      anime: item.anime || hasAnimeGenre(item.generi),
                    },
                  ]),
                );
              } catch {
                // Fallback silenzioso: le righe restano leggibili anche senza batch dettagli.
              }
            }
          }

          const righe = slicedRows.map((entry) => {
            const base = compactRow(entry, maxTitoli);
            if (!wantDetails) return base;
            const row = asRecord(entry);
            const fallbackMedium = normalizeFilmMedium(row.medium);
            let semiDettagli: CompactRowSeedDetail[];
            if (Array.isArray(row.semiDettagli)) {
              semiDettagli = row.semiDettagli
                .map((item) => compactRowSeedDetail(item, fallbackMedium))
                .filter((item): item is CompactRowSeedDetail => item !== null);
            } else {
              semiDettagli = base.semiChiavi
                .map((key) => fallbackBatchMap.get(key.toLowerCase()) ?? null)
                .filter((item): item is CompactRowSeedDetail => item !== null);
            }
            const hasTitoliDettagli = Array.isArray(row.titoliDettagli);
            const allTitoliDettagli: CompactRowTitleDetail[] = hasTitoliDettagli
              ? (row.titoliDettagli as unknown[])
                  .map((item) => compactRowTitleDetail(item, fallbackMedium))
                  .filter((item): item is CompactRowTitleDetail => item !== null)
              : [];
            const titoliTotale =
              typeof row.titoliTotale === "number" && Number.isFinite(row.titoliTotale)
                ? row.titoliTotale
                : hasTitoliDettagli
                  ? allTitoliDettagli.length
                  : base.totaleTitoli;
            const animeSemi = semiDettagli.filter((item) => item.anime).length;
            const animeTitoli = allTitoliDettagli.filter((item) => item.anime).length;
            const anime = hasTitoliDettagli ? animeTitoli + animeSemi : animeSemi;
            return {
              ...base,
              anime,
              semiDettagli,
              ...(hasTitoliDettagli
                ? {
                    titoliTotale,
                    titoliDettagli: allTitoliDettagli.slice(0, maxTitoli),
                  }
                : {}),
            };
          });
          return {
            ...optionalVersioni(payload.versioni),
            totaleRighe: rawRows.length,
            troncato: rawRows.length > MAX_ROWS,
            righe,
          };
        });
      },
    },

    {
      name: "cura",
      label: FILM_TOOL_LABELS.cura!,
      description:
        "Legge la cura salvata del profilo: `versione`, `aggiornataIl` e l'elenco delle `operazioni` dichiarate (le 12 op ammesse: rinomina, stato, ordina, aggiungi, togli, nascondi, semi, semiMotore, sposta, unisci, separa, svuota). Usala sempre prima di `scrivi_cura` per conoscere `versione` e righe esistenti.",
      parameters: CureParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CureParamsSchema>) {
        return runCall(async (instanceId) => {
          const qs = buildQuery({ profileId: params.profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/cure${qs}`, {
              method: "GET",
            }),
          );
          return compactCureResponse(payload);
        });
      },
    },

    {
      name: "spiega",
      label: FILM_TOOL_LABELS.spiega!,
      description:
        "Spiega perché un titolo candidato è in una riga (contributi PPR per seme prima delle modulazioni di riga). Richiede `tmdbId` del candidato e almeno uno tra `rowId` (riga corrente) o `semi` (lista di tmdbId). Restituisce `punteggio` e `contributi` ordinati per contributo decrescente.",
      parameters: ExplainParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ExplainParamsSchema>) {
        const hasRowId = typeof params.rowId === "string" && params.rowId.trim().length > 0;
        const hasSemi = Array.isArray(params.semi) && params.semi.length > 0;
        if (!hasRowId && !hasSemi) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `rowId` oppure una lista `semi` non vuota per spiegare il titolo.",
          });
        }

        return runCall(async (instanceId) => {
          const body: Record<string, unknown> = {
            candidato: {
              tmdbId: params.tmdbId,
              ...(params.medium ? { medium: params.medium } : {}),
            },
          };
          if (hasRowId) body.rowId = params.rowId!.trim();
          else if (hasSemi) body.semi = params.semi;
          if (params.profileId?.trim()) body.profileId = params.profileId.trim();

          const payload = asRecord(
            await yaca.explainForInstance(instanceId, body),
          );
          const rawContrib = Array.isArray(payload.contributi) ? payload.contributi : [];
          return {
            ...optionalVersioni(payload.versioni),
            punteggio: payload.punteggio,
            totaleContributi: rawContrib.length,
            troncato: rawContrib.length > MAX_EXPLAIN_CONTRIBUTIONS,
            contributi: rawContrib.slice(0, MAX_EXPLAIN_CONTRIBUTIONS),
            nota: "Contributi PPR per seme prima delle modulazioni di riga (rarità, qualità, gate profilo).",
          };
        });
      },
    },

    {
      name: "vicini",
      label: FILM_TOOL_LABELS.vicini!,
      description:
        "Trova i titoli più simili a un `tmdbId` nella matrice precalcolata del grafo (`k` fino a 100, default 20). Restituisce `titoli` ordinati per affinità con `tmdbId`, `titolo`, `medium` e `punteggio`.",
      parameters: NeighborsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof NeighborsParamsSchema>) {
        return runCall(async (instanceId) => {
          const k = clampInt(params.k, DEFAULT_NEIGHBORS_K, 1, MAX_NEIGHBORS_K);
          const qs = buildQuery({
            tmdbId: params.tmdbId,
            k,
            medium: params.medium,
            profileId: params.profileId,
          });
          const payload = asRecord(
            await yaca.neighborsForInstance(instanceId, qs),
          );
          const rawTitoli = Array.isArray(payload.titoli) ? payload.titoli : [];
          return {
            ...optionalVersioni(payload.versioni),
            totale: rawTitoli.length,
            troncato: rawTitoli.length > k,
            titoli: rawTitoli.slice(0, k),
          };
        });
      },
    },

    {
      name: "cerca",
      label: FILM_TOOL_LABELS.cerca!,
      description:
        "Cerca su YACA per risolvere nomi in titoli tipizzati: `tipo` ∈ titolo | genere | keyword | persona, `q` (testo), `medium` opzionale (`movie` | `series`, inoltrato a YACA e usato anche come filtro locale sui risultati con medium noto) e `limit` (1-50, default 15). Restituisce `tentativi`, `totale`, `troncato`, eventuali `motivi` e `results` normalizzati con `{ chiave?, tmdbId, medium: \"movie\"|\"series\"|null, titolo, anno?, poster?, voto?, nota? }` (mai id numerici nudi). Se `medium` è `null`, usa `dettaglio_titolo` o ripeti `cerca` con `medium` per confermare. Usa timeout 30 s, concorrenza limitata e retry breve su timeout/502/503/504.",
      parameters: SearchParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof SearchParamsSchema>) {
        return runCall(async (instanceId) => {
          const limit = clampInt(params.limit, DEFAULT_SEARCH_LIMIT, 1, MAX_SEARCH_LIMIT);
          // YACA di produzione può restituire ancora risultati misti ignorando `medium`:
          // chiediamo un buffer più ampio prima di filtrare localmente e tagliare a `limit`.
          const upstreamLimit = params.medium
            ? Math.min(MAX_SEARCH_LIMIT, Math.max(limit, 30))
            : limit;
          const qs = buildQuery({
            tipo: params.tipo,
            q: params.q,
            ...(params.medium ? { medium: params.medium } : {}),
            limit: upstreamLimit,
          });
          const { payload: rawPayload, tentativi } = await yaca.searchForInstance(
            instanceId,
            qs,
          );
          const payload = asRecord(rawPayload);
          const rawResults = Array.isArray(payload.results) ? payload.results : [];
          const normalized = rawResults
            .map(normalizeSearchResult)
            .filter((item): item is NormalizedSearchResult => item !== null);
          const filtered = params.medium
            ? normalized.filter(
                (item) => item.medium === null || item.medium === params.medium,
              )
            : normalized;
          return {
            totale: filtered.length,
            troncato: filtered.length > limit,
            tentativi,
            results: filtered.slice(0, limit),
            ...(Array.isArray(payload.motivi) && payload.motivi.length > 0
              ? { motivi: payload.motivi }
              : {}),
          };
        });
      },
    },

    {
      name: "anteprima",
      label: FILM_TOOL_LABELS.anteprima!,
      description:
        "Esegue l'anteprima di una ricerca in sintassi YACA (`prompt` o `testo`), di un catalogo (`id` o `filters`), di più cataloghi in batch (`ids`, max 10 con concorrenza limitata) oppure di una riga corrente (`rowId`, mappato automaticamente su `catalog_id`/`rowId` e `type` della riga). Per `id`/`ids` di cataloghi noti (watchlist, preset, creazioni, suggerimenti o righe) deduce automaticamente `type` da `/api/profilo/cataloghi` e `righe`; se il tipo resta indeducibile l'errore suggerisce il `type`. Normalizza gli id card doppi (`tmdb:tv:<id>`/`tmdb:movie:<id>` → `tv:<id>`/`movie:<id>`). Supporta le righe spente con titoli salvati (YACA v5: restituisce `spenta: true` e card reali con `anime`); restituisce `code: \"riga_spenta\"` se YACA risponde 409 o la riga non è anteprimabile. Restituisce fino a 20 card compatte e la diagnosi.",
      parameters: PreviewParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof PreviewParamsSchema>) {
        const prompt = params.prompt?.trim();
        const testo = params.testo?.trim();
        const rawId = params.id?.trim();
        const rawIds = params.ids;
        const rowId = params.rowId?.trim();
        const profileId = params.profileId?.trim() || undefined;
        const hasFilters = Boolean(params.filters && typeof params.filters === "object");

        if (rawIds && rawIds.length > 0) {
          if (prompt || testo || rawId || rowId || hasFilters) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message:
                "Con `ids` non puoi combinare `id`, `rowId`, `prompt`, `testo` o `filters`.",
            });
          }
          const uniqueIds = [
            ...new Set(rawIds.map((entry) => entry.trim()).filter((entry) => entry.length > 0)),
          ];
          if (uniqueIds.length === 0) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Indica almeno un `id` valido in `ids`.",
            });
          }
          if (uniqueIds.length > MAX_PREVIEW_BATCH_IDS) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: `Massimo ${MAX_PREVIEW_BATCH_IDS} id per chiamata batch.`,
            });
          }
          return runCall(async (instanceId) => {
            const { index } = await loadCatalogPreviewContext(yaca, instanceId, profileId);
            const outcomes = await mapWithConcurrency(
              uniqueIds,
              PREVIEW_BATCH_CONCURRENCY,
              (catalogId) =>
                executeCatalogIdPreview(yaca, instanceId, {
                  id: catalogId,
                  explicitType: params.type,
                  profileId,
                  index,
                }),
            );
            const risultati = outcomes.map((res) =>
              res.ok
                ? {
                    id: res.id,
                    ...(res.nome ? { nome: res.nome } : {}),
                    ...(res.type ? { type: res.type } : {}),
                    ...(res.spenta ? { spenta: true } : {}),
                    ...(res.diagnosi !== undefined ? { diagnosi: res.diagnosi } : {}),
                    total: res.total ?? 0,
                    troncato: res.troncato ?? false,
                    cards: res.cards ?? [],
                    tentativi: res.tentativi,
                  }
                : {
                    id: res.id,
                    ...(res.nome ? { nome: res.nome } : {}),
                    status: "error" as const,
                    code: res.code ?? "anteprima_errore",
                    message: res.message ?? "Errore nella generazione dell'anteprima.",
                    ...(res.hint ? { hint: res.hint } : {}),
                    tentativi: res.tentativi,
                  },
            );
            const ok = outcomes.filter((r) => r.ok).length;
            const maxTentativi = outcomes.reduce((m, r) => Math.max(m, r.tentativi), 1);
            return {
              totale: risultati.length,
              ok,
              errori: risultati.length - ok,
              tentativi: maxTentativi,
              risultati,
            };
          });
        }

        if (!prompt && !testo && !rawId && !rowId && !hasFilters) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica `prompt` (sintassi YACA), `testo`, `id`, `ids`, `rowId` oppure `filters`.",
          });
        }

        return runCall(async (instanceId) => {
          // Percorso rapido per `id` singolo: prova prima YACA direttamente (zero chiamate
          // extra quando l'id funziona subito) e deduce il `type` da Esplora/righe solo se
          // serve evitare «Tipo incoerente» o spiegare un risultato vuoto/ambiguo.
          if (rawId && !rowId && !prompt && !testo && !hasFilters) {
            const directBody: Record<string, unknown> = { id: rawId };
            if (params.type) directBody.type = params.type;
            if (profileId) directBody.profileId = profileId;

            let directPayload: Record<string, unknown> | null = null;
            let directErr: unknown = null;
            try {
              directPayload = asRecord(
                await yaca.requestForInstance(instanceId, "/api/configurazione/anteprima", {
                  method: "POST",
                  body: JSON.stringify(directBody),
                }),
              );
            } catch (err) {
              directErr = err;
            }

            const directErrCode =
              directErr instanceof YacaApiError ? directErr.code : undefined;
            const directErrMsg =
              directErr instanceof Error ? directErr.message : undefined;
            const directPayloadErr =
              directPayload && (directPayload.error || directPayload.errore)
                ? asRecord(directPayload.error ?? directPayload.errore)
                : null;
            const isDirectTypeErr =
              isTypeRelatedPreviewError(directErrCode, directErrMsg) ||
              (directPayloadErr !== null &&
                isTypeRelatedPreviewError(
                  asString(directPayloadErr.code) ?? undefined,
                  asString(directPayloadErr.message) ??
                    asString(directPayload?.error) ??
                    asString(directPayload?.errore) ??
                    undefined,
                ));
            const directCards = directPayload
              ? Array.isArray(directPayload.cards)
                ? directPayload.cards
                : Array.isArray(directPayload.items)
                  ? directPayload.items
                  : []
              : [];
            const directTotal =
              directPayload && typeof directPayload.total === "number"
                ? directPayload.total
                : directCards.length;
            const isDirectEmpty =
              directErr === null &&
              directPayloadErr === null &&
              directCards.length === 0 &&
              directTotal === 0 &&
              !diagnosiHasCandidates(directPayload?.diagnosi);

            if (directErr === null && directPayloadErr === null && !isDirectEmpty) {
              const cards = directCards.slice(0, MAX_PREVIEW_CARDS).map(compactPreviewCard);
              return {
                ...(directPayload!.name !== undefined ? { name: directPayload!.name } : {}),
                ...(directPayload!.type !== undefined ? { type: directPayload!.type } : {}),
                ...(directPayload!.spenta === true ? { spenta: true } : {}),
                ...(directPayload!.diagnosi !== undefined
                  ? { diagnosi: directPayload!.diagnosi }
                  : {}),
                total: directTotal,
                troncato: directCards.length > MAX_PREVIEW_CARDS,
                cards,
              };
            }

            if (isDirectTypeErr || isDirectEmpty) {
              const { index } = await loadCatalogPreviewContext(yaca, instanceId, profileId);
              const hintEntry = index.get(rawId);
              const knownType = hintEntry?.type ?? inferTypeFromCatalogId(rawId);

              // Se l'utente ha passato un `type` sbagliato rispetto al catalogo noto,
              // rispondiamo subito con il suggerimento esplicito del tipo corretto.
              if (params.type && knownType && params.type !== knownType) {
                return {
                  status: "error",
                  code: "type_incoerente",
                  httpStatus: 400,
                  message: `Il \`type\` richiesto ("${params.type}") non coincide con il tipo del catalogo "${rawId}" ("${knownType}").`,
                  hint: `Riprova con \`type: "${knownType}"\` oppure ometti \`type\`.`,
                };
              }

              // Se l'id passato è in realtà un `rowId`, segnaliamo il parametro corretto.
              if (
                hintEntry?.source === "riga" &&
                hintEntry.rowId === rawId &&
                hintEntry.catalogId &&
                hintEntry.catalogId !== rawId
              ) {
                return {
                  status: "error",
                  code: "richiesta_non_valida",
                  httpStatus: 400,
                  message: `"${rawId}" è un \`rowId\`, non un \`catalog_id\`: usa il parametro \`rowId\` oppure \`id: "${hintEntry.catalogId}"\`.`,
                };
              }

              // Se il tipo non era passato ed è stato appena dedotto, ritenta una volta
              // con il `type` corretto così l'errore «Tipo incoerente» sparisce.
              if (!params.type && knownType) {
                const retried = await executeCatalogIdPreview(yaca, instanceId, {
                  id: rawId,
                  explicitType: knownType,
                  profileId,
                  index,
                });
                if (retried.ok) {
                  return {
                    ...(retried.nome ? { name: retried.nome } : {}),
                    ...(retried.type ? { type: retried.type } : {}),
                    id: retried.id,
                    ...(retried.diagnosi !== undefined ? { diagnosi: retried.diagnosi } : {}),
                    total: retried.total ?? 0,
                    troncato: retried.troncato ?? false,
                    cards: retried.cards ?? [],
                  };
                }
                return {
                  status: "error",
                  code: retried.code ?? "anteprima_errore",
                  ...(retried.httpStatus !== undefined ? { httpStatus: retried.httpStatus } : {}),
                  message: retried.message ?? "Errore nella generazione dell'anteprima.",
                  ...(retried.hint ? { hint: retried.hint } : {}),
                };
              }

              return {
                status: "error",
                code: "non_trovato",
                httpStatus: 404,
                message: `Catalogo o id non trovato (o type "${params.type ?? "non specificato"}" incoerente) per "${rawId}": YACA ha restituito 0 card senza candidati.`,
                hint: `Verifica \`id\`/\`rowId\` e \`type\` ("movie"|"series") con \`righe\` o \`cataloghi\`.`,
              };
            }

            if (directPayloadErr) {
              return {
                status: "error",
                code: asString(directPayloadErr.code) ?? "anteprima_errore",
                message:
                  asString(directPayloadErr.message) ??
                  asString(directPayload?.error) ??
                  asString(directPayload?.errore) ??
                  "Errore nella generazione dell'anteprima.",
              };
            }

            if (directErr) throw directErr;
          }

          let resolvedId = rawId;
          let resolvedType = params.type;
          let rowIsSpenta = false;
          let rowLabel = rowId ?? "";

          if (rowId) {
            const liveRows = await fetchLiveRows(yaca, instanceId, profileId);
            const row = liveRows.find((r) => asString(r.rowId) === rowId);
            if (!row) {
              return {
                status: "error",
                code: "non_trovato",
                httpStatus: 404,
                message: `Riga non trovata tra le righe correnti: "${rowId}".`,
                hint: "Leggi gli id validi delle righe con `righe`.",
              };
            }
            rowIsSpenta = asString(row.stato) === "spenta";
            rowLabel = asString(row.nome) ?? rowId;
            const rowAnteprimabile =
              typeof row.anteprimabile === "boolean" ? row.anteprimabile : undefined;
            const catalogId = asString(row.catalog_id);
            if (rowIsSpenta && rowAnteprimabile === false) {
              return {
                status: "error",
                code: "riga_spenta",
                rowId,
                message: `La riga "${rowLabel}" è spenta: riaccendila per vederne l'anteprima oppure guarda i titoli salvati con \`righe\`.`,
                hint: "Riaccendi la riga con `modifica_cura` (`riga.stato` acceso: true) oppure guarda i titoli con `righe`.",
              };
            }
            if (!catalogId && !rowIsSpenta) {
              return {
                status: "error",
                code: "catalog_id_mancante",
                httpStatus: 422,
                message: `La riga "${rowId}" non ha un \`catalog_id\` associato: impossibile generare l'anteprima.`,
              };
            }
            if (rawId && catalogId && rawId !== catalogId && rawId !== rowId) {
              return {
                status: "error",
                code: "richiesta_non_valida",
                httpStatus: 400,
                message: `\`id\` ("${rawId}") non coincide con il \`catalog_id\` ("${catalogId}") della riga "${rowId}".`,
              };
            }
            const rowMedium = normalizeFilmMedium(row.medium);
            if (params.type && rowMedium && params.type !== rowMedium) {
              return {
                status: "error",
                code: "type_incoerente",
                httpStatus: 400,
                message: `Il \`type\` richiesto ("${params.type}") non coincide con il medium della riga "${rowId}" ("${rowMedium}").`,
              };
            }
            resolvedType = params.type ?? rowMedium ?? undefined;
            if (!resolvedType) {
              if (rowIsSpenta) {
                return {
                  status: "error",
                  code: "riga_spenta",
                  rowId,
                  message: `La riga "${rowLabel}" è spenta: riaccendila per vederne l'anteprima oppure guarda i titoli salvati con \`righe\`.`,
                  hint: "Riaccendi la riga con `modifica_cura` (`riga.stato` acceso: true) oppure guarda i titoli con `righe`.",
                };
              }
              return {
                status: "error",
                code: "type_non_deducibile",
                httpStatus: 400,
                message: `Impossibile dedurre il \`type\` (movie|series) per la riga "${rowId}": passalo esplicitamente.`,
              };
            }
            // YACA v5 accetta sia `id` sia `rowId`; se manca `catalog_id` passiamo `rowId`.
            resolvedId = catalogId ?? undefined;
          }

          const body: Record<string, unknown> = {};
          if (prompt) body.prompt = prompt;
          if (testo) body.testo = testo;
          if (resolvedId) body.id = resolvedId;
          else if (rowId) body.rowId = rowId;
          if (resolvedType) body.type = resolvedType;
          if (hasFilters) body.filters = params.filters;
          if (profileId) body.profileId = profileId;

          const rigaSpentaError = () => ({
            status: "error",
            code: "riga_spenta",
            rowId,
            message: `La riga "${rowLabel}" è spenta: riaccendila per vederne l'anteprima oppure guarda i titoli salvati con \`righe\`.`,
            hint: "Riaccendi la riga con `modifica_cura` (`riga.stato` acceso: true) oppure guarda i titoli con `righe`.",
          });

          let payload: Record<string, unknown>;
          try {
            payload = asRecord(
              await yaca.requestForInstance(instanceId, "/api/configurazione/anteprima", {
                method: "POST",
                body: JSON.stringify(body),
              }),
            );
          } catch (err) {
            // Se YACA v5 non supporta l'anteprima per una riga spenta, rispondiamo con
            // un errore azionabile `riga_spenta` invece di un 404 tecnico.
            if (rowIsSpenta) return rigaSpentaError();
            throw err;
          }
          if (payload.error || payload.errore) {
            if (rowIsSpenta) return rigaSpentaError();
            const errObj = asRecord(payload.error ?? payload.errore);
            const message =
              asString(errObj.message) ??
              asString(payload.error) ??
              asString(payload.errore) ??
              "Errore nella generazione dell'anteprima.";
            return {
              status: "error",
              code: asString(errObj.code) ?? "anteprima_errore",
              message,
            };
          }

          const rawCards = Array.isArray(payload.cards)
            ? payload.cards
            : Array.isArray(payload.items)
              ? payload.items
              : [];
          const total = typeof payload.total === "number" ? payload.total : rawCards.length;
          const payloadSpenta = payload.spenta === true;

          // Mai `total: 0` silenzioso per un lookup per `id`/`rowId` senza candidati.
          const isIdLookup = Boolean(resolvedId && !prompt && !testo && !hasFilters);
          if (isIdLookup && rawCards.length === 0 && total === 0 && !diagnosiHasCandidates(payload.diagnosi)) {
            if (rowIsSpenta) return rigaSpentaError();
            if (!rowId) {
              try {
                const liveRows = await fetchLiveRows(yaca, instanceId, profileId);
                const matchingRow = liveRows.find(
                  (r) =>
                    asString(r.catalog_id) === resolvedId ||
                    asString(r.rowId) === resolvedId,
                );
                if (matchingRow) {
                  const rowMedium = normalizeFilmMedium(matchingRow.medium);
                  if (params.type && rowMedium && params.type !== rowMedium) {
                    return {
                      status: "error",
                      code: "type_incoerente",
                      httpStatus: 400,
                      message: `Il \`type\` richiesto ("${params.type}") non coincide con il medium della riga "${asString(matchingRow.rowId) ?? resolvedId}" ("${rowMedium}").`,
                    };
                  }
                  if (
                    asString(matchingRow.rowId) === resolvedId &&
                    asString(matchingRow.catalog_id) &&
                    asString(matchingRow.catalog_id) !== resolvedId
                  ) {
                    return {
                      status: "error",
                      code: "richiesta_non_valida",
                      httpStatus: 400,
                      message: `"${resolvedId}" è un \`rowId\`, non un \`catalog_id\`: usa il parametro \`rowId\` oppure \`id: "${asString(matchingRow.catalog_id)}"\`.`,
                    };
                  }
                }
              } catch {
                // Se `/rows` non risponde restituiamo comunque un errore esplicito sull'anteprima vuota.
              }
            }
            return {
              status: "error",
              code: "non_trovato",
              httpStatus: 404,
              message: rowId
                ? `Anteprima vuota per la riga "${rowId}" (catalog_id "${resolvedId}", type "${resolvedType}"): nessun candidato restituito da YACA.`
                : `Catalogo o id non trovato (o type "${resolvedType ?? "non specificato"}" incoerente) per "${resolvedId}": YACA ha restituito 0 card senza candidati.`,
              hint: "Verifica `id`/`rowId` e `type` (movie|series) con `righe` o `cataloghi`.",
            };
          }

          const cards = rawCards.slice(0, MAX_PREVIEW_CARDS).map(compactPreviewCard);

          return {
            ...(payload.name !== undefined ? { name: payload.name } : {}),
            ...(payload.type !== undefined ? { type: payload.type } : {}),
            ...(rowId ? { rowId, id: resolvedId } : {}),
            ...(rowIsSpenta || payloadSpenta
              ? {
                  spenta: true,
                  nota: "La riga è spenta: anteprima fornita da YACA.",
                }
              : {}),
            ...(payload.testo !== undefined ? { testo: payload.testo } : {}),
            ...(payload.intenti !== undefined ? { intenti: payload.intenti } : {}),
            ...(payload.queries !== undefined ? { queries: payload.queries } : {}),
            ...(payload.motivi !== undefined ? { motivi: payload.motivi } : {}),
            ...(payload.diagnosi !== undefined ? { diagnosi: payload.diagnosi } : {}),
            total,
            troncato: rawCards.length > MAX_PREVIEW_CARDS,
            cards,
          };
        });
      },
    },

    {
      name: "dettaglio_titolo",
      label: FILM_TOOL_LABELS.dettaglio_titolo!,
      description:
        "Legge la scheda completa di un titolo su YACA (stessi dati della sorgente widget `scheda`): `tmdbId`, `medium` (movie default | series), `titolo`, `anno`, `poster`, `trama`, `voto`, `generi`, `durata` e `trailer` (`{ ytId, url }` oppure `null`). I campi mancanti tornano `null` o `[]` e non vanno inventati.",
      parameters: DetailParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof DetailParamsSchema>) {
        return runCall(async (instanceId) => {
          if (params.medium) {
            return await detail.getDetailForInstance(
              instanceId,
              params.tmdbId,
              params.medium,
            );
          }
          // Senza medium esplicito si accetta solo un id che esiste per un medium solo:
          // un id presente sia come film sia come serie viene rifiutato (mai la scheda sbagliata).
          try {
            const resolved = await resolveTitleMedium(detail, instanceId, params.tmdbId, {});
            if (resolved.detail) return resolved.detail;
            return await detail.getDetailForInstance(instanceId, params.tmdbId, resolved.medium);
          } catch (err) {
            if (err instanceof MediumAmbiguoError) return mediumAmbiguoData(err);
            throw err;
          }
        });
      },
    },

    {
      name: "analizza_home",
      label: FILM_TOOL_LABELS.analizza_home!,
      description:
        "Analizza in locale la qualità delle righe correnti (`GET /api/agent/v1/rows` con `semiChiavi` tipizzate e `GET /api/agent/v1/seeds`) per individuare: righe vuote o quasi, righe dell'agente con set di semi identici/sottoinsiemi/sovrapposti, coppie di righe con titoli in comune (conteggio e 2–3 esempi) e semi positivi del profilo scoperti. Accetta `vincoli` (es. `[\"no anime\"]` letti da `gusti.md`) ed `escludiSemi` (chiavi `movie:<id>`/`tv:<id>`): passa `?dettagli=1` a YACA e controlla sia i semi sia i `titoliDettagli` serviti di tutte le righe analizzate (accese; spente solo con `includiSpente`), segnalando `violazioniVincolo: [{ rowId, nome, stato, titoli: [{ chiave, titolo, motivo, sorgente? }] }]` (con `totali.violazioniVincolo`; fallback ai soli semi se `titoliDettagli` assente) e spostando i semi scoperti esclusi in `esclusiDaVincolo` senza duplicare `semiScoperti`. Con `dettagliSemi: true` restituisce per ogni riga i semi con `{ chiave, titolo, anno, generi, medium, anime? }`: usa in blocco `POST /api/agent/v1/semi/dettagli` (chunk ≤100 chiavi) e ricade sulla cache locale di `detail` solo per i mancanti (max 60 fallback, concorrenza limitata). Ogni lista troncata riporta `troncato`/`totale`. Chiamalo prima di creare nuove righe, per l'audit di coerenza e dopo `compila`.",
      parameters: AnalyzeHomeParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof AnalyzeHomeParamsSchema>) {
        return runCall(async (instanceId) => {
          const esclusiKeys = normalizeExcludedSeedKeys(params.escludiSemi);
          const noAnimeConstraint = findNoAnimeConstraint(params.vincoli);
          const needRowDetails =
            noAnimeConstraint !== null || esclusiKeys.size > 0 || params.dettagliSemi === true;
          const qs = buildQuery({ profileId: params.profileId });
          const rowsQs = buildQuery({
            profileId: params.profileId,
            ...(needRowDetails ? { dettagli: "1" } : {}),
          });
          const [rowsPayloadRaw, seedsPayloadRaw] = await Promise.all([
            yaca.requestForInstance(instanceId, `/api/agent/v1/rows${rowsQs}`, {
              method: "GET",
            }),
            yaca.requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
              method: "GET",
            }),
          ]);
          const rowsPayload = asRecord(rowsPayloadRaw);
          const seedsPayload = asRecord(seedsPayloadRaw);
          const rawRows = Array.isArray(rowsPayload.righe) ? rowsPayload.righe : [];
          const rawSeeds = Array.isArray(seedsPayload.semi) ? seedsPayload.semi : [];
          const ignorati = normalizeYacaIgnorati(seedsPayload.ignorati);
          const seeds = filterIgnoredSeeds(normalizeYacaSeeds(rawSeeds), ignorati);

          const sogliaTitoliComuni = clampInt(
            params.sogliaTitoliComuni,
            DEFAULT_ANALYSIS_SHARED_TITLES,
            1,
            100,
          );
          const sogliaQuasiVuota = clampInt(
            params.sogliaQuasiVuota,
            DEFAULT_ANALYSIS_NEAR_EMPTY,
            1,
            20,
          );
          const sogliaSovrapposizioneSemi =
            typeof params.sogliaSovrapposizioneSemi === "number" &&
            Number.isFinite(params.sogliaSovrapposizioneSemi)
              ? Math.min(Math.max(params.sogliaSovrapposizioneSemi, 0.1), 1)
              : DEFAULT_ANALYSIS_SEED_JACCARD;
          const includiSpente = params.includiSpente === true;

          const rawMeta =
            noAnimeConstraint !== null || params.dettagliSemi === true
              ? readRawSeedMetadata(rawSeeds, rawRows)
              : new Map<string, SeedRawMetadata>();

          const fetchDetailSafe = async (
            tmdbId: number,
            medium: FilmMedium,
          ): Promise<FilmDetail | null> => {
            try {
              return await tryGetFilmDetail(detail, instanceId, tmdbId, medium);
            } catch {
              return null;
            }
          };

          // Cache condivisa di chiamata per `POST /api/agent/v1/semi/dettagli` (YACA v4 §4.5b)
          // tra vincolo «no anime» e `dettagliSemi`, così si evita sia la doppia chiamata sia
          // la raffica di `GET /meta/` sui semi scoperti.
          const batchDetailsMap = new Map<string, SeedAuditDetail>();
          const batchRequestedKeys = new Set<string>();
          const loadBatchSeedDetails = async (keys: readonly string[]) => {
            const pending = keys.filter((k) => {
              const lower = k.toLowerCase();
              if (batchRequestedKeys.has(lower)) return false;
              batchRequestedKeys.add(lower);
              return parseChiaveSeme(k) !== null;
            });
            if (pending.length === 0) return;
            try {
              const batchItems = await yaca.getSeedDetailsBatchForInstance(
                instanceId,
                pending,
              );
              for (const item of batchItems) {
                if (!item.trovato) continue;
                batchDetailsMap.set(item.chiave, {
                  chiave: item.chiave,
                  titolo: item.titolo,
                  anno: item.anno,
                  generi: item.generi,
                  medium: item.medium,
                  anime: item.anime,
                });
              }
            } catch {
              // Se l'endpoint batch non è disponibile o fallisce, il chiamante ripiega su `detail`.
            }
          };

          // Riconoscimento anime per il vincolo «no anime» sia sui semi positivi scoperti
          // sia dentro tutte le righe analizzate (accese; spente solo con `includiSpente`):
          // prima usa `POST /semi/dettagli` in blocco, poi metadati locali (`anime`/`generi`),
          // e solo per eventuali mancanti il dettaglio cached.
          const animeEsclusi = new Map<string, string>();
          const seedDetailTitles = new Map<string, string>();
          for (const [k, meta] of rawMeta.entries()) {
            if (meta.titolo) seedDetailTitles.set(k.toLowerCase(), meta.titolo);
          }

          if (noAnimeConstraint !== null) {
            const coveredKeys = new Set<string>();
            const coveredTmdbIds = new Set<number>();
            const rowSeedCandidates: Array<{ key: string; tmdbId: number; medium: FilmMedium }> = [];
            const seenRowCheck = new Set<string>();
            for (const entry of rawRows) {
              const row = asRecord(entry);
              const stato = asString(row.stato) ?? "accesa";
              if (!includiSpente && stato === "spenta") continue;
              for (const k of normalizzaSemiChiavi(row)) {
                if (!k) continue;
                coveredKeys.add(k);
                const parsed = parseChiaveSeme(k);
                if (!parsed) continue;
                coveredTmdbIds.add(parsed.tmdbId);
                const keyLower = k.toLowerCase();
                if (seenRowCheck.has(keyLower)) continue;
                seenRowCheck.add(keyLower);
                rowSeedCandidates.push({ key: keyLower, tmdbId: parsed.tmdbId, medium: parsed.medium });
              }
            }

            const uncoveredCandidates: Array<{ key: string; tmdbId: number; medium: FilmMedium }> = [];
            const seenCheck = new Set<string>();
            for (const seed of seeds) {
              if (seed.tipo === "negative") continue;
              const key = seed.chiave ?? `#${seed.tmdbId}`;
              const isCovered = seed.chiave
                ? coveredKeys.has(seed.chiave)
                : coveredTmdbIds.has(seed.tmdbId);
              if (isCovered) continue;
              if (esclusiKeys.has(key.toLowerCase()) || esclusiKeys.has(String(seed.tmdbId))) {
                continue;
              }
              const parsed = seed.chiave ? parseChiaveSeme(seed.chiave) : null;
              const medium: FilmMedium | null =
                parsed?.medium ?? normalizeFilmMedium(seed.medium);
              if (!medium || seenCheck.has(key)) continue;
              seenCheck.add(key);
              uncoveredCandidates.push({ key: key.toLowerCase(), tmdbId: seed.tmdbId, medium });
            }

            const allCandidates: Array<{ key: string; tmdbId: number; medium: FilmMedium }> = [];
            const allCandidateKeys = new Set<string>();
            for (const item of [...rowSeedCandidates, ...uncoveredCandidates]) {
              if (allCandidateKeys.has(item.key)) continue;
              allCandidateKeys.add(item.key);
              const meta = rawMeta.get(item.key);
              if (meta?.anime === true || (meta && hasAnimeGenre(meta.generi))) {
                animeEsclusi.set(item.key, `vincolo: ${noAnimeConstraint}`);
                continue;
              }
              if (meta?.anime === false) continue;
              allCandidates.push(item);
            }

            // Chiamata batch unica (`POST /semi/dettagli`) per i semi delle righe + scoperti.
            const keysForBatch = allCandidates.map((item) => item.key);
            if (params.dettagliSemi === true) {
              for (const item of rowSeedCandidates) {
                keysForBatch.push(item.key);
              }
            }
            await loadBatchSeedDetails(keysForBatch);

            for (const [k, item] of batchDetailsMap.entries()) {
              if (item.titolo) seedDetailTitles.set(k.toLowerCase(), item.titolo);
            }

            const toCheck: Array<{ key: string; tmdbId: number; medium: FilmMedium }> = [];
            for (const item of allCandidates) {
              const batched = batchDetailsMap.get(item.key);
              if (batched) {
                if (batched.anime === true || hasAnimeGenre(batched.generi)) {
                  animeEsclusi.set(item.key, `vincolo: ${noAnimeConstraint}`);
                }
                continue;
              }
              if (toCheck.length < MAX_ANALYSIS_SEED_DETAILS) {
                toCheck.push(item);
              }
            }

            const checked = await mapWithConcurrency(
              toCheck,
              ANALYSIS_DETAIL_CONCURRENCY,
              async (item) => ({
                item,
                detail: await fetchDetailSafe(item.tmdbId, item.medium),
              }),
            );
            for (const { item, detail: fetched } of checked) {
              if (fetched?.titolo) seedDetailTitles.set(item.key, fetched.titolo);
              if (fetched && (fetched.anime === true || hasAnimeGenre(fetched.generi))) {
                animeEsclusi.set(item.key, `vincolo: ${noAnimeConstraint}`);
              }
            }
          }

          const { analyzedRows, ...analysis } = analyzeHomeSnapshot(rawRows, seeds, {
            includiSpente,
            sogliaTitoliComuni,
            sogliaQuasiVuota,
            sogliaSovrapposizioneSemi,
            esclusiKeys,
            animeEsclusi,
            seedDetailTitles,
            noAnimeConstraint,
          });

          let dettagliSemi:
            | {
                totale: number;
                troncato: boolean;
                righe: Array<{
                  rowId: string;
                  nome: string;
                  origine: string;
                  medium: string;
                  totaleSemi: number;
                  semiTroncati: boolean;
                  semi: SeedAuditDetail[];
                }>;
              }
            | undefined;

          if (params.dettagliSemi === true) {
            const uniqueKeys: string[] = [];
            const seenKeys = new Set<string>();
            for (const row of analyzedRows) {
              for (const key of row.semiSet) {
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);
                uniqueKeys.push(key);
              }
            }

            const resolvedMap = new Map<string, SeedAuditDetail>();

            // Riusa la cache batch condivisa col vincolo «no anime» (`POST /api/agent/v1/semi/dettagli`
            // in chunk da ≤100 chiavi); carica solo le eventuali chiavi non ancora chieste.
            await loadBatchSeedDetails(uniqueKeys);
            for (const key of uniqueKeys) {
              const batched = batchDetailsMap.get(key.toLowerCase()) ?? batchDetailsMap.get(key);
              if (batched) resolvedMap.set(key, batched);
            }

            const missingKeys = uniqueKeys.filter((key) => !resolvedMap.has(key));
            const fallbackKeys = missingKeys.slice(0, MAX_ANALYSIS_SEED_DETAILS);
            const fallbackList = await mapWithConcurrency(
              fallbackKeys,
              ANALYSIS_DETAIL_CONCURRENCY,
              async (key): Promise<SeedAuditDetail | null> => {
                const parsed = parseChiaveSeme(key);
                if (!parsed) return null;
                const localMeta = rawMeta.get(key);
                if (localMeta && localMeta.generi.length > 0 && localMeta.titolo) {
                  return {
                    chiave: key,
                    titolo: localMeta.titolo,
                    anno: localMeta.anno ?? null,
                    generi: localMeta.generi,
                    medium: parsed.medium,
                    ...(localMeta.anime !== undefined ? { anime: localMeta.anime } : {}),
                  };
                }
                const fetched = await fetchDetailSafe(parsed.tmdbId, parsed.medium);
                const animeVal = fetched?.anime ?? localMeta?.anime;
                return {
                  chiave: key,
                  titolo: fetched?.titolo ?? localMeta?.titolo ?? null,
                  anno: fetched?.anno ?? localMeta?.anno ?? null,
                  generi: fetched?.generi ?? localMeta?.generi ?? [],
                  medium: parsed.medium,
                  ...(animeVal !== undefined ? { anime: animeVal } : {}),
                };
              },
            );

            for (const item of fallbackList) {
              if (item) resolvedMap.set(item.chiave, item);
            }

            dettagliSemi = {
              totale: uniqueKeys.length,
              troncato: missingKeys.length > fallbackKeys.length,
              righe: analyzedRows.map((row) => {
                const keys = [...row.semiSet];
                const items: SeedAuditDetail[] = [];
                for (const k of keys) {
                  const found = resolvedMap.get(k);
                  if (found) items.push(found);
                }
                return {
                  rowId: row.rowId,
                  nome: row.nome,
                  origine: row.origine,
                  medium: row.medium,
                  totaleSemi: keys.length,
                  semiTroncati: items.length < keys.length,
                  semi: items,
                };
              }),
            };
          }

          const troncato = analysis.troncato || Boolean(dettagliSemi?.troncato);
          return {
            ...optionalVersioni(rowsPayload.versioni),
            ...analysis,
            troncato,
            ...(dettagliSemi ? { dettagliSemi } : {}),
          };
        });
      },
    },

    {
      name: "modifica_cura",
      label: FILM_TOOL_LABELS.modifica_cura!,
      description:
        "Applica un delta alla cura viva senza ricopiare tutte le operazioni (`GET /cure` → applica modifiche → `PUT /cure` → auto-compile). Usalo per tutti i ritocchi incrementali (`aggiungiRiga`, `modificaRiga` con `semi` che sostituisce il set, `rimuoviRiga` che rimuove le righe agente o spegne quelle motore, `nascondiRiga` per nascondere/ripristinare in modo reversibile una riga motore già spenta, `ordina`, oppure `operazioni` grezze incluse `riga.semiMotore` e `riga.nascondi`). `expectedVersion` è opzionale (default: letta server-side); su `409 conflitto_versione` rilegge la cura e riapplica il delta una volta (`ritentativi`). Rispetta il limite di 60 operazioni; `cura.svuota` resta solo su `scrivi_cura` (azione diretta). L'esito distingue `righeModificateDalDelta` (calcolato dalle operazioni del delta) da `righeCambiateCompilazione` (diff completo del `/compile`): riporta all'utente solo le righeModificateDalDelta; le altre sono effetto della compilazione.",
      parameters: DeltaCureParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof DeltaCureParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const completo = params.completo === true;

          // `cura.svuota` è un reset completo: non va mescolato con operazioni delta.
          if (params.operazioni?.some((op) => op.op === "cura.svuota")) {
            return {
              status: "error",
              code: "richiesta_non_valida",
              httpStatus: 400,
              message:
                "`cura.svuota` non è ammesso in `modifica_cura`: usa `scrivi_cura` con `[{ op: \"cura.svuota\" }]`.",
              hint: "Per azzerare l'intera cura usa `scrivi_cura` con la sola operazione `cura.svuota`.",
            };
          }

          const delta: CuraDeltaInput = {
            ...(params.aggiungiRiga !== undefined ? { aggiungiRiga: params.aggiungiRiga } : {}),
            ...(params.modificaRiga !== undefined ? { modificaRiga: params.modificaRiga } : {}),
            ...(params.rimuoviRiga !== undefined ? { rimuoviRiga: params.rimuoviRiga } : {}),
            ...(params.nascondiRiga !== undefined ? { nascondiRiga: params.nascondiRiga } : {}),
            ...(params.ordina !== undefined ? { ordina: params.ordina } : {}),
            ...(params.operazioni !== undefined
              ? { operazioni: params.operazioni as CuraOperazione[] }
              : {}),
          };

          const readState = async () => {
            const qs = buildQuery({ profileId });
            const [rawCure, rawRows] = await Promise.all([
              yaca.requestForInstance(instanceId, `/api/agent/v1/cure${qs}`, {
                method: "GET",
              }),
              yaca.requestForInstance(instanceId, `/api/agent/v1/rows${qs}`, {
                method: "GET",
              }),
            ]);
            const curePayload = asRecord(rawCure);
            const version =
              typeof curePayload.versione === "number" && Number.isFinite(curePayload.versione)
                ? curePayload.versione
                : 0;
            const currentOps = (
              Array.isArray(curePayload.operazioni) ? curePayload.operazioni : []
            ) as CuraOperazione[];
            const { ids: liveRowIds, rowsById } = extractLiveRowIds(rawRows);
            return { version, currentOps, liveRowIds, rowsById };
          };

          const buildAndValidate = (
            currentOps: readonly CuraOperazione[],
            liveRowIds: ReadonlySet<string>,
            rowsById: ReadonlyMap<string, Record<string, unknown>>,
          ):
            | { ok: true; ops: CuraOperazione[] }
            | { ok: false; error: Record<string, unknown> } => {
            let nextOps: CuraOperazione[];
            try {
              nextOps = applicaDeltaCura(currentOps, rowsById, delta);
            } catch (err) {
              if (err instanceof CureEditError) {
                if (err.code === "limite_operazioni") {
                  return {
                    ok: false,
                    error: {
                      status: "error",
                      code: err.code,
                      httpStatus: 400,
                      limite: CURA_MAX_OPS,
                      message: err.message,
                      hint: "Rimuovi righe dell'agente inutilizzate con `rimuoviRiga`, unisci righe simili o usa `scrivi_cura` per riscrivere la cura in modo più compatto.",
                    },
                  };
                }
                if (err.code === "delta_row_non_trovata") {
                  return {
                    ok: false,
                    error: {
                      status: "error",
                      code: "row_id_non_trovato",
                      httpStatus: 400,
                      message: err.message,
                      hint: "Rileggi `righe` e `cura` per ottenere gli id aggiornati e riprova.",
                    },
                  };
                }
                if (err.code === "nascondi_solo_motore") {
                  return {
                    ok: false,
                    error: {
                      status: "error",
                      code: "richiesta_non_valida",
                      httpStatus: 400,
                      message: err.message,
                      hint: "Usa `rimuoviRiga` (o `riga.togli`) per rimuovere una riga dell'agente.",
                    },
                  };
                }
                if (err.code === "nascondi_riga_accesa") {
                  return {
                    ok: false,
                    error: {
                      status: "error",
                      code: "richiesta_non_valida",
                      httpStatus: 400,
                      message: err.message,
                      hint: "Spegnila prima con `modificaRiga: { rowId, acceso: false }` (o `riga.stato` acceso: false).",
                    },
                  };
                }
                return {
                  ok: false,
                  error: {
                    status: "error",
                    code: "richiesta_non_valida",
                    httpStatus: 400,
                    message: err.message,
                  },
                };
              }
              throw err;
            }

            const missing = findMissingCureRowIds(nextOps, liveRowIds, currentOps);
            if (missing) {
              return {
                ok: false,
                error: {
                  status: "error",
                  code: missing.code,
                  httpStatus: 400,
                  missingRowIds: missing.missingRowIds,
                  message: missing.message,
                  hint: missing.hint,
                },
              };
            }

            const { addedInBatch } = collectCureRowIds(nextOps);
            const semiMotoreErr = validateSemiMotoreOps(nextOps, rowsById, addedInBatch);
            if (semiMotoreErr) {
              return {
                ok: false,
                error: {
                  status: "error",
                  code: semiMotoreErr.code,
                  httpStatus: 400,
                  rowId: semiMotoreErr.rowId,
                  message: semiMotoreErr.message,
                  hint: semiMotoreErr.hint,
                },
              };
            }

            const nascondiErr = validateNascondiOps(
              nextOps,
              rowsById,
              addedInBatch,
              currentOps,
            );
            if (nascondiErr) {
              return {
                ok: false,
                error: {
                  status: "error",
                  code: nascondiErr.code,
                  httpStatus: 400,
                  rowId: nascondiErr.rowId,
                  message: nascondiErr.message,
                  hint: nascondiErr.hint,
                },
              };
            }

            return { ok: true, ops: nextOps };
          };

          const sendPut = async (
            ops: readonly CuraOperazione[],
            expectedVersion: number,
          ) => {
            const body: Record<string, unknown> = {
              operazioni: ops,
              expectedVersion,
            };
            if (profileId) body.profileId = profileId;
            return asRecord(
              await yaca.requestForInstance(instanceId, "/api/agent/v1/cure", {
                method: "PUT",
                body: JSON.stringify(body),
              }),
            );
          };

          const handlePut400 = (
            err: YacaApiError,
            ops: readonly CuraOperazione[],
            rowsById: ReadonlyMap<string, Record<string, unknown>>,
          ) => {
            const translated = translateYacaCureError(err, ops, rowsById);
            if (!translated.translated) return null;
            const hint = hintForYacaError(err);
            return {
              status: "error" as const,
              code: err.code,
              httpStatus: err.status,
              message: translated.message,
              ...(translated.conflitti ? { conflitti: translated.conflitti } : {}),
              ...(hint ? { hint } : {}),
            };
          };

          const initial = await readState();
          const firstBuilt = buildAndValidate(
            initial.currentOps,
            initial.liveRowIds,
            initial.rowsById,
          );
          if (!firstBuilt.ok) return { ...firstBuilt.error, ritentativi: 0 };

          const firstExpectedVersion =
            params.expectedVersion !== undefined ? params.expectedVersion : initial.version;
          let ritentativi = 0;
          let curePayload: Record<string, unknown>;
          let finalOps = firstBuilt.ops;
          let beforeById = initial.rowsById;
          let beforeOps = initial.currentOps;

          try {
            curePayload = await sendPut(finalOps, firstExpectedVersion);
          } catch (err) {
            if (
              err instanceof YacaApiError &&
              err.status === 409 &&
              err.code === "conflitto_versione"
            ) {
              // Rilegge la cura e riapplica il delta una sola volta se compatibile.
              const firstDiag = formatConflictDiagnostic(err);
              ritentativi = 1;
              const fresh = await readState();
              if (fresh.version === firstExpectedVersion) {
                return {
                  status: "error",
                  code: "conflitto_versione",
                  httpStatus: 409,
                  versioneAttuale: fresh.version,
                  ...(err.details ?? {}),
                  ritentativi,
                  message: firstDiag
                    ? `Conflitto di versione persistente sulla cura (${firstDiag}).`
                    : `Conflitto di versione persistente sulla cura (versione attuale: ${fresh.version}).`,
                  hint: firstDiag
                    ? `Rileggi \`cura\` e \`righe\` per verificare le modifiche concorrenti (${firstDiag}) e riprova.`
                    : "Rileggi `cura` e `righe` per verificare le modifiche concorrenti e riprova.",
                };
              }
              const retryBuilt = buildAndValidate(
                fresh.currentOps,
                fresh.liveRowIds,
                fresh.rowsById,
              );
              if (!retryBuilt.ok) {
                return {
                  status: "error",
                  code: "conflitto_versione",
                  httpStatus: 409,
                  versioneAttuale: fresh.version,
                  ...(err.details ?? {}),
                  ritentativi,
                  motivoIncompatibilita: retryBuilt.error.code,
                  message: firstDiag
                    ? `Conflitto di versione (${firstDiag}): il delta non è più applicabile (${String(retryBuilt.error.message)}).`
                    : `Conflitto di versione (versione attuale: ${fresh.version}): il delta non è più applicabile (${String(retryBuilt.error.message)}).`,
                  hint: "Rileggi `cura` e `righe` per vedere lo stato aggiornato e riprova.",
                };
              }
              finalOps = retryBuilt.ops;
              beforeById = fresh.rowsById;
              beforeOps = fresh.currentOps;
              try {
                curePayload = await sendPut(finalOps, fresh.version);
              } catch (retryErr) {
                if (
                  retryErr instanceof YacaApiError &&
                  retryErr.status === 409 &&
                  retryErr.code === "conflitto_versione"
                ) {
                  const retryDiag = formatConflictDiagnostic(retryErr);
                  return {
                    status: "error",
                    code: "conflitto_versione",
                    httpStatus: 409,
                    versioneAttuale: retryErr.details?.versioneAttuale ?? fresh.version,
                    ...(retryErr.details ?? {}),
                    ritentativi,
                    message: retryDiag
                      ? `Conflitto di versione irrecuperabile dopo ${ritentativi} ritentativo (${retryDiag}).`
                      : `Conflitto di versione irrecuperabile dopo ${ritentativi} ritentativo (ultima versione letta: ${fresh.version}).`,
                    hint: "Rileggi `cura` e `righe` e riprova quando non ci sono altre modifiche concorrenti.",
                  };
                }
                if (retryErr instanceof YacaApiError && retryErr.status === 400) {
                  const translated = handlePut400(retryErr, finalOps, beforeById);
                  if (translated) return { ...translated, ritentativi };
                }
                throw retryErr;
              }
            } else if (err instanceof YacaApiError && err.status === 400) {
              const translated = handlePut400(err, finalOps, beforeById);
              if (translated) return { ...translated, ritentativi: 0 };
              throw err;
            } else {
              throw err;
            }
          }

          const savedCure = compactCureResponse(curePayload);
          const cureOut = completo ? savedCure : compactCureSummary(savedCure);

          const compileInit: RequestInit = profileId
            ? { method: "POST", body: JSON.stringify({ profileId }) }
            : { method: "POST" };
          const compiled = await compileWithRetry(
            () => yaca.requestForInstance(instanceId, "/api/agent/v1/compile", compileInit),
            compileRetryDelaysMs,
          );

          const requestedOrder = extractRequestedOrder(finalOps);
          if (!compiled.ok) {
            const attemptNote =
              compiled.tentativi > 1 ? ` dopo ${compiled.tentativi} tentativi` : "";
            return {
              status: "partial",
              esito: "errore",
              ritentativi,
              tentativi: compiled.tentativi,
              curaVersione: savedCure.versione,
              message: `Cura aggiornata, compilazione fallita${attemptNote}: la home precedente resta online.`,
              ...optionalVersioni(curePayload.versioni),
              cura: cureOut,
              compilazione: {
                esito: "errore",
                tentativi: compiled.tentativi,
                ...toErrorInfo(compiled.error),
              },
            };
          }

          const compilePayload = compiled.payload;
          const afterRows = Array.isArray(compilePayload.righe) ? compilePayload.righe : [];
          const righeModificateDalDelta = calcolaRigheModificateDalDelta(
            delta,
            beforeById,
            beforeOps,
            afterRows,
          );
          const righeCambiateCompilazione = diffRowsDelta(beforeById, afterRows);
          const orderCheck =
            requestedOrder !== null
              ? verifyRequestedOrder(
                  requestedOrder,
                  extractEffectiveRowOrder(compilePayload),
                )
              : null;
          const orderFailed = orderCheck !== null && !orderCheck.ok;
          const engineCheck = verifyEngineRowsAfterCompile({
            operazioni: finalOps,
            beforeById,
            compilePayload,
          });
          const warnings: string[] = [];
          if (orderFailed && orderCheck.avviso) warnings.push(orderCheck.avviso);
          if (engineCheck.avviso) warnings.push(engineCheck.avviso);
          const hasWarnings = orderFailed || engineCheck.hasIssues;
          const warningMessage = warnings.length > 0 ? warnings.join(" ") : undefined;

          if (completo) {
            return {
              status: hasWarnings ? "partial" : "ok",
              ...(warningMessage ? { message: warningMessage } : {}),
              ...optionalVersioni(compilePayload.versioni),
              curaVersione: savedCure.versione,
              ritentativi,
              tentativi: compiled.tentativi,
              cura: savedCure,
              righeModificateDalDelta,
              righeCambiateCompilazione,
              righeMotore: engineCheck.righeMotore,
              ...(warnings.length > 0
                ? { avviso: engineCheck.avviso ?? orderCheck?.avviso, avvisi: warnings }
                : {}),
              compilazione: {
                esito: "ok",
                tentativi: compiled.tentativi,
                ...compactCompileResponse(compilePayload),
              },
              ...(orderCheck !== null
                ? {
                    ordineVerificato: orderCheck.ok,
                    ...(orderFailed
                      ? {
                          idSpariti: orderCheck.idSpariti,
                          ordineRichiesto: orderCheck.ordineRichiesto,
                          ordineEffettivo: orderCheck.ordineEffettivo,
                        }
                      : {}),
                  }
                : {}),
            };
          }

          const compileDelta = compactCompileDelta(compilePayload, {
            tentativi: compiled.tentativi,
            beforeById,
          });
          return {
            status: hasWarnings ? "partial" : "ok",
            esito: hasWarnings ? "partial" : "ok",
            ...(warningMessage ? { message: warningMessage } : {}),
            ...optionalVersioni(compileDelta.versioni),
            curaVersione: savedCure.versione,
            ritentativi,
            cura: cureOut,
            creataIl: compileDelta.creataIl,
            durataMs: compileDelta.durataMs,
            ...(compileDelta.segnaliDopo !== undefined
              ? { segnaliDopo: compileDelta.segnaliDopo }
              : {}),
            tentativi: compiled.tentativi,
            totaleRighe: compileDelta.totaleRighe,
            troncato: compileDelta.troncato,
            righeModificateDalDelta,
            righeCambiateCompilazione,
            righeMotore: engineCheck.righeMotore,
            ...(warnings.length > 0
              ? { avviso: engineCheck.avviso ?? orderCheck?.avviso, avvisi: warnings }
              : {}),
            compilazione: {
              esito: "ok",
              durataMs: compileDelta.durataMs,
              totaleRighe: compileDelta.totaleRighe,
              tentativi: compiled.tentativi,
            },
            ...(orderCheck !== null
              ? {
                  ordineVerificato: orderCheck.ok,
                  ...(orderFailed
                    ? {
                        idSpariti: orderCheck.idSpariti,
                        ordineRichiesto: orderCheck.ordineRichiesto,
                        ordineEffettivo: orderCheck.ordineEffettivo,
                      }
                    : {}),
                }
              : {}),
          };
        });
      },
    },

    {
      name: "scrivi_cura",
      label: FILM_TOOL_LABELS.scrivi_cura!,
      description:
        "Riscrive l'intera cura del profilo attivo (`PUT /api/agent/v1/cure` con le 12 operazioni ammesse — inclusa `riga.nascondi` per nascondere/ripristinare righe motore già spente — max 60 per richiesta, 24 righe, 32 caratteri per nome, 20 semi per riga) e, se il salvataggio riesce, lancia automaticamente `POST /api/agent/v1/compile` (con retry breve su `409 compilazione_in_corso`). Per ritocchi incrementali preferisci `modifica_cura`; usa `scrivi_cura` solo per riscritture complete o per `cura.svuota` (azione diretta, nessuna card). Prima del PUT valida i `rowId` citati in `riga.ordina`/`riga.stato`/`riga.rinomina`/`riga.togli`/`riga.semi`/`riga.semiMotore`/`riga.separa`/`riga.unisci`/`riga.sposta` contro le righe correnti (`/rows`) e valida `riga.nascondi` (solo righe motore spente; preserva quelle già nascoste in cura); dopo la compilazione verifica che l'ordine effettivo corrisponda a quello richiesto. I campi seme accettano tmdbId numerici oppure chiavi tipizzate `movie:<id>` | `tv:<id>` (`riga.semiMotore` solo tipizzate, solo righe motore). Di default restituisce un riassunto/delta compatto senza i titoli completi; passa `completo: true` per la home compilata intera.",
      parameters: WriteCureParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof WriteCureParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const completo = params.completo === true;

          // `cura.svuota` deve restare l'unica operazione della richiesta; poi segue
          // direttamente PUT /cure + POST /compile (nessuna card di conferma).
          if (
            params.operazioni.some((op) => op.op === "cura.svuota") &&
            params.operazioni.length !== 1
          ) {
            return {
              status: "error",
              code: "richiesta_non_valida",
              message:
                "`cura.svuota` deve essere l'unica operazione della richiesta.",
            };
          }

          // Pre-validazione dei rowId citati contro le righe correnti (ticket film-v3/07, film-v4/03, film-v5/08):
          // blocca il PUT se una riga è sparita tra lettura e scrittura o `riga.semiMotore`/`riga.nascondi` violano i vincoli.
          const { referenced, addedInBatch } = collectCureRowIds(params.operazioni);
          const nascondiOps = params.operazioni.filter((op) => op.op === "riga.nascondi");
          let beforeById: Map<string, Record<string, unknown>> | undefined;
          if (referenced.length > 0 || nascondiOps.length > 0) {
            const rowsQs = buildQuery({ profileId });
            const liveRowsPayload = await yaca.requestForInstance(
              instanceId,
              `/api/agent/v1/rows${rowsQs}`,
              { method: "GET" },
            );
            const { ids: liveRowIds, rowsById } = extractLiveRowIds(liveRowsPayload);
            const missing = findMissingCureRowIds(params.operazioni, liveRowIds);
            if (missing) {
              return {
                status: "error",
                code: missing.code,
                httpStatus: 400,
                missingRowIds: missing.missingRowIds,
                message: missing.message,
                hint: missing.hint,
              };
            }
            const semiMotoreErr = validateSemiMotoreOps(
              params.operazioni,
              rowsById,
              addedInBatch,
            );
            if (semiMotoreErr) {
              return {
                status: "error",
                code: semiMotoreErr.code,
                httpStatus: 400,
                rowId: semiMotoreErr.rowId,
                message: semiMotoreErr.message,
                hint: semiMotoreErr.hint,
              };
            }
            if (nascondiOps.length > 0) {
              // Se una riga in `riga.nascondi` non è in `/rows`, può essere già nascosta nella cura salvata:
              // leggiamo `GET /cure` solo in questo caso per non rifiutare cure esistenti.
              let existingOps: unknown[] = [];
              const hasHiddenCandidate = nascondiOps.some(
                (op) => op.nascosto !== false && !liveRowIds.has(op.rowId.trim()),
              );
              if (hasHiddenCandidate) {
                try {
                  const curePayloadRaw = asRecord(
                    await yaca.requestForInstance(
                      instanceId,
                      `/api/agent/v1/cure${rowsQs}`,
                      { method: "GET" },
                    ),
                  );
                  if (Array.isArray(curePayloadRaw.operazioni)) {
                    existingOps = curePayloadRaw.operazioni;
                  }
                } catch {
                  existingOps = [];
                }
              }
              const nascondiErr = validateNascondiOps(
                params.operazioni,
                rowsById,
                addedInBatch,
                existingOps,
              );
              if (nascondiErr) {
                return {
                  status: "error",
                  code: nascondiErr.code,
                  httpStatus: 400,
                  rowId: nascondiErr.rowId,
                  message: nascondiErr.message,
                  hint: nascondiErr.hint,
                };
              }
            }
            beforeById = rowsById;
          }

          const cureBody: Record<string, unknown> = {
            operazioni: params.operazioni,
          };
          if (params.expectedVersion !== undefined) {
            cureBody.expectedVersion = params.expectedVersion;
          }
          if (profileId) cureBody.profileId = profileId;

          let curePayload: Record<string, unknown>;
          try {
            curePayload = asRecord(
              await yaca.requestForInstance(instanceId, "/api/agent/v1/cure", {
                method: "PUT",
                body: JSON.stringify(cureBody),
              }),
            );
          } catch (err) {
            if (err instanceof YacaApiError && err.status === 400) {
              const translated = translateYacaCureError(
                err,
                params.operazioni,
                beforeById,
              );
              if (translated.translated) {
                const hint = hintForYacaError(err);
                return {
                  status: "error",
                  code: err.code,
                  httpStatus: err.status,
                  message: translated.message,
                  ...(translated.conflitti ? { conflitti: translated.conflitti } : {}),
                  ...(hint ? { hint } : {}),
                };
              }
            }
            throw err;
          }
          const savedCure = compactCureResponse(curePayload);
          const cureOut = completo ? savedCure : compactCureSummary(savedCure);

          // Auto-compilazione con retry breve su `409 compilazione_in_corso`: solo dopo un PUT riuscito.
          const compileInit: RequestInit = profileId
            ? { method: "POST", body: JSON.stringify({ profileId }) }
            : { method: "POST" };
          const compiled = await compileWithRetry(
            () => yaca.requestForInstance(instanceId, "/api/agent/v1/compile", compileInit),
            compileRetryDelaysMs,
          );

          const requestedOrder = extractRequestedOrder(params.operazioni);
          if (!compiled.ok) {
            const attemptNote =
              compiled.tentativi > 1 ? ` dopo ${compiled.tentativi} tentativi` : "";
            return {
              status: "partial",
              esito: "errore",
              tentativi: compiled.tentativi,
              curaVersione: savedCure.versione,
              message: `Cura salvata, compilazione fallita${attemptNote}: la home precedente resta online.`,
              ...optionalVersioni(curePayload.versioni),
              cura: cureOut,
              compilazione: {
                esito: "errore",
                tentativi: compiled.tentativi,
                ...toErrorInfo(compiled.error),
              },
            };
          }

          const compilePayload = compiled.payload;
          const orderCheck =
            requestedOrder !== null
              ? verifyRequestedOrder(
                  requestedOrder,
                  extractEffectiveRowOrder(compilePayload),
                )
              : null;
          const orderFailed = orderCheck !== null && !orderCheck.ok;
          const engineCheck = verifyEngineRowsAfterCompile({
            operazioni: params.operazioni,
            beforeById,
            compilePayload,
          });
          const warnings: string[] = [];
          if (orderFailed && orderCheck.avviso) warnings.push(orderCheck.avviso);
          if (engineCheck.avviso) warnings.push(engineCheck.avviso);
          const hasWarnings = orderFailed || engineCheck.hasIssues;
          const warningMessage = warnings.length > 0 ? warnings.join(" ") : undefined;

          if (completo) {
            return {
              status: hasWarnings ? "partial" : "ok",
              ...(warningMessage ? { message: warningMessage } : {}),
              ...optionalVersioni(compilePayload.versioni),
              curaVersione: savedCure.versione,
              tentativi: compiled.tentativi,
              cura: savedCure,
              righeMotore: engineCheck.righeMotore,
              ...(warnings.length > 0
                ? { avviso: engineCheck.avviso ?? orderCheck?.avviso, avvisi: warnings }
                : {}),
              compilazione: {
                esito: "ok",
                tentativi: compiled.tentativi,
                ...compactCompileResponse(compilePayload),
              },
              ...(orderCheck !== null
                ? {
                    ordineVerificato: orderCheck.ok,
                    ...(orderFailed
                      ? {
                          idSpariti: orderCheck.idSpariti,
                          ordineRichiesto: orderCheck.ordineRichiesto,
                          ordineEffettivo: orderCheck.ordineEffettivo,
                        }
                      : {}),
                  }
                : {}),
            };
          }

          const delta = compactCompileDelta(compilePayload, {
            tentativi: compiled.tentativi,
            beforeById,
          });
          return {
            status: hasWarnings ? "partial" : "ok",
            esito: hasWarnings ? "partial" : "ok",
            ...(warningMessage ? { message: warningMessage } : {}),
            ...optionalVersioni(delta.versioni),
            curaVersione: savedCure.versione,
            cura: cureOut,
            creataIl: delta.creataIl,
            durataMs: delta.durataMs,
            ...(delta.segnaliDopo !== undefined ? { segnaliDopo: delta.segnaliDopo } : {}),
            tentativi: compiled.tentativi,
            totaleRighe: delta.totaleRighe,
            troncato: delta.troncato,
            ...("righeCambiate" in delta
              ? { righeCambiate: delta.righeCambiate }
              : { righe: delta.righe }),
            righeMotore: engineCheck.righeMotore,
            ...(warnings.length > 0
              ? { avviso: engineCheck.avviso ?? orderCheck?.avviso, avvisi: warnings }
              : {}),
            compilazione: {
              esito: "ok",
              durataMs: delta.durataMs,
              totaleRighe: delta.totaleRighe,
              tentativi: compiled.tentativi,
            },
            ...(orderCheck !== null
              ? {
                  ordineVerificato: orderCheck.ok,
                  ...(orderFailed
                    ? {
                        idSpariti: orderCheck.idSpariti,
                        ordineRichiesto: orderCheck.ordineRichiesto,
                        ordineEffettivo: orderCheck.ordineEffettivo,
                      }
                    : {}),
                }
              : {}),
          };
        });
      },
    },

    {
      name: "compila",
      label: FILM_TOOL_LABELS.compila!,
      description:
        "Esegue esplicitamente `POST /api/agent/v1/compile` sul profilo attivo senza modificare la cura (utile dopo nuovi segnali, dopo più scritture con `compila: false` o dopo una compilazione fallita). Di default restituisce un riassunto compatto (`esito`, `durataMs`, `totaleRighe`, righe senza titoli); passa `completo: true` per la home compilata intera.",
      parameters: CompileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CompileParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          // Lettura best-effort delle righe precedenti per calcolare `righeMotore`
          // senza bloccare la compilazione se `/rows` non è disponibile.
          let beforeById: Map<string, Record<string, unknown>> | undefined;
          try {
            const rowsQs = buildQuery({ profileId });
            const liveRowsPayload = await yaca.requestForInstance(
              instanceId,
              `/api/agent/v1/rows${rowsQs}`,
              { method: "GET" },
            );
            beforeById = extractLiveRowIds(liveRowsPayload).rowsById;
          } catch {
            beforeById = undefined;
          }
          const init: RequestInit = profileId
            ? { method: "POST", body: JSON.stringify({ profileId }) }
            : { method: "POST" };
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, "/api/agent/v1/compile", init),
          );
          const engineCheck = verifyEngineRowsAfterCompile({
            beforeById,
            compilePayload: payload,
          });
          const warnings = engineCheck.avviso ? [engineCheck.avviso] : [];
          if (params.completo === true) {
            return {
              ...compactCompileResponse(payload),
              status: engineCheck.hasIssues ? "partial" : "ok",
              ...(engineCheck.avviso
                ? {
                    message: engineCheck.avviso,
                    avviso: engineCheck.avviso,
                    avvisi: warnings,
                  }
                : {}),
              righeMotore: engineCheck.righeMotore,
            };
          }
          return {
            ...compactCompileDelta(payload),
            status: engineCheck.hasIssues ? "partial" : "ok",
            esito: engineCheck.hasIssues ? "partial" : "ok",
            ...(engineCheck.avviso
              ? {
                  message: engineCheck.avviso,
                  avviso: engineCheck.avviso,
                  avvisi: warnings,
                }
              : {}),
            righeMotore: engineCheck.righeMotore,
          };
        });
      },
    },

    {
      name: "segna_gusto",
      label: FILM_TOOL_LABELS.segna_gusto!,
      description:
        "Registra un fatto esplicito dell'utente come segnale dell'agente (`source: agent`, `POST /api/agent/v1/signals`): non tocca i segnali Stremio. `tipo` ∈ loved (4) | liked (3) | watched (2) | negative (0); `at` ISO 8601 opzionale. `tmdbId` accetta la chiave tipizzata (`tv:1420`, `movie:603`) oppure l'intero accompagnato da `medium` (movie|series). Non invia mai un tmdbId nudo: passa la chiave o il medium quando lo conosci (es. `chiave` dei semi, `semiChiavi` delle righe); senza nessuno dei due il tool tenta la verifica e rifiuta con `medium_ambiguo` se il titolo esiste sia come film sia come serie o se la verifica non è possibile. Usalo solo quando l'utente lo dichiara esplicitamente.",
      parameters: AddSignalParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof AddSignalParamsSchema>) {
        return runCall(async (instanceId) => {
          const resolved = await resolveSegnaleChiave(
            detail,
            instanceId,
            params.tmdbId,
            params.medium,
          );
          if (!resolved.ok) return resolved.error;

          const body: Record<string, unknown> = {
            // Sempre la chiave tipizzata (`movie:<id>` | `tv:<id>`): YACA la considera
            // autoritativa e aggiorna anche `doc.type` (serie giusta, non l'omonimo film).
            tmdbId: resolved.chiave,
            tipo: params.tipo,
            // La data del fatto: se l'utente non l'ha detta è adesso. Senza `at` YACA
            // salva il segnale senza data (`at: null`), `GET /state` tiene `segnaliDopo`
            // a 0 e la routine notturna non ricompila la home.
            at: params.at?.trim() || new Date().toISOString(),
          };
          if (params.profileId?.trim()) body.profileId = params.profileId.trim();

          return await yaca.requestForInstance(instanceId, "/api/agent/v1/signals", {
            method: "POST",
            body: JSON.stringify(body),
          });
        });
      },
    },

    {
      name: "togli_gusto",
      label: FILM_TOOL_LABELS.togli_gusto!,
      description:
        "Rimuove un segnale scritto dall'agente (`DELETE /api/agent/v1/signals?tmdbId&tipo`) senza toccare i fatti Stremio. `tmdbId` accetta la chiave tipizzata (`tv:1420`, `movie:603`) oppure l'intero accompagnato da `medium` (movie|series). Non invia mai un tmdbId nudo: senza chiave né medium il tool tenta la verifica e rifiuta con `medium_ambiguo` se il titolo è ambiguo o non verificabile, così non cancella mai il segnale del medium sbagliato.",
      parameters: RemoveSignalParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RemoveSignalParamsSchema>) {
        return runCall(async (instanceId) => {
          const resolved = await resolveSegnaleChiave(
            detail,
            instanceId,
            params.tmdbId,
            params.medium,
          );
          if (!resolved.ok) return resolved.error;

          const qs = buildQuery({
            tmdbId: resolved.chiave,
            tipo: params.tipo,
            profileId: params.profileId,
          });
          return await yaca.requestForInstance(instanceId, `/api/agent/v1/signals${qs}`, {
            method: "DELETE",
          });
        });
      },
    },

    {
      name: "ignora_seme",
      label: FILM_TOOL_LABELS.ignora_seme!,
      description:
        "Esclude un seme Stremio sbagliato dal profilo attivo (`POST /api/agent/v1/signals/ignora`) senza modificare la cronologia raw. Richiede sempre la chiave canonica tipizzata (`movie:<id>` o `tv:<id>`, es. `tv:12477`): numeri nudi, `series:` o id non validi vengono rifiutati localmente. Azione diretta (nessuna card): usala solo su richiesta esplicita dell'utente.",
      parameters: IgnoreSeedParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof IgnoreSeedParamsSchema>) {
        const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
        if (!keyCheck.ok) return keyCheck.error;
        return runCall(async (instanceId) => {
          return await yaca.ignoraSemeForInstance(instanceId, {
            chiave: keyCheck.chiave,
            motivo: params.motivo?.trim() || undefined,
            profileId: params.profileId?.trim() || undefined,
          });
        });
      },
    },

    {
      name: "togli_ignora_seme",
      label: FILM_TOOL_LABELS.togli_ignora_seme!,
      description:
        "Rimuove l'esclusione di un seme ignorato (`DELETE /api/agent/v1/signals/ignora?chiave=...`), rendendo reversibile `ignora_seme`. Richiede sempre la chiave canonica tipizzata (`movie:<id>` o `tv:<id>`, es. `tv:12477`). Azione diretta (nessuna card): usala solo su richiesta esplicita dell'utente.",
      parameters: UnignoreSeedParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof UnignoreSeedParamsSchema>) {
        const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
        if (!keyCheck.ok) return keyCheck.error;
        return runCall(async (instanceId) => {
          return await yaca.togliIgnoraSemeForInstance(instanceId, {
            chiave: keyCheck.chiave,
            profileId: params.profileId?.trim() || undefined,
          });
        });
      },
    },

    {
      name: "override_medium_seme",
      label: FILM_TOOL_LABELS.override_medium_seme!,
      description:
        "Corregge il medium di un seme risolto male (`POST /api/agent/v1/signals/override`) senza perdere il fatto raw. Accetta `{ da, a }` (entrambe chiavi canoniche `movie:<id>` | `tv:<id>`) oppure `{ chiave, medium }` (`chiave` canonica e `medium` in `movie | series | tv`), più `motivo` e `profileId` opzionali. Azione diretta (nessuna card): usala solo su richiesta esplicita dell'utente.",
      parameters: OverrideSeedMediumParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof OverrideSeedMediumParamsSchema>,
      ) {
        const hasDaA = params.da !== undefined || params.a !== undefined;
        const hasChiaveMedium = params.chiave !== undefined || params.medium !== undefined;
        if (hasDaA && hasChiaveMedium) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Usa una sola forma alla volta: `{ da, a }` oppure `{ chiave, medium }`.",
          });
        }

        const motivo = params.motivo?.trim() || undefined;
        const profileId = params.profileId?.trim() || undefined;
        const body: Record<string, unknown> = {};

        if (hasDaA) {
          if (params.da === undefined || params.a === undefined) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Per la forma `{ da, a }` devi indicare sia `da` sia `a`.",
            });
          }
          const daCheck = validateCanonicalSeedKey(params.da, "da");
          if (!daCheck.ok) return daCheck.error;
          const aCheck = validateCanonicalSeedKey(params.a, "a");
          if (!aCheck.ok) return aCheck.error;
          body.da = daCheck.chiave;
          body.a = aCheck.chiave;
        } else if (hasChiaveMedium) {
          if (params.chiave === undefined || params.medium === undefined) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message:
                "Per la forma `{ chiave, medium }` devi indicare sia `chiave` sia `medium`.",
            });
          }
          const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
          if (!keyCheck.ok) return keyCheck.error;
          if (
            params.medium !== "movie" &&
            params.medium !== "series" &&
            params.medium !== "tv"
          ) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Il campo `medium` deve essere `movie`, `series` o `tv`.",
            });
          }
          body.chiave = keyCheck.chiave;
          body.medium = params.medium;
        } else {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica `{ da, a }` (chiavi canoniche `movie:<id>`/`tv:<id>`) oppure `{ chiave, medium }`.",
          });
        }

        if (motivo) body.motivo = motivo;
        if (profileId) body.profileId = profileId;

        return runCall(async (instanceId) => {
          return await yaca.overrideMediumSemeForInstance(instanceId, body);
        });
      },
    },

    {
      name: "profili",
      label: FILM_TOOL_LABELS.profili!,
      description:
        "Elenca i profili-persona dell'account YACA (`GET /api/profilo/profili`) con `id`, `name`, `emoji`, `tipo` (`generale | anime | bambini`) e `attivo`.",
      parameters: ProfilesParamsSchema,
      async execute() {
        return runCall(async (instanceId) => {
          return await yaca.listProfilesForInstance(instanceId);
        });
      },
    },

    {
      name: "crea_profilo",
      label: FILM_TOOL_LABELS.crea_profilo!,
      description:
        "Crea un nuovo profilo-persona su YACA (`POST /api/profilo/profili`) con `nome`, `emoji` opzionale e `tipo` opzionale (`generale | anime | bambini`). Non lo attiva automaticamente e nasce senza home compilata. Usalo solo su richiesta esplicita dell'utente.",
      parameters: CreateProfileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CreateProfileParamsSchema>) {
        const nome = params.nome.trim();
        if (!nome) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Il nome del profilo è obbligatorio.",
          });
        }
        if (nome.length > YACA_PROFILE_NAME_MAX) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: `Il nome del profilo non può superare ${YACA_PROFILE_NAME_MAX} caratteri.`,
          });
        }
        const rawTipo = params.tipo as unknown;
        if (rawTipo !== undefined && !isYacaProfileTipo(rawTipo)) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: `Tipo di profilo non valido: ${String(rawTipo)}. Valori ammessi: ${YACA_PROFILE_TYPES.join(", ")}.`,
          });
        }
        const emoji = params.emoji?.trim();
        return runCall(async (instanceId) => {
          const result = await yaca.createProfileForInstance(instanceId, {
            nome,
            ...(emoji ? { emoji: emoji.slice(0, YACA_PROFILE_EMOJI_MAX) } : {}),
            ...(rawTipo !== undefined ? { tipo: rawTipo } : {}),
          });
          return {
            status: "ok",
            ...result,
            nota: "Il nuovo profilo nasce senza home compilata.",
          };
        });
      },
    },

    {
      name: "rinomina_profilo",
      label: FILM_TOOL_LABELS.rinomina_profilo!,
      description:
        "Rinomina un profilo-persona esistente (`PATCH /api/profilo/profili/:id` con il solo `nome`). Per cambiare il tipo usa `cambia_tipo_profilo`. Usalo solo su richiesta esplicita dell'utente.",
      parameters: RenameProfileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RenameProfileParamsSchema>) {
        const profileId = params.profileId.trim();
        const nome = params.nome.trim();
        if (!profileId || !nome) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` e il nuovo `nome` non vuoto.",
          });
        }
        if (nome.length > YACA_PROFILE_NAME_MAX) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: `Il nome del profilo non può superare ${YACA_PROFILE_NAME_MAX} caratteri.`,
          });
        }
        return runCall(async (instanceId) => {
          const result = await yaca.renameProfileForInstance(instanceId, profileId, {
            nome,
          });
          return {
            status: "ok",
            ...result,
          };
        });
      },
    },

    {
      name: "cambia_tipo_profilo",
      label: FILM_TOOL_LABELS.cambia_tipo_profilo!,
      description:
        "Cambia direttamente il tipo di un profilo-persona (`PATCH /api/profilo/profili/:id` con `generale | anime | bambini`) e poi compila automaticamente la home del profilo per ricostruirla col nuovo tipo (la cura salvata resta). Usalo solo su richiesta esplicita dell'utente.",
      parameters: ChangeProfileTypeParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ChangeProfileTypeParamsSchema>) {
        const profileId = params.profileId.trim();
        if (!profileId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` del profilo di cui cambiare il tipo.",
          });
        }
        const rawTipo = params.tipo as unknown;
        if (!isYacaProfileTipo(rawTipo)) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: `Tipo di profilo non valido: ${String(rawTipo)}. Valori ammessi: ${YACA_PROFILE_TYPES.join(", ")}.`,
          });
        }

        return runCall(async (instanceId) => {
          const { profiles } = await yaca.listProfilesForInstance(instanceId);
          const target = profiles.find((p) => p.id === profileId);
          if (!target) {
            return {
              status: "error",
              code: "non_trovato",
              httpStatus: 404,
              message: `Profilo non trovato: ${profileId}.`,
            };
          }
          if (target.tipo === rawTipo) {
            return {
              status: "ok",
              changed: false,
              profileId: target.id,
              name: target.name,
              tipo: target.tipo,
              message: `Il profilo "${target.name}" è già di tipo ${rawTipo}.`,
            };
          }

          const updated = await yaca.changeProfileTypeForInstance(
            instanceId,
            target.id,
            { tipo: rawTipo },
          );
          const resolvedName = updated.profilo?.name ?? target.name;
          const resolvedType = updated.profilo?.tipo ?? rawTipo;

          // YACA svuota la home al cambio tipo: ricompiliamo subito così l'utente non
          // si ritrova una home vuota dopo il cambio (la cura resta invariata).
          const compileBody = { profileId: target.id };
          const compiled = await compileWithRetry(
            () => yaca.compileForInstance(instanceId, compileBody, target.id),
            compileRetryDelaysMs,
          );
          if (!compiled.ok) {
            const attemptNote =
              compiled.tentativi > 1 ? ` dopo ${compiled.tentativi} tentativi` : "";
            return {
              status: "partial",
              changed: true,
              profileId: target.id,
              name: resolvedName,
              tipoPrecedente: target.tipo,
              tipo: resolvedType,
              activeProfileId: updated.activeProfileId,
              configVersion: updated.configVersion,
              manifestChanged: updated.manifestChanged,
              compilazione: {
                esito: "errore",
                tentativi: compiled.tentativi,
                ...toErrorInfo(compiled.error),
              },
              message: `Tipo del profilo "${resolvedName}" cambiato in "${resolvedType}", ma compilazione fallita${attemptNote}: la cura è rimasta invariata, riprova a compilare.`,
            };
          }

          const rawRows = Array.isArray(compiled.payload.righe)
            ? compiled.payload.righe
            : [];
          return {
            status: "ok",
            changed: true,
            profileId: target.id,
            name: resolvedName,
            tipoPrecedente: target.tipo,
            tipo: resolvedType,
            activeProfileId: updated.activeProfileId,
            configVersion: updated.configVersion,
            manifestChanged: updated.manifestChanged,
            compilazione: {
              esito: "ok",
              durataMs:
                typeof compiled.payload.durataMs === "number"
                  ? compiled.payload.durataMs
                  : null,
              totaleRighe: rawRows.length,
              tentativi: compiled.tentativi,
            },
            message: `Tipo del profilo "${resolvedName}" cambiato in "${resolvedType}" e home ricompilata con il nuovo tipo (la cura è rimasta invariata).`,
          };
        });
      },
    },

    {
      name: "attiva_profilo",
      label: FILM_TOOL_LABELS.attiva_profilo!,
      description:
        "Attiva un profilo-persona dell'account YACA (`POST /api/profilo/profili/:id/attiva`). Cambia il profilo attivo ovunque (Stremio, pannello e tool). Usalo solo su richiesta esplicita dell'utente.",
      parameters: ActivateProfileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ActivateProfileParamsSchema>) {
        const profileId = params.profileId.trim();
        if (!profileId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` da attivare.",
          });
        }
        return runCall(async (instanceId) => {
          const result = await yaca.activateProfileForInstance(instanceId, profileId);
          return {
            status: "ok",
            ...result,
          };
        });
      },
    },

    {
      name: "elimina_profilo",
      label: FILM_TOOL_LABELS.elimina_profilo!,
      description:
        "Elimina direttamente un profilo-persona YACA (`DELETE /api/profilo/profili/:id`) insieme a cronologia, profilo dei gusti e cura. Operazione irreversibile: usala solo su richiesta esplicita dell'utente. L'ultimo profilo dell'account non può essere eliminato.",
      parameters: DeleteProfileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof DeleteProfileParamsSchema>) {
        const profileId = params.profileId.trim();
        if (!profileId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` del profilo da eliminare.",
          });
        }

        return runCall(async (instanceId) => {
          const { profiles } = await yaca.listProfilesForInstance(instanceId);
          const target = profiles.find((p) => p.id === profileId);
          if (!target) {
            return {
              status: "error",
              code: "non_trovato",
              httpStatus: 404,
              message: `Profilo non trovato: ${profileId}.`,
            };
          }
          if (profiles.length <= 1) {
            return {
              status: "error",
              code: "richiesta_non_valida",
              httpStatus: 400,
              message:
                "L'ultimo profilo dell'account non si elimina: l'account resterebbe senza profilo.",
            };
          }

          const deleted = await yaca.deleteProfileForInstance(instanceId, target.id);
          return {
            status: "ok",
            deletedProfileId: deleted.profiloEliminato,
            name: target.name,
            activeProfileId: deleted.activeProfileId,
            remainingProfiles: deleted.profiles.length,
            configVersion: deleted.configVersion,
            manifestChanged: deleted.manifestChanged,
            message: `Profilo "${target.name}" eliminato insieme a cronologia, gusti e cura.`,
          };
        });
      },
    },

    {
      name: "visti_non_votati",
      label: FILM_TOOL_LABELS.visti_non_votati!,
      description:
        "Elenca i titoli visti (`watched`) ma non ancora votati (né `loved`/`liked`/`negative`) del profilo attivo (`GET /api/agent/v1/seeds`). Ogni voce riporta `{ chiave, tmdbId, medium, titolo, anno?, saltato? }`, con `totale` e `troncato`. Di default `ignoraSaltati` è `true` (esclude i titoli già saltati nelle card `film.voti` risolte); con `ignoraSaltati: false` li include marcati con `saltato: true`.",
      parameters: UnvotedWatchedParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof UnvotedWatchedParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const limit = clampInt(params.limit, DEFAULT_SEEDS_LIMIT, 1, MAX_SEEDS_LIMIT);
          const ignoraSaltati = params.ignoraSaltati ?? true;
          const qs = buildQuery({ profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
              method: "GET",
            }),
          );

          // Recupera eventuale `anno` dai semi grezzi senza chiamate HTTP aggiuntive.
          const yearByKey = new Map<string, string>();
          if (Array.isArray(payload.semi)) {
            for (const entry of payload.semi) {
              const rec = asRecord(entry);
              const rawAnno = rec.anno;
              const anno =
                typeof rawAnno === "string" && rawAnno.trim().length > 0
                  ? rawAnno.trim()
                  : typeof rawAnno === "number" && Number.isFinite(rawAnno)
                    ? String(rawAnno)
                    : undefined;
              if (!anno) continue;
              const rawChiave = asString(rec.chiave);
              if (rawChiave) {
                yearByKey.set(rawChiave.toLowerCase(), anno);
              } else if (typeof rec.tmdbId === "number" && rec.tmdbId > 0) {
                yearByKey.set(`#${rec.tmdbId}`, anno);
              }
            }
          }

          const { seeds, skipped, esclusiSaltati } = collectUnvotedWatchedSeeds(
            payload.semi,
            {
              profileId,
              ctx,
              database: deps.database,
              ignorati: payload.ignorati,
              ignoraSaltati,
              escludiAperti: false,
            },
          );

          const totale = seeds.length;
          const page = seeds.slice(0, limit);
          const titoli = page.map((seed) => {
            const chiave =
              seed.chiave ??
              (seed.medium ? chiaveSeme(seed.medium, seed.tmdbId) : String(seed.tmdbId));
            const anno =
              yearByKey.get(chiave.toLowerCase()) ?? yearByKey.get(`#${seed.tmdbId}`);
            const saltato = isSeedSkipped(seed, skipped);
            return {
              chiave,
              tmdbId: seed.tmdbId,
              ...(seed.medium ? { medium: seed.medium } : {}),
              titolo: seed.titolo ?? chiave,
              ...(anno ? { anno } : {}),
              ...(saltato ? { saltato: true } : {}),
            };
          });

          return {
            titoli,
            totale,
            limit,
            troncato: totale > page.length,
            ignoraSaltati,
            esclusiSaltati,
          };
        });
      },
    },

    {
      name: "proponi_voti",
      label: FILM_TOOL_LABELS.proponi_voti!,
      description:
        "Crea una card HITL `film.voti` (natura `post`, non blocca il turno) con fino a 5 titoli da votare (Amato / Piaciuto / Non mi è piaciuto / Salta). Due modalità: (1) Semi (default, senza `candidati`): legge `/api/agent/v1/seeds`, prende fino a `quanti` titoli visti non ancora votati (i più recenti) escludendo post `film.voti` aperti dello stesso profilo e, salvo `ignoraSaltati: false`, i già saltati; es. `yaca proponi_voti --quanti 5`. (2) Candidati (es. cold start): passa `candidati` (1-5 chiavi tipizzate `movie:<id>`/`tv:<id>`, `{ chiave }` o `{ tmdbId, medium? }`); non legge `/seeds`, ignora `quanti` e `medium` globale, deduplica per chiave canonica (`movie:1420` ≠ `tv:1420`) ed esclude comunque i già saltati salvo `ignoraSaltati: false`; su `medium_ambiguo` rifiuta senza creare card; es. `yaca proponi_voti --json '{\"candidati\":[\"movie:438631\",\"tv:1396\"]}'` oppure `--candidati '[\"movie:438631\",\"tv:1396\"]'`. Non scrive alcun segnale né compila finché l'utente non conferma; alla conferma scrive i segnali con chiave tipizzata e ricompila la home.",
      parameters: ProposeVotesParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ProposeVotesParamsSchema>) {
        const instanceId = ctx.instanceId;
        if (!instanceId) return missingInstanceResult();
        const profileId = params.profileId?.trim() || undefined;
        const ignoraSaltati = params.ignoraSaltati ?? true;

        try {
          if (params.candidati !== undefined) {
            const normalized = normalizeVoteCandidates(params.candidati);
            if (!normalized.ok) return normalized.error;

            // Nel ramo candidati non leggiamo `/seeds`: bastano gli esiti saltati salvati.
            const skipped = collectSkippedVoteSeeds({
              profileId,
              ctx,
              database: deps.database,
            });
            let esclusiSaltati = 0;
            const items: FilmVoteItem[] = [];
            const seenResolvedKeys = new Set<string>();

            for (const candidate of normalized.candidates) {
              if (ignoraSaltati && isVoteCandidateSkipped(candidate, skipped)) {
                esclusiSaltati += 1;
                continue;
              }

              let resolved: Awaited<ReturnType<typeof resolveVoteCardTitle>>;
              try {
                resolved = await resolveVoteCardTitle(detail, instanceId, {
                  tmdbId: candidate.tmdbId,
                  seedTitle: null,
                  medium: candidate.medium,
                });
              } catch (err) {
                if (err instanceof MediumAmbiguoError) return mediumAmbiguoResult(err);
                throw err;
              }

              // Per un candidato privo di medium iniziale il controllo sui saltati si ripete
              // dopo la risoluzione (es. `movie:1420` saltato non deve bloccare `tv:1420`).
              if (
                ignoraSaltati &&
                !candidate.medium &&
                resolved.medium &&
                skipped.keys.has(
                  chiaveSeme(resolved.medium, candidate.tmdbId).toLowerCase(),
                )
              ) {
                esclusiSaltati += 1;
                continue;
              }

              const resolvedIdentity = resolved.medium
                ? chiaveSeme(resolved.medium, candidate.tmdbId)
                : `#${candidate.tmdbId}`;
              if (seenResolvedKeys.has(resolvedIdentity)) continue;
              seenResolvedKeys.add(resolvedIdentity);

              items.push({
                tmdbId: candidate.tmdbId,
                ...(resolved.medium ? { medium: resolved.medium } : {}),
                titolo: resolved.titolo,
                anno: resolved.anno,
                poster: resolved.poster,
                choice: "salta",
              });
            }

            if (items.length === 0) {
              if (esclusiSaltati > 0) {
                return textResult({
                  status: "ok",
                  proposed: false,
                  count: 0,
                  excludedCount: 0,
                  esclusiSaltati,
                  message: `Nessun titolo nuovo da votare: ${esclusiSaltati} ${esclusiSaltati === 1 ? "titolo è già stato saltato" : "titoli sono già stati saltati"}.`,
                });
              }
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: "Nessun candidato valido rimasto dopo la deduplica.",
              });
            }

            const hitlPayload: FilmVotesPayload = {
              title:
                items.length === 1
                  ? "Vota 1 titolo visto"
                  : `Vota ${items.length} titoli visti`,
              ...(profileId ? { profileId } : {}),
              items,
            };

            const { action, deduplicated } = proposeFilmAction(
              FILM_VOTES_ACTION_TYPE,
              hitlPayload,
              filmVotesDedupeKey(hitlPayload),
            );

            const noteParts: string[] = [];
            if (esclusiSaltati > 0) noteParts.push(`${esclusiSaltati} già saltati`);
            const noteSuffix = noteParts.length > 0 ? ` (${noteParts.join(", ")})` : "";
            const quantiIgnorato = params.quanti !== undefined;
            const nota = quantiIgnorato
              ? "Nota: `quanti` viene ignorato quando sono presenti `candidati`."
              : undefined;

            return textResult({
              status: "pending_user_confirmation",
              createdActionId: action.id,
              deduplicated,
              count: items.length,
              excludedCount: 0,
              esclusiSaltati,
              ...(nota ? { nota } : {}),
              items: items.map(({ tmdbId, titolo, anno, medium }) => ({
                tmdbId,
                titolo,
                anno,
                ...(medium ? { chiave: chiaveSeme(medium, tmdbId), medium } : {}),
              })),
              summary: `Card dei voti inviata con ${items.length} ${items.length === 1 ? "titolo da votare" : "titoli da votare"}${noteSuffix}. Nessun segnale è stato scritto finché l'utente non conferma.${nota ? ` ${nota}` : ""}`,
            });
          }

          const quanti = clampInt(params.quanti, FILM_VOTES_MAX_ITEMS, 1, FILM_VOTES_MAX_ITEMS);
          const qs = buildQuery({ profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
              method: "GET",
            }),
          );
          const {
            seeds: allUniqueSeeds,
            excludedCount,
            esclusiSaltati,
          } = collectUnvotedWatchedSeeds(
            payload.semi,
            {
              profileId,
              ctx,
              database: deps.database,
              ignorati: payload.ignorati,
              ignoraSaltati,
            },
          );
          const uniqueSeeds = allUniqueSeeds.slice(0, quanti);

          if (uniqueSeeds.length === 0) {
            const reasons: string[] = [];
            if (excludedCount > 0) {
              reasons.push(
                `${excludedCount} ${excludedCount === 1 ? "titolo è già" : "titoli sono già"} in un post voti aperto`,
              );
            }
            if (esclusiSaltati > 0) {
              reasons.push(
                `${esclusiSaltati} ${esclusiSaltati === 1 ? "titolo è già stato saltato" : "titoli sono già stati saltati"}`,
              );
            }
            return textResult({
              status: "ok",
              proposed: false,
              count: 0,
              excludedCount,
              esclusiSaltati,
              message:
                reasons.length > 0
                  ? `Nessun titolo nuovo da votare: ${reasons.join(" e ")}.`
                  : "Nessun titolo visto senza voto.",
            });
          }

          // Regola unica: il medium arriva dal chiamante (`medium` del tool), dal seme
          // (`medium`/`chiave` di YACA: nessuna verifica incrociata) oppure, solo per i
          // payload vecchi senza medium, dalla verifica sul titolo del seme.
          // Se un titolo resta ambiguo il tool rifiuta senza creare la card.
          const explicitMedium = params.medium ?? null;
          const items: FilmVoteItem[] = [];
          for (const seed of uniqueSeeds) {
            const tmdbId = seed.tmdbId;
            const rawSeedTitle = seed.titolo;
            const seedMedium = seed.medium ?? null;
            let resolved: Awaited<ReturnType<typeof resolveVoteCardTitle>>;
            try {
              resolved = await resolveVoteCardTitle(detail, instanceId, {
                tmdbId,
                seedTitle: rawSeedTitle,
                medium: explicitMedium ?? seedMedium,
              });
            } catch (err) {
              if (err instanceof MediumAmbiguoError) return mediumAmbiguoResult(err);
              throw err;
            }

            items.push({
              tmdbId,
              ...(resolved.medium ? { medium: resolved.medium } : {}),
              titolo: resolved.titolo,
              anno: resolved.anno,
              poster: resolved.poster,
              choice: "salta",
            });
          }

          const hitlPayload: FilmVotesPayload = {
            title:
              items.length === 1
                ? "Vota 1 titolo visto"
                : `Vota ${items.length} titoli visti`,
            ...(profileId ? { profileId } : {}),
            items,
          };

          const { action, deduplicated } = proposeFilmAction(
            FILM_VOTES_ACTION_TYPE,
            hitlPayload,
            filmVotesDedupeKey(hitlPayload),
          );

          const noteParts: string[] = [];
          if (excludedCount > 0) noteParts.push(`${excludedCount} già in un post voti aperto`);
          if (esclusiSaltati > 0) noteParts.push(`${esclusiSaltati} già saltati`);
          const noteSuffix = noteParts.length > 0 ? ` (${noteParts.join(", ")})` : "";

          return textResult({
            status: "pending_user_confirmation",
            createdActionId: action.id,
            deduplicated,
            count: items.length,
            excludedCount,
            esclusiSaltati,
            items: items.map(({ tmdbId, titolo, anno, medium }) => ({
              tmdbId,
              titolo,
              anno,
              ...(medium ? { medium } : {}),
            })),
            summary: `Card dei voti inviata con ${items.length} ${items.length === 1 ? "titolo visto senza voto" : "titoli visti senza voto"}${noteSuffix}. Nessun segnale è stato scritto finché l'utente non conferma.`,
          });
        } catch (err) {
          return errorResult(err);
        }
      },
    },


    {
      name: "cataloghi",
      label: FILM_TOOL_LABELS.cataloghi!,
      description:
        `Legge i cataloghi del profilo attivo raggruppati come Esplora (\`GET /api/profilo/cataloghi\`): \`suggerimenti\`, \`watchlist\`, \`creazioni\`, \`tutti\`, con \`id\`, \`nome\`, \`descrizione\` (se presente sui preset), \`tipo\`, \`media\`, \`fonte\`, stato \`attivo\` e \`ordine\`. Espone anche \`attivi\` (stessa lista autorevole usata da \`attiva_catalogo\`/\`ordina_cataloghi\`), \`fissi\` (cataloghi di ricerca sempre presenti nel manifest, non disattivabili) e \`orfani\` (id attivi non risolvibili o non servibili). Supporta filtri opzionali \`q\` (cerca per nome o id su tutti i cataloghi), \`gruppo\` e \`soloAttivi\`, più paginazione per gruppo con \`offset\` (default 0) e \`limit\` (default ${MAX_CATALOGS_PER_GROUP}, max ${MAX_CATALOGS_LIMIT}) con \`totali\`, \`totaliDisponibili\` e \`troncato\`. I gruppi vuoti sono omessi.`,
      parameters: CatalogsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CatalogsParamsSchema>) {
        return runCall(async (instanceId) => {
          const explore = await yaca.getExploreForInstance(instanceId, params.profileId);
          const needle = params.q?.trim().toLowerCase() ?? "";
          const onlyActive = params.soloAttivi === true;
          const groupFilter = params.gruppo;
          const offset = clampInt(params.offset, 0, 0, Number.MAX_SAFE_INTEGER);
          const limit = clampInt(params.limit, MAX_CATALOGS_PER_GROUP, 1, MAX_CATALOGS_LIMIT);

          const gruppi: Partial<
            Record<YacaExploreGroupKey, ReturnType<typeof compactExploreEntry>[]>
          > = {};
          const totali: Partial<Record<YacaExploreGroupKey, number>> = {};
          const totaliDisponibili: Partial<Record<YacaExploreGroupKey, number>> = {};
          let troncato = false;

          for (const key of YACA_EXPLORE_GROUP_ORDER) {
            const list = explore.gruppi[key];
            if (!list || list.length === 0) continue;
            totaliDisponibili[key] = list.length;

            if (groupFilter && key !== groupFilter) continue;
            const filtered = list.filter((entry) => {
              if (onlyActive && !entry.attivo) return false;
              if (!needle) return true;
              return (
                entry.nome.toLowerCase().includes(needle) ||
                entry.id.toLowerCase().includes(needle) ||
                (entry.descrizione ? entry.descrizione.toLowerCase().includes(needle) : false)
              );
            });
            if (filtered.length === 0) continue;

            totali[key] = filtered.length;
            const page = filtered.slice(offset, offset + limit);
            if (offset + page.length < filtered.length) troncato = true;
            if (page.length > 0) gruppi[key] = page.map(compactExploreEntry);
          }

          const attivi =
            explore.attivi !== undefined
              ? explore.attivi
              : extractOrderedActiveCatalogIds(explore);

          return {
            profiloId: explore.profiloId,
            tipo: explore.tipo,
            configVersion: explore.configVersion,
            attivi,
            ...(explore.fissi !== undefined ? { fissi: explore.fissi } : {}),
            ...(explore.orfani !== undefined ? { orfani: explore.orfani } : {}),
            offset,
            limit,
            totali,
            totaliDisponibili,
            troncato,
            gruppi,
          };
        });
      },
    },

    {
      name: "valuta_cataloghi",
      label: FILM_TOOL_LABELS.valuta_cataloghi!,
      description:
        `Valuta la qualità di uno o più cataloghi Esplora prima di attivarli: usa l'endpoint nativo \`POST /api/profilo/cataloghi/valuta\` (batch 1-${MAX_EVALUATE_CATALOGS}) con fallback automatico alle anteprime se l'endpoint non è disponibile. Restituisce per ogni catalogo \`{ id, nome, totale?, votoMedio, quotaSotto7, quotaAnime, esempi: [{ titolo, anno, voto }] (fino a ${MAX_EVALUATE_EXAMPLES}), sovrapposizioneConRighe?, errore? }\`. Output compatto senza URL né token. Passa \`ids\` oppure \`gruppi\` (default: suggerimenti, watchlist, creazioni) e \`campione\` (1-${MAX_EVALUATE_SAMPLE}, default ${DEFAULT_EVALUATE_SAMPLE}).`,
      parameters: EvaluateCatalogsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof EvaluateCatalogsParamsSchema>) {
        const profileId = params.profileId?.trim() || undefined;
        const campione = clampInt(
          params.campione,
          DEFAULT_EVALUATE_SAMPLE,
          1,
          MAX_EVALUATE_SAMPLE,
        );

        return runCall(async (instanceId) => {
          const explore = await yaca.getExploreForInstance(instanceId, profileId).catch(() => null);
          const index = buildCatalogPreviewIndex(explore, null);

          const targets: Array<{ id: string; nome?: string }> = [];
          const seen = new Set<string>();
          let troncato = false;

          if (params.ids && params.ids.length > 0) {
            for (const raw of params.ids) {
              const id = raw.trim();
              if (!id || seen.has(id)) continue;
              seen.add(id);
              targets.push({ id, nome: index.get(id)?.nome });
            }
          } else {
            const requestedGroups: readonly YacaExploreGroupKey[] =
              params.gruppi && params.gruppi.length > 0
                ? params.gruppi
                : DEFAULT_EVALUATE_GROUPS;
            if (explore) {
              for (const group of requestedGroups) {
                const entries = explore.gruppi[group] ?? [];
                for (const entry of entries) {
                  if (!entry.id || seen.has(entry.id)) continue;
                  seen.add(entry.id);
                  if (targets.length >= MAX_EVALUATE_CATALOGS) {
                    troncato = true;
                    break;
                  }
                  targets.push({ id: entry.id, nome: entry.nome || entry.id });
                }
                if (troncato) break;
              }
            }
          }

          if (targets.length === 0) {
            return {
              ...(explore ? { profiloId: explore.profiloId } : {}),
              campione,
              totale: 0,
              ok: 0,
              errori: 0,
              troncato: false,
              tentativi: 0,
              cataloghi: [],
            };
          }

          const limitedTargets = targets.slice(0, MAX_EVALUATE_CATALOGS);
          if (targets.length > MAX_EVALUATE_CATALOGS) troncato = true;
          const targetIds = limitedTargets.map((t) => t.id);
          const nomeById = new Map<string, string>();
          for (const t of limitedTargets) {
            nomeById.set(t.id, t.nome ?? index.get(t.id)?.nome ?? t.id);
          }

          // Percorso nativo YACA v8 §4.18: una sola chiamata batch al posto di N anteprime.
          try {
            const nativeBody: Record<string, unknown> = { ids: targetIds };
            if (profileId) nativeBody.profileId = profileId;
            const nativeRaw = await yaca.requestForInstance(
              instanceId,
              "/api/profilo/cataloghi/valuta",
              {
                method: "POST",
                body: JSON.stringify(nativeBody),
              },
            );
            const nativeRec = asRecord(nativeRaw);
            const rawValutazioni = Array.isArray(nativeRec.valutazioni)
              ? nativeRec.valutazioni
              : null;
            if (rawValutazioni) {
              const cataloghi = rawValutazioni.map((rawItem) => {
                const item = asRecord(rawItem);
                const id = asString(item.id) ?? "";
                const nome = asString(item.nome) ?? nomeById.get(id) ?? id;
                const errore = asString(item.errore);
                if (errore) {
                  return {
                    ok: false,
                    entry: {
                      id,
                      nome,
                      votoMedio: null,
                      quotaSotto7: null,
                      quotaAnime: null,
                      esempi: [],
                      errore,
                    },
                  };
                }
                const esempi = Array.isArray(item.esempi)
                  ? item.esempi
                      .slice(0, MAX_EVALUATE_EXAMPLES)
                      .map((rawEx) => {
                        if (typeof rawEx === "string") {
                          return {
                            titolo: rawEx.trim(),
                            anno: "",
                            voto: null,
                          };
                        }
                        const ex = asRecord(rawEx);
                        const rawAnno = ex.anno ?? ex.year ?? "";
                        const anno =
                          typeof rawAnno === "string"
                            ? rawAnno.trim().slice(0, 4)
                            : typeof rawAnno === "number" && Number.isFinite(rawAnno)
                              ? String(rawAnno)
                              : "";
                        const rawVoto = ex.voto;
                        const voto =
                          typeof rawVoto === "number" && Number.isFinite(rawVoto) && rawVoto > 0
                            ? rawVoto
                            : null;
                        return {
                          titolo: asString(ex.titolo) ?? asString(ex.title) ?? "",
                          anno,
                          voto,
                        };
                      })
                      .filter((ex) => ex.titolo.length > 0)
                  : [];
                const totale =
                  typeof item.totale === "number" && Number.isFinite(item.totale)
                    ? item.totale
                    : undefined;
                const votoMedio =
                  typeof item.votoMedio === "number" && Number.isFinite(item.votoMedio)
                    ? item.votoMedio
                    : null;
                const quotaSotto7 =
                  typeof item.quotaSotto7 === "number" && Number.isFinite(item.quotaSotto7)
                    ? item.quotaSotto7
                    : null;
                const quotaAnime =
                  typeof item.quotaAnime === "number" && Number.isFinite(item.quotaAnime)
                    ? item.quotaAnime
                    : null;
                const sovrapposizione =
                  typeof item.sovrapposizioneConRighe === "number" &&
                  Number.isFinite(item.sovrapposizioneConRighe)
                    ? item.sovrapposizioneConRighe
                    : undefined;
                return {
                  ok: true,
                  entry: {
                    id,
                    nome,
                    ...(totale !== undefined ? { totale } : {}),
                    votoMedio,
                    quotaSotto7,
                    quotaAnime,
                    esempi,
                    ...(sovrapposizione !== undefined
                      ? { sovrapposizioneConRighe: sovrapposizione }
                      : {}),
                  },
                };
              });
              const ok = cataloghi.filter((o) => o.ok).length;
              const profiloIdOut =
                asString(nativeRec.profiloId) ?? (explore ? explore.profiloId : undefined);
              return {
                ...(profiloIdOut ? { profiloId: profiloIdOut } : {}),
                campione,
                totale: cataloghi.length,
                ok,
                errori: cataloghi.length - ok,
                troncato,
                tentativi: 1,
                cataloghi: cataloghi.map((o) => o.entry),
              };
            }
          } catch (err) {
            const isMissingEndpoint =
              err instanceof YacaApiError &&
              (err.httpStatus === 404 ||
                err.httpStatus === 405 ||
                err.httpStatus === 501 ||
                err.status === 404 ||
                err.status === 405 ||
                err.status === 501);
            if (!isMissingEndpoint) {
              throw err;
            }
          }

          // Fallback per server YACA precedenti a v8 senza `/api/profilo/cataloghi/valuta`.
          const liveRows = await fetchLiveRows(yaca, instanceId, profileId).catch(() => null);
          const fallbackIndex = liveRows ? buildCatalogPreviewIndex(explore, liveRows) : index;
          const liveRowCardIds = collectLiveRowCardIds(liveRows);

          const outcomes = await mapWithConcurrency(
            limitedTargets,
            PREVIEW_BATCH_CONCURRENCY,
            async (target) => {
              const preview = await executeCatalogIdPreview(yaca, instanceId, {
                id: target.id,
                profileId,
                index: fallbackIndex,
              });
              const nome = preview.nome ?? target.nome ?? target.id;
              if (!preview.ok) {
                return {
                  ok: false,
                  tentativi: preview.tentativi,
                  entry: {
                    id: target.id,
                    nome,
                    votoMedio: null,
                    quotaSotto7: null,
                    quotaAnime: null,
                    esempi: [],
                    errore: preview.code
                      ? `${preview.code}: ${preview.message ?? "Errore anteprima"}`
                      : preview.message ?? "Errore anteprima",
                  },
                };
              }
              const metrics = calcolaMetricheQualitaCatalogo(
                preview.cards ?? [],
                campione,
                liveRowCardIds,
              );
              return {
                ok: true,
                tentativi: preview.tentativi,
                entry: {
                  id: target.id,
                  nome,
                  ...(preview.total !== undefined ? { totale: preview.total } : {}),
                  ...metrics,
                },
              };
            },
          );

          const ok = outcomes.filter((o) => o.ok).length;
          const maxTentativi = outcomes.reduce((m, o) => Math.max(m, o.tentativi), 1);

          return {
            ...(explore ? { profiloId: explore.profiloId } : {}),
            campione,
            totale: outcomes.length,
            ok,
            errori: outcomes.length - ok,
            troncato,
            tentativi: maxTentativi,
            cataloghi: outcomes.map((o) => o.entry),
          };
        });
      },
    },

    {
      name: "attiva_catalogo",
      label: FILM_TOOL_LABELS.attiva_catalogo!,
      description:
        "Attiva o disattiva uno o più cataloghi sul profilo attivo (`POST /api/profilo/cataloghi/attiva`, strato manuale del profilo — NON scrive operazioni nella cura). Passa `voci: [{ id, attivo }]` per applicare più attivazioni con una sola compilazione, oppure la coppia singola `id` + `attivo`. Con `compila: false` salta `POST /api/agent/v1/compile` (per accumulare scritture e compilare alla fine); di default compila con retry breve su `409 compilazione_in_corso` e restituisce un delta compatto (`completo: true` per la home compilata intera). Usalo solo su richiesta esplicita dell'utente.",
      parameters: ToggleCatalogParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ToggleCatalogParamsSchema>) {
        const hasBatch = Array.isArray(params.voci) && params.voci.length > 0;
        const hasSingle = params.id !== undefined || params.attivo !== undefined;
        if (hasBatch && hasSingle) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Passa `voci` oppure la coppia singola `id` + `attivo`, non entrambi.",
          });
        }

        let entries: Array<{ id: string; attivo: boolean }>;
        if (hasBatch) {
          entries = params.voci!.map((v) => ({ id: v.id.trim(), attivo: v.attivo }));
          if (entries.some((v) => !v.id)) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Ogni voce in `voci` deve avere un `id` catalogo non vuoto.",
            });
          }
        } else {
          const catalogId = params.id?.trim() ?? "";
          if (!catalogId || typeof params.attivo !== "boolean") {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Indica `id` + `attivo` oppure una lista `voci: [{ id, attivo }]`.",
            });
          }
          entries = [{ id: catalogId, attivo: params.attivo }];
        }

        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const applied: Array<{ id: string; attivo: boolean }> = [];
          let lastToggleResult: Record<string, unknown> = {};

          for (const entry of entries) {
            try {
              const toggleResult = await yaca.toggleExploreCatalogForInstance(instanceId, {
                id: entry.id,
                attivo: entry.attivo,
                profileId,
              });
              lastToggleResult = { ...toggleResult };
              applied.push(entry);
            } catch (err) {
              if (applied.length === 0) throw err;
              return {
                status: "partial" as const,
                esito: "errore" as const,
                message: `Applicate ${applied.length}/${entries.length} voci: errore su "${entry.id}". Compilazione non eseguita.`,
                applicate: applied,
                fallita: { id: entry.id, attivo: entry.attivo, ...toErrorInfo(err) },
                catalogo: compactCatalogSummary(lastToggleResult),
              };
            }
          }

          const catalogoPayload = hasBatch
            ? {
                ...lastToggleResult,
                voci: applied,
                aggiornati: applied.length,
              }
            : lastToggleResult;

          return await compileAfterCatalogChange(yaca, instanceId, profileId, catalogoPayload, {
            compila: params.compila,
            completo: params.completo,
            retryDelaysMs: compileRetryDelaysMs,
          });
        });
      },
    },

    {
      name: "ordina_cataloghi",
      label: FILM_TOOL_LABELS.ordina_cataloghi!,
      description:
        "Riordina i cataloghi attivi del profilo (`POST /api/profilo/cataloghi/ordine`, strato manuale del profilo — NON scrive operazioni nella cura). Accetta anche una lista parziale: gli id attivi non citati restano in coda nell'ordine corrente. Con `compila: false` salta `POST /api/agent/v1/compile`; di default compila con retry breve su `409 compilazione_in_corso` e restituisce un delta compatto (`completo: true` per la home compilata intera). Usalo solo su richiesta esplicita dell'utente.",
      parameters: ReorderCatalogsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ReorderCatalogsParamsSchema>) {
        const ids = params.ids.map((id) => id.trim());
        if (ids.length === 0 || ids.some((id) => !id)) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Ogni elemento di `ids` deve essere un id catalogo non vuoto.",
          });
        }
        const seenIds = new Set<string>();
        const duplicates: string[] = [];
        for (const id of ids) {
          if (seenIds.has(id)) duplicates.push(id);
          else seenIds.add(id);
        }
        if (duplicates.length > 0) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: `Id duplicati in \`ids\`: ${[...new Set(duplicates)].join(", ")}.`,
          });
        }

        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          // Legge l'ordine corrente usando la lista autorevole `attivi` di YACA
          // (con fallback sui gruppi) per espandere eventuali liste parziali.
          const explore = await yaca.getExploreForInstance(instanceId, profileId);
          const attiviCorrenti =
            explore.attivi !== undefined
              ? explore.attivi
              : extractOrderedActiveCatalogIds(explore);
          const attiviSet = new Set(attiviCorrenti);
          const nonAttivi = ids.filter((id) => !attiviSet.has(id));
          if (nonAttivi.length > 0) {
            return {
              status: "error" as const,
              code: "richiesta_non_valida",
              httpStatus: 400,
              nonAttivi,
              message: `Questi cataloghi non risultano attivi sul profilo (${nonAttivi.join(", ")}): rileggi \`cataloghi\`.`,
            };
          }
          const citati = new Set(ids);
          const coda = attiviCorrenti.filter((id) => !citati.has(id));
          const finalIds = [...ids, ...coda];

          const orderResult = await yaca.reorderExploreCatalogsForInstance(instanceId, {
            ids: finalIds,
            profileId,
          });
          return await compileAfterCatalogChange(
            yaca,
            instanceId,
            profileId,
            { ...orderResult },
            {
              compila: params.compila,
              completo: params.completo,
              retryDelaysMs: compileRetryDelaysMs,
            },
          );
        });
      },
    },

    {
      name: "storico_cataloghi",
      label: FILM_TOOL_LABELS.storico_cataloghi!,
      description:
        `Legge lo storico delle modifiche ai cataloghi (\`GET /api/agent/v1/cataloghi/storico?limit=\`, max ${MAX_CATALOG_HISTORY_LIMIT}): attivazioni, riordini, riconciliazioni in compilazione e creazioni. Restituisce voci compatte \`[{ il, configVersion, origine, profilo, cambi: [{ id, da, a }] }]\` utili per l'audit.`,
      parameters: CatalogHistoryParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CatalogHistoryParamsSchema>) {
        const limit = clampInt(
          params.limit,
          DEFAULT_CATALOG_HISTORY_LIMIT,
          1,
          MAX_CATALOG_HISTORY_LIMIT,
        );
        const profileId = params.profileId?.trim() || undefined;
        return runCall(async (instanceId) => {
          const qs = new URLSearchParams({ limit: String(limit) });
          if (profileId) qs.set("profileId", profileId);
          const raw = await yaca.requestForInstance(
            instanceId,
            `/api/agent/v1/cataloghi/storico?${qs.toString()}`,
            { method: "GET" },
          );
          const rec = asRecord(raw);
          const rawList = Array.isArray(raw)
            ? raw
            : Array.isArray(rec.storico)
              ? rec.storico
              : [];
          const storico = rawList.slice(0, limit).map((entry) => {
            const e = asRecord(entry);
            const rawCambi = Array.isArray(e.cambi) ? e.cambi : [];
            const cambi = rawCambi.map((c) => {
              const cr = asRecord(c);
              return {
                id: asString(cr.id) ?? "",
                da: cr.da ?? null,
                a: cr.a ?? null,
              };
            });
            return {
              il: asString(e.il),
              configVersion: asString(e.configVersion),
              origine: asString(e.origine),
              profilo: asString(e.profilo),
              cambi,
            };
          });
          return {
            totale: storico.length,
            storico,
          };
        });
      },
    },

    {
      name: "manifest_stremio",
      label: FILM_TOOL_LABELS.manifest_stremio!,
      description:
        "Legge il manifest Stremio correntemente compilato da YACA (`GET /api/agent/v1/stremio/manifest`): `configVersion`, `versione`, `cataloghi` (`[{ id, type, nome }]`), `totale` (inclusi i fissi), `ultimaCompilazione`, `addonUrlHost` e `ultimoFetchClient` (se presente). Utile per diagnosticare «non vedo i cataloghi». Nessun URL con token.",
      parameters: ManifestStremioParamsSchema,
      async execute() {
        return runCall(async (instanceId) => {
          const raw = await yaca.requestForInstance(
            instanceId,
            "/api/agent/v1/stremio/manifest",
            { method: "GET" },
          );
          const rec = asRecord(raw);
          const cataloghi = Array.isArray(rec.cataloghi)
            ? rec.cataloghi
                .map((item) => {
                  const c = asRecord(item);
                  const id = asString(c.id);
                  if (!id) return null;
                  return {
                    id,
                    type: asString(c.type) ?? "movie",
                    nome: asString(c.nome) ?? asString(c.name) ?? id,
                  };
                })
                .filter((item): item is { id: string; type: string; nome: string } => item !== null)
            : [];
          const totale =
            typeof rec.totale === "number" && Number.isFinite(rec.totale)
              ? rec.totale
              : cataloghi.length;
          const rawHost = asString(rec.addonUrlHost);
          const addonUrlHost = rawHost ? sanitizeAddonHost(rawHost) ?? extractSafeHost(rawHost) : null;
          const ultimoFetchRaw = rec.ultimoFetchClient;
          let ultimoFetchClient: { il: string | null; userAgent: string | null } | undefined;
          if (ultimoFetchRaw && typeof ultimoFetchRaw === "object") {
            const uf = asRecord(ultimoFetchRaw);
            ultimoFetchClient = {
              il: asString(uf.il),
              userAgent: asString(uf.userAgent),
            };
          }
          return {
            configVersion: asString(rec.configVersion),
            versione: asString(rec.versione),
            cataloghi,
            totale,
            ultimaCompilazione: asString(rec.ultimaCompilazione),
            addonUrlHost,
            ...(ultimoFetchClient !== undefined ? { ultimoFetchClient } : {}),
          };
        });
      },
    },

    {
      name: "aggiorna_manifest_stremio",
      label: FILM_TOOL_LABELS.aggiorna_manifest_stremio!,
      description:
        "Forza il refresh del manifest Stremio di YACA (`POST /api/agent/v1/stremio/manifest/refresh`): alza `configVersion` e riscrive l'addon nella collezione Stremio dell'account. Restituisce `{ configVersionPrima, configVersionDopo, riscritto }`. Azione diretta senza card HITL: usala su richiesta esplicita o dopo `manifest_stremio` per risolvere «non vedo i cataloghi».",
      parameters: RefreshManifestStremioParamsSchema,
      async execute() {
        return runCall(async (instanceId) => {
          const raw = await yaca.requestForInstance(
            instanceId,
            "/api/agent/v1/stremio/manifest/refresh",
            { method: "POST" },
          );
          const rec = asRecord(raw);
          return {
            configVersionPrima: asString(rec.configVersionPrima),
            configVersionDopo: asString(rec.configVersionDopo),
            riscritto: Boolean(rec.riscritto),
          };
        });
      },
    },

    {
      name: "catalogo_manuale",
      label: FILM_TOOL_LABELS.catalogo_manuale!,
      description:
        "Elenca i cataloghi manuali («creazioni» di Esplora) del profilo attivo (`GET /api/agent/v1/cataloghi-manuali`), con `id` (`creazione_...`), `nome`, `tipo`, `titoli` (chiavi tipizzate `movie:<id>`/`tv:<id>`) e `attivo`. I cataloghi manuali sono liste fisse scelte a mano, indipendenti dalla cura e dal motore.",
      parameters: ManualCatalogListParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ManualCatalogListParamsSchema>) {
        return runCall(async (instanceId) => {
          const qs = buildQuery({ profileId: params.profileId });
          return await yaca.requestForInstance(
            instanceId,
            `/api/agent/v1/cataloghi-manuali${qs}`,
            { method: "GET" },
          );
        });
      },
    },

    {
      name: "crea_catalogo_manuale",
      label: FILM_TOOL_LABELS.crea_catalogo_manuale!,
      description:
        "Crea un catalogo manuale («creazione» di Esplora) con una lista ordinata di titoli scelti a mano (`POST /api/agent/v1/cataloghi-manuali`). Indipendente dalla cura e dal motore: non richiede né lancia compilazione automatica. Ogni titolo accetta chiave tipizzata (`movie:<id>` | `tv:<id>`) o `{ tmdbId, medium }`; i numeri nudi ambigui vengono rifiutati con `medium_ambiguo`. La creazione compare in Esplora → `creazioni` (puoi attivarla con `attiva_catalogo` o farla attivare all'utente, e vederla con `anteprima` passando l'`id`). Usalo solo su richiesta esplicita dell'utente.",
      parameters: CreateManualCatalogParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CreateManualCatalogParamsSchema>) {
        const nome = params.nome.trim();
        if (!nome) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Il campo `nome` non può essere vuoto.",
          });
        }
        return runCall(async (instanceId) => {
          const resolved = await resolveManualCatalogTitoli(detail, instanceId, params.titoli);
          if (!resolved.ok) return resolved.error;

          const body: Record<string, unknown> = {
            nome,
            tipo: params.tipo,
            titoli: resolved.titoli,
          };
          if (params.profileId?.trim()) body.profileId = params.profileId.trim();

          return await yaca.requestForInstance(instanceId, "/api/agent/v1/cataloghi-manuali", {
            method: "POST",
            body: JSON.stringify(body),
          });
        });
      },
    },

    {
      name: "aggiorna_catalogo_manuale",
      label: FILM_TOOL_LABELS.aggiorna_catalogo_manuale!,
      description:
        "Aggiorna nome, tipo e/o lista `titoli` di un catalogo manuale esistente (`PATCH /api/agent/v1/cataloghi-manuali/:id`). Passa almeno un campo tra `nome`, `tipo` e `titoli`. I titoli accettano chiavi tipizzate (`movie:<id>` | `tv:<id>`) o `{ tmdbId, medium }`; i numeri nudi ambigui vengono rifiutati con `medium_ambiguo`. Non lancia compilazione automatica: la modifica è subito riflessa nella creazione (usa `anteprima` con l'`id` per verificarla). Usalo solo su richiesta esplicita dell'utente.",
      parameters: UpdateManualCatalogParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof UpdateManualCatalogParamsSchema>) {
        const id = params.id.trim();
        if (!id) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Il campo `id` del catalogo manuale non può essere vuoto.",
          });
        }
        const hasNome = params.nome !== undefined;
        const hasTipo = params.tipo !== undefined;
        const hasTitoli = params.titoli !== undefined;
        if (!hasNome && !hasTipo && !hasTitoli) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica almeno un campo da aggiornare tra `nome`, `tipo` e `titoli`.",
          });
        }
        const nome = hasNome ? params.nome!.trim() : undefined;
        if (hasNome && !nome) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Il campo `nome` non può essere vuoto.",
          });
        }

        return runCall(async (instanceId) => {
          const body: Record<string, unknown> = {};
          if (hasNome) body.nome = nome;
          if (hasTipo) body.tipo = params.tipo;
          if (hasTitoli) {
            const resolved = await resolveManualCatalogTitoli(detail, instanceId, params.titoli!);
            if (!resolved.ok) return resolved.error;
            body.titoli = resolved.titoli;
          }
          if (params.profileId?.trim()) body.profileId = params.profileId.trim();

          return await yaca.requestForInstance(
            instanceId,
            `/api/agent/v1/cataloghi-manuali/${encodeURIComponent(id)}`,
            {
              method: "PATCH",
              body: JSON.stringify(body),
            },
          );
        });
      },
    },

    {
      name: "elimina_catalogo_manuale",
      label: FILM_TOOL_LABELS.elimina_catalogo_manuale!,
      description:
        "Elimina un catalogo manuale (`DELETE /api/agent/v1/cataloghi-manuali/:id`) e lo disattiva da tutti i profili dell'account. Azione diretta senza card HITL: usalo solo su richiesta esplicita dell'utente. Non lancia compilazione automatica.",
      parameters: DeleteManualCatalogParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof DeleteManualCatalogParamsSchema>) {
        const id = params.id.trim();
        if (!id) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Il campo `id` del catalogo manuale non può essere vuoto.",
          });
        }
        return runCall(async (instanceId) => {
          const qs = buildQuery({ profileId: params.profileId });
          return await yaca.requestForInstance(
            instanceId,
            `/api/agent/v1/cataloghi-manuali/${encodeURIComponent(id)}${qs}`,
            { method: "DELETE" },
          );
        });
      },
    },

    {
      name: "libreria",
      label: FILM_TOOL_LABELS.libreria!,
      description:
        "Legge la watchlist/libreria dell'account YACA (`GET /api/profilo/libreria`, condivisa tra i profili dell'account): restituisce `itemId` canonico (`movie:<id>`/`tv:<id>`), `rawItemId`, `tmdbId`, `medium`, `fonte`, `risoluzione` (`{ ok, motivo?, override? }`), `override` (`{ da, a, motivo, il }` quando presente), `titolo`, `tipo`, `anno`, `stato` (`in_watchlist`|`visto`) e `visto`, più il riepilogo `risoluzioniSospette` (`{ totale, esempi }`) per le voci con `risoluzione.ok === false`. La watchlist è un fatto di libreria, non un segnale dei gusti.",
      parameters: LibraryParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof LibraryParamsSchema>) {
        return runCall(async (instanceId) => {
          const limit = clampInt(params.limit, MAX_LIBRARY_ITEMS, 1, MAX_LIBRARY_ITEMS);
          const payload = await yaca.requestForInstance(instanceId, "/api/profilo/libreria", {
            method: "GET",
          });
          const rawItems = Array.isArray(payload) ? payload : [];
          const allCompacted = rawItems.map(compactLibraryItem);
          const suspicious = allCompacted.filter((item) => item.risoluzione?.ok === false);
          return {
            totale: rawItems.length,
            troncato: rawItems.length > limit,
            titoli: allCompacted.slice(0, limit),
            risoluzioniSospette: {
              totale: suspicious.length,
              esempi: suspicious
                .slice(0, MAX_SUSPICIOUS_LIBRARY_EXAMPLES)
                .map((item) => ({
                  itemId: item.itemId,
                  ...(item.rawItemId ? { rawItemId: item.rawItemId } : {}),
                  titolo: item.titolo,
                  ...(item.risoluzione?.motivo ? { motivo: item.risoluzione.motivo } : {}),
                })),
            },
          };
        });
      },
    },

    {
      name: "aggiungi_watchlist",
      label: FILM_TOOL_LABELS.aggiungi_watchlist!,
      description:
        "Aggiunge un titolo nella libreria/watchlist YACA (`POST /api/profilo/libreria`) inviando `item.id` nel formato canonico `tmdb:<tmdbId>` e `item.type` (`movie` default | `series`); YACA risolve il poster da solo. La watchlist è un fatto di libreria, non un segnale. Usalo solo su richiesta esplicita dell'utente.",
      parameters: AddWatchlistParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof AddWatchlistParamsSchema>) {
        return runCall(async (instanceId) => {
          const medium = params.medium ?? "movie";
          const titolo = params.titolo?.trim() ?? "";
          // `normalizeLibraryId` di YACA accetta `tmdb:<id>` (non `tmdb:movie:<id>`), e `resolvePoster`
          // usa `type` per interrogare DuckDB (`movies` o `tv`) quando `poster` è omesso.
          const item: Record<string, unknown> = {
            id: `tmdb:${params.tmdbId}`,
            type: medium,
            ...(titolo ? { name: titolo } : {}),
          };
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, "/api/profilo/libreria", {
              method: "POST",
              body: JSON.stringify({ item }),
            }),
          );
          const saved = asRecord(payload.item);
          const rawYear = saved.year;
          const anno =
            typeof rawYear === "string"
              ? rawYear.trim().slice(0, 4) || null
              : typeof rawYear === "number" && Number.isFinite(rawYear)
                ? String(rawYear)
                : null;
          return {
            status: "ok",
            itemId: asString(saved.itemId) ?? `tmdb:${params.tmdbId}`,
            titolo: asString(saved.name) ?? titolo,
            tipo: asString(saved.type) ?? medium,
            anno,
            poster: asString(saved.poster),
            nota: "Titolo aggiunto alla libreria (watchlist). È un fatto di libreria, non un segnale dei gusti.",
          };
        });
      },
    },

    {
      name: "togli_watchlist",
      label: FILM_TOOL_LABELS.togli_watchlist!,
      description:
        "Rimuove un titolo dalla libreria/watchlist YACA (`DELETE /api/profilo/libreria/:itemId`, soft-delete idempotente). Preferisci `itemId` letto da `libreria` (i titoli sincronizzati da Stremio usano spesso id `tt...`); altrimenti passa `tmdbId` (inviato come `tmdb:<id>`). Usalo solo su richiesta esplicita dell'utente.",
      parameters: RemoveWatchlistParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RemoveWatchlistParamsSchema>) {
        const rawItemId = params.itemId?.trim();
        const resolvedItemId = rawItemId
          ? rawItemId
          : typeof params.tmdbId === "number" &&
              Number.isSafeInteger(params.tmdbId) &&
              params.tmdbId > 0
            ? `tmdb:${params.tmdbId}`
            : "";
        if (!resolvedItemId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica `itemId` (letto da `libreria`) oppure `tmdbId` del titolo da rimuovere.",
          });
        }
        return runCall(async (instanceId) => {
          const payload = asRecord(
            await yaca.requestForInstance(
              instanceId,
              `/api/profilo/libreria/${encodeURIComponent(resolvedItemId)}`,
              { method: "DELETE" },
            ),
          );
          return {
            status: "ok",
            itemId: resolvedItemId,
            success: payload.success !== false,
            ...(params.medium ? { medium: params.medium } : {}),
            nota: "Rimozione richiesta su YACA (soft-delete idempotente). È un fatto di libreria, non un segnale.",
          };
        });
      },
    },

    {
      name: "override_item_libreria",
      label: FILM_TOOL_LABELS.override_item_libreria!,
      description:
        "Corregge la risoluzione di un item in libreria per profilo (`POST /api/profilo/libreria/:itemId/override`, YACA v5) salvando una regola di override reversibile senza mutare il documento raw di Stremio. Accetta `itemId` (id raw o chiave canonica) oppure `chiave` (`movie:<id>`|`tv:<id>`), più almeno uno tra `a` (chiave canonica di destinazione), `medium` (`movie`|`series`|`tv`) o `tmdbId`. Azione diretta (nessuna card): usala solo su richiesta esplicita dell'utente.",
      parameters: OverrideLibraryItemParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof OverrideLibraryItemParamsSchema>,
      ) {
        let targetId = "";
        if (params.itemId !== undefined) {
          const trimmed = params.itemId.trim();
          if (!trimmed) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Il campo `itemId` non può essere vuoto.",
            });
          }
          targetId = trimmed;
        }
        if (params.chiave !== undefined) {
          const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
          if (!keyCheck.ok) return keyCheck.error;
          if (targetId && targetId !== keyCheck.chiave) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message:
                "Specifica `itemId` oppure `chiave` (non due valori diversi).",
            });
          }
          targetId = keyCheck.chiave;
        }
        if (!targetId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica `itemId` oppure `chiave` (`movie:<id>`|`tv:<id>`) dell'item di libreria da correggere.",
          });
        }

        const body: Record<string, unknown> = {};
        if (params.a !== undefined) {
          const aCheck = validateCanonicalSeedKey(params.a, "a");
          if (!aCheck.ok) return aCheck.error;
          body.a = aCheck.chiave;
        }
        if (params.medium !== undefined) {
          body.medium = params.medium;
        }
        if (params.tmdbId !== undefined) {
          body.tmdbId = params.tmdbId;
        }
        if (body.a === undefined && body.medium === undefined && body.tmdbId === undefined) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica almeno uno tra `a` (chiave canonica), `medium` (`movie`|`series`|`tv`) o `tmdbId` per l'override.",
          });
        }
        const motivo = params.motivo?.trim();
        if (motivo) body.motivo = motivo;
        const profileId = params.profileId?.trim();
        if (profileId) body.profileId = profileId;

        return runCall(async (instanceId) => {
          return await yaca.overrideLibraryItemForInstance(instanceId, targetId, body);
        });
      },
    },

    {
      name: "rimuovi_item_libreria",
      label: FILM_TOOL_LABELS.rimuovi_item_libreria!,
      description:
        "Rimuove un item dalla libreria (`DELETE /api/profilo/libreria/:itemId`, YACA v5): esegue soft-delete e registra l'esclusione dai semi (`rimosso-da-libreria`). Accetta `itemId` (id raw o chiave canonica) oppure `chiave` (`movie:<id>`|`tv:<id>`). Azione diretta (nessuna card): usala solo su richiesta esplicita dell'utente.",
      parameters: RemoveLibraryItemParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof RemoveLibraryItemParamsSchema>,
      ) {
        let targetId = "";
        if (params.itemId !== undefined) {
          const trimmed = params.itemId.trim();
          if (!trimmed) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Il campo `itemId` non può essere vuoto.",
            });
          }
          targetId = trimmed;
        }
        if (params.chiave !== undefined) {
          const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
          if (!keyCheck.ok) return keyCheck.error;
          if (targetId && targetId !== keyCheck.chiave) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message:
                "Specifica `itemId` oppure `chiave` (non due valori diversi).",
            });
          }
          targetId = keyCheck.chiave;
        }
        if (!targetId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica `itemId` oppure `chiave` (`movie:<id>`|`tv:<id>`) dell'item di libreria da rimuovere.",
          });
        }
        const profileId = params.profileId?.trim() || undefined;
        return runCall(async (instanceId) => {
          return await yaca.removeLibraryItemForInstance(instanceId, targetId, profileId);
        });
      },
    },

    {
      name: "rimuovi_visti",
      label: FILM_TOOL_LABELS.rimuovi_visti!,
      description:
        "Rimuove i titoli già visti dalla libreria YACA e da Stremio (operazione distruttiva). Chiama SEMPRE prima senza `conferma` (o `conferma: false`) per leggere l'anteprima (`GET /api/profilo/libreria/visti`: quanti e quali titoli verrebbero rimossi), mostra l'anteprima e chiedi conferma in chat; solo dopo conferma esplicita richiama con `conferma: true` (`POST /api/profilo/libreria/visti`).",
      parameters: RemoveWatchedParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RemoveWatchedParamsSchema>) {
        return runCall(async (instanceId) => {
          if (params.conferma !== true) {
            const payload = asRecord(
              await yaca.requestForInstance(
                instanceId,
                "/api/profilo/libreria/visti",
                { method: "GET" },
              ),
            );
            const rawItems = Array.isArray(payload.items) ? payload.items : [];
            const count =
              typeof payload.count === "number" && Number.isFinite(payload.count)
                ? payload.count
                : rawItems.length;
            const totalRecords =
              typeof payload.totalRecords === "number" &&
              Number.isFinite(payload.totalRecords)
                ? payload.totalRecords
                : count;
            return {
              status: "preview",
              confermato: false,
              count,
              totalRecords,
              troncato: rawItems.length > MAX_WATCHED_PREVIEW_ITEMS,
              items: rawItems
                .slice(0, MAX_WATCHED_PREVIEW_ITEMS)
                .map((raw) => {
                  const item = asRecord(raw);
                  return {
                    itemId: asString(item.itemId) ?? "",
                    name: asString(item.name) ?? "",
                    type: asString(item.type) ?? "",
                  };
                }),
              message:
                count === 0
                  ? "Nessun titolo visto da rimuovere dalla libreria."
                  : `Anteprima: ${count} ${count === 1 ? "titolo visto verrebbe rimosso" : "titoli visti verrebbero rimossi"} (${totalRecords} record). Mostra l'elenco all'utente e chiedi conferma esplicita in chat prima di richiamare \`rimuovi_visti\` con \`conferma: true\`.`,
            };
          }

          const payload = asRecord(
            await yaca.requestForInstance(
              instanceId,
              "/api/profilo/libreria/visti",
              { method: "POST" },
            ),
          );
          return {
            status: "ok",
            confermato: true,
            ...payload,
          };
        });
      },
    },

    {
      name: "addon_stremio",
      label: FILM_TOOL_LABELS.addon_stremio!,
      description:
        "Legge in sola lettura gli addon installati nell'account Stremio e lo stato di YACA (`GET /api/agent/v1/stremio/addon`). Output compatto e sanificato (id, nome, versione, host, haConfig, abilitato, ordine, flags, stato YACA con `installato`/`versioneInstallata`/`versioneUltima`/`aggiornabile`): nessuna URL di installazione né token.",
      parameters: StremioAddonParamsSchema,
      async execute() {
        return runCall(async (instanceId) => {
          const data = await yaca.getStremioAddonsForInstance(instanceId);
          return {
            status: "ok",
            totaleAddon: data.addon.length,
            addon: data.addon,
            yaca: data.yaca,
            ...(data.collezioneCorrotta ? { collezioneCorrotta: true } : {}),
            ...(data.avviso ? { avviso: data.avviso } : {}),
          };
        });
      },
    },

    {
      name: "aggiorna_yaca",
      label: FILM_TOOL_LABELS.aggiorna_yaca!,
      description:
        "Installa o aggiorna l'addon YACA nell'account Stremio (`POST /api/agent/v1/stremio/addon/yaca/installa` o `.../yaca/aggiorna`). Azione diretta senza card HITL: usala solo su richiesta esplicita dell'utente. Non espone mai URL o token.",
      parameters: UpdateYacaAddonParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof UpdateYacaAddonParamsSchema>,
      ) {
        const azione = params.azione === "installa" ? "installa" : "aggiorna";
        return runCall(async (instanceId) => {
          const data =
            azione === "installa"
              ? await yaca.installYacaAddonForInstance(instanceId)
              : await yaca.updateYacaAddonForInstance(instanceId);
          return {
            status: "ok",
            success: data.success,
            azione: data.azione,
            id: data.id,
            nome: data.nome,
            versionePrecedente: data.versionePrecedente,
            versione: data.versione,
            snapshot: data.snapshot,
          };
        });
      },
    },

    {
      name: "libreria_stremio",
      label: FILM_TOOL_LABELS.libreria_stremio!,
      description:
        "Legge la libreria Stremio alla fonte (Datastore `libraryItem`, `GET /api/agent/v1/stremio/libreria`). Usa questo tool per diagnosticare item sospetti, tombstones o orfani (es. `tv:12477`) e preparare riparazioni; usa `libreria` per la vista normalizzata YACA. Supporta `soloSospetti`, paginazione (`limit`/`offset`), `diagnostica: true` e `meta: true`. Output sanificato: mai URL/token/authKey.",
      parameters: StremioLibraryParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof StremioLibraryParamsSchema>) {
        const profileId = params.profileId?.trim() || undefined;
        const limit = params.limit ?? 50;
        const offset = params.offset ?? 0;

        return runCall(async (instanceId) => {
          const payload = asRecord(
            await yaca.getStremioLibraryForInstance(instanceId, {
              soloSospetti: params.soloSospetti === true,
              limit,
              offset,
              ...(profileId ? { profileId } : {}),
            }),
          );
          const rawItems = Array.isArray(payload.items) ? payload.items : [];
          const items = rawItems.map(sanitizeStremioLibraryItem);
          const totale =
            typeof payload.totale === "number" && Number.isFinite(payload.totale)
              ? payload.totale
              : items.length;
          const totaleAccount =
            typeof payload.totaleAccount === "number" && Number.isFinite(payload.totaleAccount)
              ? payload.totaleAccount
              : totale;

          const result: Record<string, unknown> = {
            status: "ok",
            fonte: "stremio",
            totale,
            totaleAccount,
            limit:
              typeof payload.limit === "number" && Number.isFinite(payload.limit)
                ? payload.limit
                : limit,
            offset:
              typeof payload.offset === "number" && Number.isFinite(payload.offset)
                ? payload.offset
                : offset,
            soloSospetti: params.soloSospetti === true,
            items,
          };

          if (params.diagnostica === true) {
            const diag = asRecord(
              await yaca.getStremioLibraryDiagnosticsForInstance(instanceId),
            );
            result.diagnostica = {
              totale: diag.totale ?? 0,
              attivi: diag.attivi ?? 0,
              tombstones: diag.tombstones ?? 0,
              sospetti: diag.sospetti ?? 0,
              orfani: diag.orfani ?? 0,
              perMotivo: asRecord(diag.perMotivo),
            };
          }

          if (params.meta === true) {
            const meta = asRecord(
              await yaca.getStremioLibraryMetaForInstance(instanceId),
            );
            result.meta = {
              mtime: meta.mtime ?? null,
              ultimoSync: meta.ultimoSync ?? null,
              // `null` = Stremio non restituisce date plausibili (YACA v6-fix): «non lo so», non «non cambiata».
              cambiata: typeof meta.cambiata === "boolean" ? meta.cambiata : null,
            };
          }

          return result;
        });
      },
    },

    {
      name: "correggi_item_stremio",
      label: FILM_TOOL_LABELS.correggi_item_stremio!,
      description:
        "Corregge un item nella libreria Stremio alla fonte (`POST /api/agent/v1/stremio/libreria/:chiave/correggi`, es. `tv:12477` -> `movie:12477`). Scrive tramite `DatastorePut` con snapshot automatico e crea tombstone del vecchio `_id` se l'id cambia. Azione diretta: usala solo su richiesta esplicita dell'utente.",
      parameters: CorrectStremioItemParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof CorrectStremioItemParamsSchema>,
      ) {
        const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
        if (!keyCheck.ok) return keyCheck.error;
        if (params.medium === undefined && params.tmdbId === undefined) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message:
              "Indica almeno uno tra `medium` (`movie`|`series`|`tv`) o `tmdbId` per correggere l'item Stremio.",
          });
        }
        const body: {
          medium?: string;
          tmdbId?: number;
          profileId?: string;
          motivo?: string;
        } = {};
        if (params.medium !== undefined) body.medium = params.medium;
        if (params.tmdbId !== undefined) body.tmdbId = params.tmdbId;
        const profileId = params.profileId?.trim() || undefined;
        if (profileId) body.profileId = profileId;
        const motivo = params.motivo?.trim();
        if (motivo) body.motivo = motivo;

        return runCall(async (instanceId) => {
          const res = asRecord(
            await yaca.correctStremioLibraryItemForInstance(
              instanceId,
              keyCheck.chiave,
              body,
            ),
          );
          const stremio = asRecord(res.stremio);
          return {
            status: "ok",
            da: res.da ?? keyCheck.chiave,
            a: res.a ?? null,
            stremio: {
              daId: stremio.daId ?? null,
              aId: stremio.aId ?? null,
            },
            snapshot:
              res.snapshot && typeof res.snapshot === "object"
                ? sanitizeStremioSnapshot(res.snapshot)
                : (res.snapshot ?? null),
          };
        });
      },
    },

    {
      name: "rimuovi_item_stremio",
      label: FILM_TOOL_LABELS.rimuovi_item_stremio!,
      description:
        "Rimuove direttamente un item dalla libreria Stremio (`DELETE /api/agent/v1/stremio/libreria/:chiave`): scrive tombstone (`removed: true`), soft-delete locale ed esclusione dai semi. Passa `dryRun: true` per la sola anteprima senza rimuovere. Usalo solo su richiesta esplicita dell'utente.",
      parameters: RemoveStremioItemParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof RemoveStremioItemParamsSchema>,
      ) {
        const keyCheck = validateCanonicalSeedKey(params.chiave, "chiave");
        if (!keyCheck.ok) return keyCheck.error;
        const profileId = params.profileId?.trim() || undefined;
        const dryRun = params.dryRun === true;

        return runCall(async (instanceId) => {
          const res = asRecord(
            await yaca.removeStremioLibraryItemForInstance(
              instanceId,
              keyCheck.chiave,
              {
                dryRun,
                ...(profileId ? { profileId } : {}),
              },
            ),
          );

          if (dryRun) {
            const anteprima = asRecord(res.anteprima);
            const name = asString(anteprima.name) ?? asString(anteprima.titolo) ?? undefined;
            const type = asString(anteprima.type) ?? asString(anteprima.medium) ?? undefined;
            return {
              status: "preview",
              dryRun: true,
              chiave: keyCheck.chiave,
              anteprima: {
                chiave: keyCheck.chiave,
                ...(name ? { name } : {}),
                ...(type ? { type } : {}),
                azione:
                  "Tombstone su Stremio (removed: true), soft-delete locale ed esclusione dai semi",
              },
              message: `Anteprima rimozione per "${name ?? keyCheck.chiave}": nessuna modifica eseguita.`,
            };
          }

          const rawSnap = res.snapshot;
          const snapshot =
            typeof rawSnap === "string"
              ? rawSnap
              : rawSnap && typeof rawSnap === "object"
                ? (asString(asRecord(rawSnap).id) ?? asString(asRecord(rawSnap)._id))
                : null;
          return {
            status: "ok",
            dryRun: false,
            chiave: keyCheck.chiave,
            rimosso: true,
            snapshot,
            message: `Item "${keyCheck.chiave}" rimosso dalla libreria Stremio (tombstone) e dai semi del profilo.`,
          };
        });
      },
    },

    {
      name: "ripara_libreria_stremio",
      label: FILM_TOOL_LABELS.ripara_libreria_stremio!,
      description:
        "Ripara date mancanti/corrotte, tombstone senza date e campi `state`/`duration` incoerenti nella libreria Stremio (`POST /api/agent/v1/stremio/libreria/ripara`). Default: esegue subito (`dryRun: false`; YACA salva prima uno snapshot). Passa `dryRun: true` per la sola anteprima senza scrivere.",
      parameters: RepairStremioLibraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof RepairStremioLibraryParamsSchema>,
      ) {
        const dryRun = params.dryRun === true;

        return runCall(async (instanceId) => {
          const res = asRecord(
            await yaca.repairStremioLibraryForInstance(instanceId, {
              dryRun,
            }),
          );
          const { modifiche, troncato } = sanitizeStremioRepairChanges(res.modifiche);
          const riparabili =
            typeof res.riparabili === "number" && Number.isFinite(res.riparabili)
              ? res.riparabili
              : modifiche.length;
          const nonRiparabili =
            typeof res.nonRiparabili === "number" &&
            Number.isFinite(res.nonRiparabili)
              ? res.nonRiparabili
              : Array.isArray(res.nonRiparabili)
                ? res.nonRiparabili.length
                : 0;

          if (dryRun) {
            return {
              status: "preview",
              dryRun: true,
              riparabili,
              nonRiparabili,
              modifiche,
              troncato,
              message:
                riparabili === 0
                  ? "Nessun item da riparare nella libreria Stremio."
                  : `Anteprima: ${riparabili} item riparabili (${nonRiparabili} non riparabili).`,
            };
          }

          const riparati =
            typeof res.riparati === "number" && Number.isFinite(res.riparati)
              ? res.riparati
              : riparabili;
          const rawSnap = res.snapshot;
          const snapshot =
            typeof rawSnap === "string"
              ? rawSnap
              : rawSnap && typeof rawSnap === "object"
                ? (asString(asRecord(rawSnap).id) ?? asString(asRecord(rawSnap)._id))
                : null;
          return {
            status: "ok",
            dryRun: false,
            riparabili,
            riparati,
            nonRiparabili,
            modifiche,
            troncato,
            snapshot,
            message:
              riparati === 0
                ? "Nessun item da riparare nella libreria Stremio."
                : `Libreria Stremio riparata: ${riparati} item aggiornati.`,
          };
        });
      },
    },

    {
      name: "snapshot_libreria_stremio",
      label: FILM_TOOL_LABELS.snapshot_libreria_stremio!,
      description:
        "Crea o elenca gli snapshot della libreria Stremio (`POST`/`GET /api/agent/v1/stremio/libreria/snapshot`). Azione diretta (nessuna card). Output sanificato: il campo grezzo `dati` non viene mai esposto.",
      parameters: SnapshotStremioLibraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof SnapshotStremioLibraryParamsSchema>,
      ) {
        const azione = params.azione ?? "elenca";
        return runCall(async (instanceId) => {
          if (azione === "crea") {
            const causa = params.causa?.trim();
            const res = asRecord(
              await yaca.createStremioLibrarySnapshotForInstance(
                instanceId,
                causa ? { causa } : {},
              ),
            );
            return {
              status: "ok",
              azione: "crea",
              snapshot: sanitizeStremioSnapshot(res.snapshot ?? res),
            };
          }

          const res = await yaca.listStremioLibrarySnapshotsForInstance(
            instanceId,
            params.limit ?? 20,
          );
          const rawList = Array.isArray(res)
            ? res
            : Array.isArray(asRecord(res).snapshots)
              ? (asRecord(res).snapshots as unknown[])
              : [];
          return {
            status: "ok",
            azione: "elenca",
            totale: rawList.length,
            snapshots: rawList.map(sanitizeStremioSnapshot),
          };
        });
      },
    },

    {
      name: "ripristina_libreria_stremio",
      label: FILM_TOOL_LABELS.ripristina_libreria_stremio!,
      description:
        "Ripristina direttamente la libreria Stremio a uno snapshot esistente (`POST /api/agent/v1/stremio/libreria/snapshot/:id/ripristina`). Rimette gli item dello snapshot e mette a tombstone quelli aggiunti dopo. Usalo solo su richiesta esplicita dell'utente.",
      parameters: RestoreStremioLibraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof RestoreStremioLibraryParamsSchema>,
      ) {
        const snapshotId = params.snapshotId.trim();
        if (!snapshotId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `snapshotId` dello snapshot da ripristinare.",
          });
        }

        return runCall(async (instanceId) => {
          const res = asRecord(
            await yaca.restoreStremioLibrarySnapshotForInstance(
              instanceId,
              snapshotId,
            ),
          );
          const rawSnap = res.snapshot;
          const snapshot =
            typeof rawSnap === "string"
              ? rawSnap
              : rawSnap && typeof rawSnap === "object"
                ? (asString(asRecord(rawSnap).id) ?? asString(asRecord(rawSnap)._id))
                : null;
          return {
            status: "ok",
            snapshotId,
            ripristinato: true,
            snapshot,
            message: `Libreria Stremio ripristinata allo snapshot ${snapshotId}.`,
          };
        });
      },
    },

    {
      name: "gestisci_addon_stremio",
      label: FILM_TOOL_LABELS.gestisci_addon_stremio!,
      description:
        "Esegue direttamente una modifica sulla collezione addon Stremio: `abilita`, `disabilita`, `riordina`, `rimuovi`, `aggiorna`, `installa` (YACA o URL esterna) o `collezione-ripara`. Passa `dryRun: true` per anteprima sanificata senza scrivere e `force: true` solo se l'utente autorizza il superamento dello shrink guard su `rimuovi`. Non espone mai URL o token nelle risposte.",
      parameters: ManageStremioAddonParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ManageStremioAddonParamsSchema>,
      ) {
        const instanceId = ctx.instanceId;
        if (!instanceId) return missingInstanceResult();

        const { azione } = params;
        const addonId = params.id?.trim() || "";
        const rawUrl = params.url?.trim() || "";
        const dryRun = params.dryRun === true;
        const force = params.force === true;

        try {
          if (azione === "installa") {
            if (rawUrl) {
              const res = asRecord(
                await yaca.requestForInstance(
                  instanceId,
                  "/api/agent/v1/stremio/addon/installa",
                  {
                    method: "POST",
                    body: JSON.stringify(dryRun ? { url: rawUrl, dryRun: true } : { url: rawUrl }),
                  },
                ),
              );
              const anteprima = asRecord(res.anteprima);
              const snap = sanitizeSnapshotItem(res.snapshot);
              const resolvedId =
                asString(res.id) ?? asString(anteprima.id) ?? (addonId || "addon");
              const resolvedNome =
                asString(res.nome) ?? asString(anteprima.nome) ?? resolvedId;
              const versione = asString(res.versione) ?? asString(anteprima.versione);
              const host = sanitizeAddonHost(res.host ?? anteprima.host);
              const giaInstallato = anteprima.giaInstallato === true;
              const azioneEffettiva =
                asString(res.azione) ??
                asString(anteprima.azione) ??
                (giaInstallato ? "aggiorna" : "installa");
              if (dryRun) {
                return textResult({
                  status: "preview",
                  dryRun: true,
                  azione: "installa",
                  addonId: resolvedId,
                  nome: resolvedNome,
                  host,
                  versioneNuova: versione,
                  giaInstallato,
                  azioneInstallazione: azioneEffettiva,
                  message: `Anteprima: pronto per ${giaInstallato ? "aggiornare" : "installare"} "${resolvedNome}".`,
                });
              }
              return textResult({
                status: "ok",
                azione: "installa",
                addonId: resolvedId,
                nome: resolvedNome,
                host,
                versioneNuova: versione,
                azioneInstallazione: azioneEffettiva,
                snapshotId: snap?.id ?? null,
                snapshotCausa: snap?.causa ?? null,
                message: `${azioneEffettiva === "aggiorna" || azioneEffettiva === "aggiornato" ? "Addon aggiornato" : "Addon installato"}: "${resolvedNome}"${versione ? ` (v${versione})` : ""}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
              });
            }

            if (addonId && addonId !== YACA_STREMIO_ADDON_ID) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Per installare un addon esterno serve \`url\`; senza \`url\` è supportato solo YACA (\`${YACA_STREMIO_ADDON_ID}\`).`,
              });
            }
            const targetId = addonId || YACA_STREMIO_ADDON_ID;
            if (dryRun) {
              const list = sanitizeAddonListResponse(
                await yaca.requestForInstance(
                  instanceId,
                  "/api/agent/v1/stremio/addon",
                  { method: "GET" },
                ),
              );
              const giaInstallato = list.yaca?.installato === true;
              return textResult({
                status: "preview",
                dryRun: true,
                azione: "installa",
                addonId: targetId,
                nome: "YACA",
                versione: list.yaca?.versioneInstallata ?? null,
                versioneNuova: list.yaca?.versioneUltima ?? null,
                giaInstallato,
                azioneInstallazione: giaInstallato ? "aggiorna" : "installa",
                message: `Anteprima: pronto per ${giaInstallato ? "aggiornare" : "installare"} YACA.`,
              });
            }
            const res = asRecord(
              await yaca.requestForInstance(
                instanceId,
                "/api/agent/v1/stremio/addon/installa",
                {
                  method: "POST",
                  body: JSON.stringify({ id: targetId }),
                },
              ),
            );
            const snap = sanitizeSnapshotItem(res.snapshot);
            const anteprima = asRecord(res.anteprima);
            const resolvedId =
              asString(res.id) ?? asString(anteprima.id) ?? targetId;
            const resolvedNome =
              asString(res.nome) ?? asString(anteprima.nome) ?? "YACA";
            const versioneNuova =
              asString(res.versione) ?? asString(anteprima.versione) ?? null;
            const versionePrecedente = asString(res.versionePrecedente) ?? null;
            const azioneEffettiva =
              asString(res.azione) ?? asString(anteprima.azione) ?? "installa";
            const isUpdate =
              azioneEffettiva === "aggiorna" || azioneEffettiva === "aggiornato";
            return textResult({
              status: "ok",
              azione: "installa",
              addonId: resolvedId,
              nome: resolvedNome,
              versionePrecedente,
              versioneNuova,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `${isUpdate ? "Addon aggiornato" : "Addon installato"}: "${resolvedNome}"${versioneNuova ? ` (v${versioneNuova})` : ""}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            });
          }

          if (azione === "collezione-ripara") {
            if (dryRun) {
              const list = sanitizeAddonListResponse(
                await yaca.requestForInstance(
                  instanceId,
                  "/api/agent/v1/stremio/addon",
                  { method: "GET" },
                ),
              );
              return textResult({
                status: "preview",
                dryRun: true,
                azione: "collezione-ripara",
                collezioneCorrotta: list.collezioneCorrotta,
                totaleAddon: list.addon.length,
                totaleDopo: 0,
                message: "Anteprima riparazione collezione addon (reset a vuota dopo snapshot).",
              });
            }
            const res = asRecord(
              await yaca.requestForInstance(
                instanceId,
                "/api/agent/v1/stremio/addon/collezione-ripara",
                {
                  method: "POST",
                  body: JSON.stringify({ conferma: true }),
                },
              ),
            );
            const snap = sanitizeSnapshotItem(res.snapshot);
            const totale =
              typeof res.totale === "number" && Number.isFinite(res.totale)
                ? res.totale
                : 0;
            return textResult({
              status: "ok",
              azione: "collezione-ripara",
              totaleDopo: totale,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Collezione addon riparata (totale attuale: ${totale})${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            });
          }

          if (!addonId) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: `Indica \`id\` dell'addon per l'azione \`${azione}\`.`,
            });
          }

          const list = sanitizeAddonListResponse(
            await yaca.requestForInstance(
              instanceId,
              "/api/agent/v1/stremio/addon",
              { method: "GET" },
            ),
          );
          const target = list.addon.find((a) => a.id === addonId);
          if (!target) {
            return textResult({
              status: "error",
              code: "non_trovato",
              httpStatus: 404,
              message: `Addon Stremio non trovato: ${addonId}.`,
            });
          }

          if (azione === "abilita" || azione === "disabilita") {
            const abilitatoDopo = azione === "abilita";
            if (target.abilitato === abilitatoDopo) {
              return textResult({
                status: "ok",
                changed: false,
                addonId: target.id,
                nome: target.nome,
                abilitato: target.abilitato,
                message: `L'addon "${target.nome}" è già ${abilitatoDopo ? "abilitato" : "disabilitato"}.`,
              });
            }
            if (dryRun) {
              return textResult({
                status: "preview",
                dryRun: true,
                azione,
                addonId: target.id,
                nome: target.nome,
                abilitatoPrima: target.abilitato,
                abilitatoDopo,
                message: `Anteprima: pronto per ${abilitatoDopo ? "abilitare" : "disabilitare"} "${target.nome}".`,
              });
            }
            const res = asRecord(
              await yaca.requestForInstance(
                instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(target.id)}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({ abilitato: abilitatoDopo }),
                },
              ),
            );
            const clean = sanitizeAddonListResponse({ addon: res.addon ? [res.addon] : [] }).addon[0];
            const snap = sanitizeSnapshotItem(res.snapshot);
            return textResult({
              status: "ok",
              azione,
              addonId: clean?.id ?? target.id,
              nome: clean?.nome ?? target.nome,
              abilitato: clean?.abilitato ?? abilitatoDopo,
              ordine: clean?.ordine ?? target.ordine,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Addon "${clean?.nome ?? target.nome}" ${abilitatoDopo ? "abilitato" : "disabilitato"}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            });
          }

          if (azione === "riordina") {
            if (
              params.ordine === undefined ||
              !Number.isInteger(params.ordine) ||
              params.ordine < 0 ||
              params.ordine >= list.addon.length
            ) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `\`ordine\` deve essere un intero compreso tra 0 e ${Math.max(0, list.addon.length - 1)}.`,
              });
            }
            if (target.ordine === params.ordine) {
              return textResult({
                status: "ok",
                changed: false,
                addonId: target.id,
                nome: target.nome,
                ordine: target.ordine,
                message: `L'addon "${target.nome}" è già in posizione ${target.ordine + 1}.`,
              });
            }
            if (dryRun) {
              return textResult({
                status: "preview",
                dryRun: true,
                azione: "riordina",
                addonId: target.id,
                nome: target.nome,
                ordinePrima: target.ordine,
                ordineNuovo: params.ordine,
                totaleAddon: list.addon.length,
                message: `Anteprima: pronto per spostare "${target.nome}" dalla posizione ${target.ordine + 1} alla ${params.ordine + 1}.`,
              });
            }
            const res = asRecord(
              await yaca.requestForInstance(
                instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(target.id)}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({ ordine: params.ordine }),
                },
              ),
            );
            const clean = sanitizeAddonListResponse({ addon: res.addon ? [res.addon] : [] }).addon[0];
            const snap = sanitizeSnapshotItem(res.snapshot);
            const ordineFinale = clean?.ordine ?? params.ordine;
            return textResult({
              status: "ok",
              azione: "riordina",
              addonId: clean?.id ?? target.id,
              nome: clean?.nome ?? target.nome,
              ordine: ordineFinale,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Addon "${clean?.nome ?? target.nome}" spostato in posizione ${ordineFinale + 1}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            });
          }

          if (azione === "rimuovi") {
            const totalePrima = list.addon.length;
            const totaleDopo = Math.max(0, totalePrima - 1);
            const shrinkGuardRichiesto = violaShrinkGuard(totalePrima, totaleDopo);
            if (dryRun) {
              return textResult({
                status: "preview",
                dryRun: true,
                azione: "rimuovi",
                addonId: target.id,
                nome: target.nome,
                totalePrima,
                totaleDopo,
                force,
                shrinkGuardRichiesto,
                message: `Anteprima: pronto per rimuovere "${target.nome}" (${totalePrima} → ${totaleDopo})${shrinkGuardRichiesto && !force ? " — attenzione: scatterà lo shrink guard YACA" : ""}.`,
              });
            }
            const body: Record<string, unknown> = {};
            if (force) body.force = true;
            const res = asRecord(
              await yaca.requestForInstance(
                instanceId,
                `/api/agent/v1/stremio/addon/${encodeURIComponent(target.id)}`,
                {
                  method: "DELETE",
                  body: JSON.stringify(body),
                },
              ),
            );
            const snap = sanitizeSnapshotItem(res.snapshot);
            const rimosso = asString(res.rimosso) ?? target.id;
            const resPrima =
              typeof res.totalePrima === "number" && Number.isFinite(res.totalePrima)
                ? res.totalePrima
                : totalePrima;
            const resDopo =
              typeof res.totaleDopo === "number" && Number.isFinite(res.totaleDopo)
                ? res.totaleDopo
                : totaleDopo;
            return textResult({
              status: "ok",
              azione: "rimuovi",
              addonId: rimosso,
              nome: target.nome,
              rimosso,
              totalePrima: resPrima,
              totaleDopo: resDopo,
              snapshotId: snap?.id ?? null,
              snapshotCausa: snap?.causa ?? null,
              message: `Addon "${target.nome}" rimosso (${resPrima} → ${resDopo})${snap ? ` (snapshot: ${snap.id})` : ""}.`,
            });
          }

          // `azione === "aggiorna"`
          if (dryRun) {
            let versioneNuova: string | null = null;
            try {
              const salute = asRecord(
                await yaca.requestForInstance(
                  instanceId,
                  "/api/agent/v1/stremio/addon/salute",
                  { method: "GET" },
                ),
              );
              const rawHealth = Array.isArray(salute.addon) ? salute.addon : [];
              const match = rawHealth
                .map((entry, idx) => sanitizeAddonHealthItem(entry, idx))
                .find((entry) => entry?.id === target.id);
              if (match?.ok) {
                versioneNuova = match.versioneRemota;
              }
            } catch {
              // Il controllo salute è best-effort per l'anteprima versione.
            }
            return textResult({
              status: "preview",
              dryRun: true,
              azione: "aggiorna",
              addonId: target.id,
              nome: target.nome,
              versione: target.versione,
              versioneNuova,
              message: `Anteprima: pronto per aggiornare "${target.nome}"${versioneNuova ? ` (→ v${versioneNuova})` : ""}.`,
            });
          }

          const res = asRecord(
            await yaca.requestForInstance(
              instanceId,
              `/api/agent/v1/stremio/addon/${encodeURIComponent(target.id)}/aggiorna`,
              { method: "POST" },
            ),
          );
          const snap = sanitizeSnapshotItem(res.snapshot);
          const daVersione = asString(res.daVersione) ?? target.versione ?? null;
          const aVersione = asString(res.aVersione) ?? null;
          const versionText =
            daVersione && aVersione
              ? ` (${daVersione} → ${aVersione})`
              : aVersione
                ? ` (v${aVersione})`
                : "";
          return textResult({
            status: "ok",
            azione: "aggiorna",
            addonId: asString(res.id) ?? target.id,
            nome: target.nome,
            versionePrecedente: daVersione,
            versioneNuova: aVersione,
            snapshotId: snap?.id ?? null,
            snapshotCausa: snap?.causa ?? null,
            message: `Addon "${target.nome}" aggiornato${versionText}${snap ? ` (snapshot: ${snap.id})` : ""}.`,
          });
        } catch (err) {
          return errorResult(
            err instanceof YacaApiError
              ? new YacaApiError({
                  code: err.code,
                  message: sanitizeAddonMessage(err.message),
                  status: err.status,
                  kind: err.kind,
                  httpStatus: err.httpStatus,
                  details: err.details,
                })
              : err,
          );
        }
      },
    },

    {
      name: "snapshot_addon_stremio",
      label: FILM_TOOL_LABELS.snapshot_addon_stremio!,
      description:
        "Crea o elenca gli snapshot sanificati della collezione addon Stremio (`POST/GET /api/agent/v1/stremio/addon/snapshot`). Azione diretta su richiesta (nessuna card HITL): i dati grezzi con eventuali URL/token non vengono mai esposti.",
      parameters: SnapshotStremioAddonParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof SnapshotStremioAddonParamsSchema>,
      ) {
        return runCall(async (instanceId) => {
          if (params.azione === "crea") {
            const causa = params.causa?.trim()
              ? sanitizeAddonMessage(params.causa.trim()).slice(0, 120)
              : "manuale";
            const res = await yaca.requestForInstance(
              instanceId,
              "/api/agent/v1/stremio/addon/snapshot",
              {
                method: "POST",
                body: JSON.stringify({ causa }),
              },
            );
            const snapshot = sanitizeSnapshotItem(res);
            return {
              status: "ok",
              azione: "crea",
              snapshot,
              message: snapshot
                ? `Snapshot addon creato: ${snapshot.id}.`
                : "Snapshot addon creato.",
            };
          }

          const limit =
            typeof params.limit === "number" && Number.isInteger(params.limit)
              ? Math.max(1, Math.min(50, params.limit))
              : 20;
          const res = await yaca.requestForInstance(
            instanceId,
            `/api/agent/v1/stremio/addon/snapshot?limit=${encodeURIComponent(String(limit))}`,
            { method: "GET" },
          );
          const rawList = Array.isArray(res)
            ? res
            : Array.isArray(asRecord(res).snapshots)
              ? (asRecord(res).snapshots as unknown[])
              : [];
          const snapshots = rawList
            .map((entry) => sanitizeSnapshotItem(entry))
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
          return {
            status: "ok",
            azione: "elenca",
            totale: snapshots.length,
            snapshots,
          };
        });
      },
    },

    {
      name: "ripristina_addon_stremio",
      label: FILM_TOOL_LABELS.ripristina_addon_stremio!,
      description:
        "Ripristina direttamente uno snapshot della collezione addon Stremio (`POST /api/agent/v1/stremio/addon/snapshot/:id/ripristina`). YACA salva comunque uno snapshot `pre-ripristino`. Usalo solo su richiesta esplicita dell'utente.",
      parameters: RestoreStremioAddonParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof RestoreStremioAddonParamsSchema>,
      ) {
        const instanceId = ctx.instanceId;
        if (!instanceId) return missingInstanceResult();
        const snapshotId = params.snapshotId.trim();
        if (!snapshotId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `snapshotId` dello snapshot addon da ripristinare.",
          });
        }

        try {
          const res = asRecord(
            await yaca.requestForInstance(
              instanceId,
              `/api/agent/v1/stremio/addon/snapshot/${encodeURIComponent(snapshotId)}/ripristina`,
              { method: "POST" },
            ),
          );
          const restoredId = asString(res.ripristinato) ?? snapshotId;
          const rawAddonList = Array.isArray(res.addon) ? res.addon : [];
          const totale =
            typeof res.totale === "number" && Number.isFinite(res.totale)
              ? res.totale
              : rawAddonList.length;
          return textResult({
            status: "ok",
            azione: "ripristina",
            snapshotId: restoredId,
            ripristinato: restoredId,
            totaleDopo: totale,
            message: `Snapshot "${restoredId}" ripristinato (${totale} addon nella collezione; creato snapshot pre-ripristino).`,
          });
        } catch (err) {
          return errorResult(
            err instanceof YacaApiError
              ? new YacaApiError({
                  code: err.code,
                  message: sanitizeAddonMessage(err.message),
                  status: err.status,
                  kind: err.kind,
                  httpStatus: err.httpStatus,
                  details: err.details,
                })
              : err,
          );
        }
      },
    },

    {
      name: "profili_stremio",
      label: FILM_TOOL_LABELS.profili_stremio!,
      description:
        "Legge i sotto-profili Stremio dell'account (`GET /api/agent/v1/stremio/profili`, feature-detect solo Supporters) e i collegamenti con i profili YACA. Su account free o con il solo «Master Profile» restituisce `supportati: false` senza errori: in quel caso resta sui profili YACA. `pin` è solo booleano (mai il valore del PIN). Cronologia e libreria Stremio restano account-wide; i profili locali di Stremio Windows non sono raggiungibili.",
      parameters: StremioProfilesParamsSchema,
      async execute() {
        return runCall(async (instanceId) => {
          const result = await yaca.getStremioProfilesForInstance(instanceId);
          return {
            status: "ok",
            ...result,
            limitazioni:
              "Cronologia e libreria Stremio restano a livello account (non separate per sotto-profilo). I profili locali di Stremio Windows non sono raggiungibili dall'API account.",
            ...(result.supportati
              ? {}
              : {
                  nota:
                    "Sotto-profili Stremio non disponibili su questo account (richiede Stremio Supporters con più profili): resta sul modello a profili YACA.",
                }),
          };
        });
      },
    },

    {
      name: "addon_profilo_stremio",
      label: FILM_TOOL_LABELS.addon_profilo_stremio!,
      description:
        "Legge o modifica direttamente gli addon sanificati di un sotto-profilo Stremio (`GET/PUT /api/agent/v1/stremio/profili/:id/addon`). Senza `azione` (o `azione: \"leggi\"`) legge gli addon senza mai esporre `transportUrl` o token. Le scritture (`installa`, `aggiorna`, `modifica`, `rimuovi`) partono subito su richiesta esplicita; passa `dryRun: true` per la sola anteprima senza scrivere.",
      parameters: StremioProfileAddonsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof StremioProfileAddonsParamsSchema>,
      ) {
        const stremioProfiloId = params.stremioProfiloId.trim();
        if (!stremioProfiloId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `stremioProfiloId` letto da `profili_stremio`.",
          });
        }

        const azione = params.azione ?? "leggi";
        if (azione === "leggi") {
          return runCall(async (instanceId) => {
            const result = await yaca.getStremioProfileAddonsForInstance(
              instanceId,
              stremioProfiloId,
            );
            return {
              status: "ok",
              stremioProfiloId,
              ...result,
            };
          });
        }

        const dryRun = params.dryRun === true;
        return runCall(async (instanceId) => {
          const body: {
            azione: "installa" | "aggiorna" | "modifica" | "rimuovi";
            id?: string;
            url?: string;
            abilitato?: boolean;
            ordine?: number;
            force?: boolean;
            dryRun?: boolean;
          } = { azione, ...(dryRun ? { dryRun: true } : {}) };
          if (params.id?.trim()) body.id = params.id.trim();
          if (params.url?.trim()) body.url = params.url.trim();
          if (params.abilitato !== undefined) body.abilitato = params.abilitato;
          if (params.ordine !== undefined) body.ordine = params.ordine;
          if (params.force !== undefined) body.force = params.force;
          const res = await yaca.putStremioProfileAddonForInstance(
            instanceId,
            stremioProfiloId,
            body,
          );
          const safeHost = params.url?.trim() ? extractSafeHost(params.url.trim()) : null;
          return {
            status: dryRun ? "preview" : "ok",
            ...(dryRun ? { dryRun: true } : {}),
            stremioProfiloId,
            azione,
            ...(body.id ? { id: body.id } : {}),
            ...(safeHost ? { host: safeHost } : {}),
            ...res,
          };
        });
      },
    },

    {
      name: "collega_profilo_stremio",
      label: FILM_TOOL_LABELS.collega_profilo_stremio!,
      description:
        "Collega o sgancia un profilo YACA da un sotto-profilo Stremio (`PUT /api/agent/v1/profilo/profili/:profileId/stremio`). Passa `stremioProfiloId: null` per sganciare. Usalo solo su richiesta esplicita dell'utente.",
      parameters: LinkStremioProfileParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof LinkStremioProfileParamsSchema>,
      ) {
        const profileId = params.profileId.trim();
        if (!profileId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` del profilo YACA.",
          });
        }
        const stremioProfiloId =
          params.stremioProfiloId === null
            ? null
            : params.stremioProfiloId.trim();
        if (stremioProfiloId === "") {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Passa un `stremioProfiloId` non vuoto oppure `null` per sganciare.",
          });
        }
        return runCall(async (instanceId) => {
          const result = await yaca.linkYacaProfileToStremioForInstance(
            instanceId,
            profileId,
            stremioProfiloId,
          );
          return {
            status: "ok",
            ...result,
          };
        });
      },
    },

    {
      name: "duplica_profilo",
      label: FILM_TOOL_LABELS.duplica_profilo!,
      description:
        "Duplica un profilo YACA (`POST /api/profilo/profili/:profileId/duplica`). Se l'account è Stremio Supporters e si indica `stremioProfiloDestinazione`, clona anche gli addon del sotto-profilo sorgente (`append` di default o `overwrite`) e collega il nuovo profilo. Su account free restituisce `stremioAddon: { supportati: false }` senza errori.",
      parameters: DuplicateProfileParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof DuplicateProfileParamsSchema>,
      ) {
        const profileId = params.profileId.trim();
        const nome = params.nome.trim();
        if (!profileId || !nome) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` sorgente e `nome` per il nuovo profilo.",
          });
        }
        return runCall(async (instanceId) => {
          const body: {
            nome: string;
            ereditaSemiDa?: string;
            tipo?: "generale" | "anime" | "bambini";
            emoji?: string;
            stremioProfiloDestinazione?: string;
            stremioModalita?: "append" | "overwrite";
          } = { nome };
          if (params.ereditaSemiDa?.trim()) {
            body.ereditaSemiDa = params.ereditaSemiDa.trim();
          }
          if (params.tipo) body.tipo = params.tipo;
          if (params.emoji?.trim()) body.emoji = params.emoji.trim();
          if (params.stremioProfiloDestinazione?.trim()) {
            body.stremioProfiloDestinazione =
              params.stremioProfiloDestinazione.trim();
          }
          if (params.stremioModalita) {
            body.stremioModalita = params.stremioModalita;
          }
          const result = await yaca.duplicateProfileForInstance(
            instanceId,
            profileId,
            body,
          );
          return {
            status: "ok",
            ...result,
          };
        });
      },
    },
  ];
}

/**
 * Superficie tool esposta al modello (film-v10/01): un solo tool `yaca` che fa dispatch
 * server-side verso i comandi del registro senza esporre 58 schemi e descrizioni a ogni turno.
 */
export function createTools(
  ctx: ToolContext,
  deps: FilmToolsDeps,
): CustomToolDefinition[] {
  return [createYacaCliTool(createYacaCommands(ctx, deps))];
}
