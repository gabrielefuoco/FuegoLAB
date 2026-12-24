import { Type, type Static } from "typebox";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  listPendingActionsByType,
  proposePendingAction,
  type HitlDatabase,
} from "@core/hitl/propose";
import {
  MediumAmbiguoError,
  MEDIUM_AMBIGUO_CODE,
  createFilmDetailService,
  normalizeFilmMedium,
  resolveTitleMedium,
  type FilmDetailService,
  type FilmMedium,
} from "./detail";
import {
  AGENT_ROW_ID_REGEX,
  FILM_DELETE_PROFILE_ACTION_TYPE,
  FILM_EMPTY_CURE_ACTION_TYPE,
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_PROPOSAL_MAX_SEEDS,
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  PROFILE_DELETE_LOSSES,
  createFilmHitlHandlers,
  filmDeleteProfileDedupeKey,
  filmEmptyCureDedupeKey,
  filmProposalDedupeKey,
  filmVotesDedupeKey,
  type FilmDeleteProfilePayload,
  type FilmEmptyCurePayload,
  type FilmProposalPayload,
  type FilmProposalSeed,
  type FilmProposalType,
  type FilmVoteItem,
  type FilmVotesPayload,
} from "./hitlHandlers";
import {
  createFilmTopicInvalidator,
  filmCureTopics,
  filmInvalidationDatabases,
  filmProfileRenameTopics,
  type FilmTopicInvalidator,
} from "./invalidation";
import {
  YACA_EXPLORE_GROUP_ORDER,
  YACA_PROFILE_EMOJI_MAX,
  YACA_PROFILE_NAME_MAX,
  YacaApiError,
  type YacaClient,
  type YacaExploreEntry,
  type YacaExploreGroupKey,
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
  scrivi_cura: "Salvo e compilo la cura...",
  compila: "Compilo la home...",
  istantanee: "Leggo le istantanee salvate...",
  torna_istantanea: "Ripristino l'istantanea precedente...",
  segna_gusto: "Registro il segnale...",
  togli_gusto: "Rimuovo il segnale...",
  profili: "Leggo i profili dell'account...",
  crea_profilo: "Creo il profilo...",
  rinomina_profilo: "Rinomino il profilo...",
  attiva_profilo: "Cambio il profilo attivo...",
  elimina_profilo: "Preparo conferma eliminazione profilo...",
  proponi_voti: "Preparo la card dei voti...",
  proponi_modifica: "Preparo la proposta di modifica...",
  cataloghi: "Leggo i cataloghi del profilo...",
  attiva_catalogo: "Aggiorno il catalogo e compilo...",
  ordina_cataloghi: "Riordino i cataloghi e compilo...",
  libreria: "Leggo la libreria dell'account...",
  aggiungi_watchlist: "Aggiungo il titolo in watchlist...",
  togli_watchlist: "Rimuovo il titolo dalla watchlist...",
  rimuovi_visti: "Gestisco rimozione dei visti...",
};

const MAX_SEEDS = 50;
const MAX_ROWS = 24;
const MAX_ROW_NAME_CHARS = 32;
const MAX_SEEDS_PER_ROW = 20;
const MAX_TITLES_PER_ROW = 15;
const MAX_CURE_OPS = 30;
const MAX_SNAPSHOTS = 20;
const MAX_EXPLAIN_CONTRIBUTIONS = 25;
const MAX_NEIGHBORS_K = 100;
const DEFAULT_NEIGHBORS_K = 20;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 15;
const MAX_PREVIEW_CARDS = 20;
const MAX_CATALOGS_PER_GROUP = 50;
const MAX_LIBRARY_ITEMS = 60;
const MAX_WATCHED_PREVIEW_ITEMS = 60;

const OptionalProfileId = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      "Id del profilo YACA opzionale. Se omesso, YACA usa il profilo attivo dell'account.",
  }),
);

const StateParamsSchema = Type.Object({
  profileId: OptionalProfileId,
});

const SeedsParamsSchema = Type.Object({
  profileId: OptionalProfileId,
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: MAX_SEEDS,
      description: `Numero massimo di semi da restituire (default e max ${MAX_SEEDS}).`,
    }),
  ),
});

const RowsParamsSchema = Type.Object({
  profileId: OptionalProfileId,
  maxTitoliPerRiga: Type.Optional(
    Type.Number({
      minimum: 0,
      maximum: MAX_TITLES_PER_ROW,
      description: `Numero massimo di titoli inclusi per riga (default e max ${MAX_TITLES_PER_ROW}). Usa 0 per avere solo nomi e conteggi.`,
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
        "Id della riga dell'istantanea viva da cui prendere i semi (alternativo o prioritario rispetto a `semi`).",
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
      description: "Id catalogo o preset di cui generare l'anteprima.",
    }),
  ),
  type: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description: "Tipo di contenuto dell'anteprima: movie (default) o series.",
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

const SeedListSchema = Type.Array(SeedIdSchema, {
  minItems: 1,
  maxItems: MAX_SEEDS_PER_ROW,
  description: `Lista non vuota di tmdbId unici (max ${MAX_SEEDS_PER_ROW} semi per riga).`,
});

/**
 * Riferimento a un titolo nei parametri dei tool: `tmdbId` nudo (retrocompatibile) oppure
 * `{ tmdbId, medium }`. Il medium esplicito evita la verifica incrociata tra film e serie
 * (un tmdbId può esistere su entrambi i cataloghi con titoli diversi, es. 1420).
 */
const SeedRefSchema = Type.Union([
  SeedIdSchema,
  Type.Object(
    {
      tmdbId: SeedIdSchema,
      medium: Type.Optional(FilmMediumSchema),
    },
    { additionalProperties: false },
  ),
]);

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
        op: Type.Literal("riga.semi"),
        rowId: RowIdSchema,
        aggiungi: Type.Optional(
          Type.Array(SeedIdSchema, {
            maxItems: MAX_SEEDS_PER_ROW,
            description: `tmdbId da aggiungere alla riga dell'agente (max ${MAX_SEEDS_PER_ROW}).`,
          }),
        ),
        togli: Type.Optional(
          Type.Array(SeedIdSchema, {
            maxItems: MAX_SEEDS_PER_ROW,
            description: `tmdbId da togliere dalla riga dell'agente (max ${MAX_SEEDS_PER_ROW}).`,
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
        op: Type.Literal("riga.sposta"),
        seme: SeedIdSchema,
        da: RowIdSchema,
        a: RowIdSchema,
      },
      {
        additionalProperties: false,
        description:
          "Macro: sposta un seme dalla riga `da` alla riga `a` (`da` diversa da `a`).",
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
          "Riporta tutto all'automatico. Deve essere l'unica operazione della richiesta: `scrivi_cura` non la scrive subito, apre una card di conferma (`film.svuota_cura`) da aspettare con `hitl_wait`.",
      },
    ),
  ],
  {
    description:
      "Una delle 10 operazioni ammesse della cura (lista chiusa, campo discriminante `op`).",
  },
);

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
  profileId: OptionalProfileId,
});

const CompileParamsSchema = Type.Object({
  profileId: OptionalProfileId,
});

const SnapshotsParamsSchema = Type.Object({
  profileId: OptionalProfileId,
});

const ActivateSnapshotParamsSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    maxLength: 128,
    description: "Id opaco dell'istantanea da riattivare (es. `ist_...`), letto con `istantanee`.",
  }),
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
  tmdbId: SeedIdSchema,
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
  tmdbId: SeedIdSchema,
  tipo: SignalTypeSchema,
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium del titolo (movie o series). YACA rimuove il segnale per tmdbId: qui serve solo a dichiarare il titolo.",
    }),
  ),
  profileId: OptionalProfileId,
});

const ProfilesParamsSchema = Type.Object({});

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
      "Id del profilo per cui proporre la card di conferma eliminazione (leggilo con `profili`). NON elimina subito.",
  }),
});

const ProposeVotesParamsSchema = Type.Object({
  quanti: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: FILM_VOTES_MAX_ITEMS,
      description: `Numero massimo di titoli visti senza voto da includere nella card (1-${FILM_VOTES_MAX_ITEMS}, default ${FILM_VOTES_MAX_ITEMS}).`,
    }),
  ),
  medium: Type.Optional(
    Type.Union([Type.Literal("movie"), Type.Literal("series")], {
      description:
        "Medium esplicito dei titoli della card: se lo dichiari non serve la verifica incrociata (utile dopo un rifiuto medium_ambiguo).",
    }),
  ),
  profileId: OptionalProfileId,
});

const ProposeChangeParamsSchema = Type.Object({
  tipo: Type.Union(
    [
      Type.Literal("crea"),
      Type.Literal("rinomina"),
      Type.Literal("stato"),
      Type.Literal("ordina"),
      Type.Literal("separa"),
    ],
    {
      description:
        "Tipo di proposta spontanea: crea (nuova riga), rinomina, stato (accendi/spegni), ordina (sposta posizione) oppure separa (estrae un sottoinsieme di semi da una riga, anche del motore, in una nuova riga dell'agente).",
    },
  ),
  rowId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Id della riga viva da modificare (obbligatorio per rinomina, stato, ordina e separa; opzionale nel formato r_<id> per crea).",
    }),
  ),
  nome: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_ROW_NAME_CHARS,
      description: `Nome proposto per la riga (obbligatorio per crea, rinomina e separa, max ${MAX_ROW_NAME_CHARS} caratteri).`,
    }),
  ),
  semi: Type.Optional(
    Type.Array(SeedRefSchema, {
      minItems: 1,
      maxItems: FILM_PROPOSAL_MAX_SEEDS,
      description: `Lista di semi unici (obbligatoria per crea e separa, 1-${FILM_PROPOSAL_MAX_SEEDS} semi): ogni elemento è un tmdbId oppure { tmdbId, medium } (movie|series). Passa il medium esplicito quando lo conosci (dai risultati di \`cerca\`/\`righe\`/\`semi\`): senza medium un id condiviso tra film e serie viene rifiutato. Per separa deve essere un sottoinsieme proprio dei semi della riga (almeno 1 resta nella riga sorgente). Per rinomina/stato/ordina vengono letti dalla riga viva.`,
    }),
  ),
  acceso: Type.Optional(
    Type.Boolean({
      description:
        "Obbligatorio per tipo='stato': true per accendere la riga, false per spegnerla.",
    }),
  ),
  posizione: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_ROWS,
      description: `Posizione 1-based proposta (obbligatoria per ordina, opzionale per crea, 1-${MAX_ROWS}).`,
    }),
  ),
  motivo: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 280,
      description:
        "Breve motivazione in italiano mostrata nella card (es. 'Hai amato molti thriller di recente').",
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
  profileId: OptionalProfileId,
});

const ToggleCatalogParamsSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    maxLength: 256,
    description: "Id del catalogo letto con `cataloghi`.",
  }),
  attivo: Type.Boolean({
    description:
      "true per attivare il catalogo sul profilo, false per disattivarlo.",
  }),
  profileId: OptionalProfileId,
});

const ReorderCatalogsParamsSchema = Type.Object({
  ids: Type.Array(Type.String({ minLength: 1, maxLength: 256 }), {
    maxItems: MAX_CATALOGS_PER_GROUP,
    description:
      "Permutazione esatta degli id dei cataloghi attivi del profilo (leggila con `cataloghi`).",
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

const RemoveWatchedParamsSchema = Type.Object({
  conferma: Type.Optional(
    Type.Boolean({
      description:
        "false o omesso (default): restituisce solo l'anteprima (`GET /api/profilo/libreria/visti`) senza rimuovere nulla. true: esegue la rimozione definitiva (`POST /api/profilo/libreria/visti`) solo dopo conferma esplicita dell'utente in chat.",
    }),
  ),
});

export interface FilmToolsDeps {
  yaca: YacaClient;
  detail?: FilmDetailService;
  /** Database HITL opzionale (usato nei test per isolare `proposePendingAction`). */
  database?: HitlDatabase;
  /**
   * Invalidatore dei topic HITL (ticket film-v2/04). Assente = lo costruisce `createTools`
   * con il `database` delle deps (o il db Core di default in produzione).
   */
  invalidateTopics?: FilmTopicInvalidator;
}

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

function hintForYacaError(err: YacaApiError): string | undefined {
  if (err.kind === "secret_missing") {
    return "L'account YACA non è ancora collegato: invita l'utente a collegarlo dal pannello laterale.";
  }
  if (err.kind === "auth") {
    return "Il token YACA è scaduto o revocato: invita l'utente a scollegare e ricollegare l'account dal pannello.";
  }
  if (err.code === "conflitto_versione") {
    return "La cura è cambiata nel frattempo: rileggila con `cura` per ottenere la versione aggiornata e riprova.";
  }
  if (err.code === "compilazione_in_corso") {
    return "È già in corso una compilazione o attivazione per questo profilo: riprova tra poco, la home precedente resta online.";
  }
  if (err.kind === "timeout" || err.kind === "unreachable") {
    return "YACA o il motore a grafo non rispondono ora: dillo all'utente senza inventare titoli o stati.";
  }
  if (err.status === 404) {
    return "Profilo, riga, istantanea o risorsa inesistente su YACA.";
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
    totaleTitoli: rawTitoli.length,
    titoliTroncati: rawTitoli.length > maxTitoli,
    titoli: rawTitoli.slice(0, maxTitoli),
  };
}

function compactCureResponse(payload: Record<string, unknown>) {
  const rawOps = Array.isArray(payload.operazioni) ? payload.operazioni : [];
  return {
    ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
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
    ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
    id: payload.id ?? null,
    creataIl: payload.creataIl ?? null,
    durataMs: payload.durataMs ?? null,
    totaleRighe: rawRows.length,
    troncato: rawRows.length > MAX_ROWS,
    righe: rawRows.slice(0, MAX_ROWS).map((entry) => compactRow(entry, MAX_TITLES_PER_ROW)),
  };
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
    id: asString(c.id) ?? "",
    titolo,
    anno,
    poster: asString(c.poster),
    type: c.type === "series" || c.type === "tv" ? "series" : "movie",
    ...(voto !== undefined ? { voto } : {}),
    ...(durata !== undefined ? { durata } : {}),
    ...(typeof c.badgeIta === "boolean" ? { badgeIta: c.badgeIta } : {}),
  };
}

function compactSearchItem(raw: unknown) {
  const item = asRecord(raw);
  const out: Record<string, unknown> = {};
  for (const key of [
    "id",
    "tmdbId",
    "titolo",
    "title",
    "name",
    "tipo",
    "type",
    "medium",
    "anno",
    "year",
    "releaseInfo",
    "poster",
    "voto",
    "vote_average",
  ]) {
    if (item[key] !== undefined && item[key] !== null) {
      out[key] = item[key];
    }
  }
  return Object.keys(out).length > 0 ? out : item;
}

function compactExploreEntry(entry: YacaExploreEntry) {
  return {
    id: entry.id,
    nome: entry.nome,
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
  const titolo = asString(item.name) ?? asString(item.titolo) ?? "";
  const tipo = asString(item.type) ?? asString(item.tipo) ?? "";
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

  return {
    itemId,
    titolo,
    tipo,
    anno,
    stato,
    visto,
    ...(tmdbId !== undefined ? { tmdbId } : {}),
    ...(rating !== undefined ? { rating } : {}),
  };
}

function compactProposalTitle(
  tipo: FilmProposalType,
  nome: string,
  nomeAttuale: string | undefined,
  acceso: boolean | undefined,
  posizione: number | undefined,
): string {
  const clip = (s: string, max: number) =>
    s.length > max ? `${s.slice(0, max - 1)}…` : s;
  const label = clip(nomeAttuale?.trim() || nome.trim() || "riga", 28);
  let raw = "";
  if (tipo === "crea") raw = `Nuova riga "${clip(nome.trim(), 32)}"`;
  else if (tipo === "rinomina")
    raw = `Rinomina "${label}" in "${clip(nome.trim(), 24)}"`;
  else if (tipo === "stato")
    raw = `${acceso === false ? "Spegni" : "Accendi"} riga "${label}"`;
  else if (tipo === "separa")
    raw = `Separa "${clip(nome.trim(), 24)}" da "${label}"`;
  else
    raw =
      posizione !== undefined
        ? `Sposta "${label}" alla posizione ${posizione}`
        : `Riordina "${label}"`;
  return raw.slice(0, 80);
}

/** Riferimento a un titolo come lo passa l'agente: `tmdbId` nudo o `{ tmdbId, medium }`. */
interface SeedRef {
  tmdbId: number;
  medium?: FilmMedium;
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
 * Normalizza i `semi` ricevuti dal chiamante (interi o `{ tmdbId, medium }`).
 * I duplicati sono rifiutati con lo stesso messaggio storico, così i test e l'agente
 * continuano a leggere lo stesso errore.
 */
function parseSeedRefs(
  rawSemi: readonly unknown[],
): { ok: true; refs: SeedRef[] } | { ok: false; message: string } {
  const refs: SeedRef[] = [];
  const seen = new Set<number>();
  for (const raw of rawSemi) {
    let tmdbId: unknown = raw;
    let medium: FilmMedium | undefined;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>;
      tmdbId = rec.tmdbId;
      if (rec.medium !== undefined && rec.medium !== null) {
        const parsed = normalizeFilmMedium(rec.medium);
        if (!parsed) {
          return {
            ok: false,
            message: `Medium non valido per il seme TMDB ${String(rec.tmdbId)}: usa movie oppure series.`,
          };
        }
        medium = parsed;
      }
    }
    if (typeof tmdbId !== "number" || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
      return { ok: false, message: `Seme non valido: ${String(tmdbId)}.` };
    }
    if (seen.has(tmdbId)) {
      return { ok: false, message: `Seme duplicato nella proposta: TMDB ${tmdbId}.` };
    }
    seen.add(tmdbId);
    refs.push({ tmdbId, ...(medium ? { medium } : {}) });
  }
  return { ok: true, refs };
}

/**
 * Arricchisce i semi di una card `film.proposta` con titolo, anno, poster e medium.
 *
 * Perché passa da `resolveTitleMedium`: ogni seme porta con sé il medium con cui è stato
 * letto, altrimenti la card mostra il poster di *Breakfast on Pluto* al posto di *New Girl*.
 * - medium esplicito (riga dell'istantanea o `{ tmdbId, medium }`) → nessuna verifica;
 *   se la scheda manca si degrada al solo `TMDB <id>` (come prima);
 * - medium assente → verifica incrociata; se è ambiguo lancia `MediumAmbiguoError` e il
 *   tool rifiuta la proposta invece di indovinare.
 */
async function enrichProposalSeeds(
  detail: FilmDetailService,
  instanceId: string,
  refs: readonly SeedRef[],
  rowMedium?: FilmMedium,
): Promise<FilmProposalSeed[]> {
  const out: FilmProposalSeed[] = [];

  for (const ref of refs) {
    const explicit = ref.medium ?? rowMedium ?? null;
    try {
      const resolved = await resolveTitleMedium(detail, instanceId, ref.tmdbId, {
        medium: explicit,
      });
      out.push({
        tmdbId: ref.tmdbId,
        medium: resolved.medium,
        titolo: resolved.detail?.titolo || `TMDB ${ref.tmdbId}`,
        anno: resolved.detail?.anno ?? null,
        poster: resolved.detail?.poster ?? null,
      });
    } catch (err) {
      if (err instanceof MediumAmbiguoError) throw err;
      // Con un medium esplicito il degrado al solo id è sicuro: nessun rischio di poster
      // sbagliato. Senza medium, un errore infra non permette di determinarlo: si risale.
      if (!explicit) throw err;
      out.push({
        tmdbId: ref.tmdbId,
        medium: explicit,
        titolo: `TMDB ${ref.tmdbId}`,
        anno: null,
        poster: null,
      });
    }
  }

  return out;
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
) {
  // Attivazione e ordine dei cataloghi modificano lo strato manuale del profilo (non la cura):
  // senza `POST /compile` l'istantanea viva e la Home resterebbero alla versione precedente.
  try {
    const compileBody = profileId ? { profileId } : undefined;
    const compilePayload = asRecord(
      await yaca.compileForInstance(instanceId, compileBody),
    );
    return {
      status: "ok" as const,
      ...(compilePayload.versioni !== undefined
        ? { versioni: compilePayload.versioni }
        : {}),
      catalogo,
      compilazione: {
        esito: "ok" as const,
        ...compactCompileResponse(compilePayload),
      },
    };
  } catch (compileErr) {
    return {
      status: "partial" as const,
      message:
        "Catalogo aggiornato, compilazione fallita: la home precedente resta online.",
      catalogo,
      compilazione: {
        esito: "errore" as const,
        ...toErrorInfo(compileErr),
      },
    };
  }
}

/**
 * Crea i tool di lettura (ticket 03) e scrittura (ticket 04) verso YACA per l'agente `yaca`.
 */
export function createTools(
  ctx: ToolContext,
  deps: FilmToolsDeps,
): CustomToolDefinition[] {
  const { yaca } = deps;
  const detail = deps.detail ?? createFilmDetailService({ yaca });

  /**
   * Dopo una scrittura **riuscita** dell'agente: gli stessi topic delle card HITL, così il
   * Core scade le proposte che nel frattempo non descrivono più la realtà (ticket film-v2/04).
   * Mai un errore: l'invalidazione è un effetto collaterale, la scrittura è già avvenuta.
   */
  const invalidateTopics: FilmTopicInvalidator =
    deps.invalidateTopics ??
    createFilmTopicInvalidator({
      databases: filmInvalidationDatabases(deps.database),
      // I topic si leggono dagli handler del plugin: nessun I/O, solo la loro `topics()`.
      hitlHandlers: createFilmHitlHandlers({ yaca }),
    });

  /**
   * Invalida i topic toccati da una scrittura riuscita. L'istanza è quella della chat
   * (`chatInstanceId`), la stessa con cui nascono le proposte: una chat senza istanza
   * produce proposte con `instance_id` nullo e qui si confronta con null, come il Core.
   */
  const invalidateAfterWrite = (topics: string[]) => {
    invalidateTopics({
      userId: ctx.userId,
      instanceId: ctx.chatInstanceId ?? null,
      topics,
    });
  };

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
        "Legge lo stato compatto del profilo attivo (o di `profileId`): profilo (id, nome, tipo, attivo), conteggi dei semi, elenco sintetico delle righe con conteggio semi e stato, versione della cura, esito dell'ultima compilazione, `segnaliDopo` e versioni del grafo.",
      parameters: StateParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof StateParamsSchema>) {
        return runCall(async (instanceId) => {
          const qs = buildQuery({ profileId: params.profileId });
          return await yaca.requestForInstance(instanceId, `/api/agent/v1/state${qs}`, {
            method: "GET",
          });
        });
      },
    },

    {
      name: "semi",
      label: FILM_TOOL_LABELS.semi!,
      description:
        "Legge i semi del profilo attivo (titoli visti, amati, piaciuti o in libreria): per ogni titolo restituisce `tmdbId`, `titolo`, `tipo` (loved|liked|watched|library), `peso`, `sorgente` (agent|stremio|manuale) e `at`.",
      parameters: SeedsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof SeedsParamsSchema>) {
        return runCall(async (instanceId) => {
          const limit = clampInt(params.limit, MAX_SEEDS, 1, MAX_SEEDS);
          const qs = buildQuery({ profileId: params.profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
              method: "GET",
            }),
          );
          const rawSeeds = Array.isArray(payload.semi) ? payload.semi : [];
          return {
            ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
            totale: rawSeeds.length,
            troncato: rawSeeds.length > limit,
            semi: rawSeeds.slice(0, limit),
          };
        });
      },
    },

    {
      name: "righe",
      label: FILM_TOOL_LABELS.righe!,
      description:
        "Legge le righe dell'istantanea viva con i titoli dentro: `rowId`, `nome`, `ordine`, `origine` (motore|agente), `stato` (accesa|spenta), `medium`, `semi`, `totaleTitoli` e i `titoli` (troncati per compattezza).",
      parameters: RowsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RowsParamsSchema>) {
        return runCall(async (instanceId) => {
          const maxTitoli = clampInt(
            params.maxTitoliPerRiga,
            MAX_TITLES_PER_ROW,
            0,
            MAX_TITLES_PER_ROW,
          );
          const qs = buildQuery({ profileId: params.profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/rows${qs}`, {
              method: "GET",
            }),
          );
          const rawRows = Array.isArray(payload.righe) ? payload.righe : [];
          const righe = rawRows.slice(0, MAX_ROWS).map((entry) => compactRow(entry, maxTitoli));
          return {
            ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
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
        "Legge la cura salvata del profilo: `versione`, `aggiornataIl` e l'elenco delle `operazioni` dichiarate (rinomina, stato, ordina, aggiungi, togli, semi, sposta, unisci, separa, svuota). Usala sempre prima di `scrivi_cura` per conoscere `versione` e righe esistenti.",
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
        "Spiega perché un titolo candidato è in una riga (contributi PPR per seme prima delle modulazioni di riga). Richiede `tmdbId` del candidato e almeno uno tra `rowId` (riga dell'istantanea viva) o `semi` (lista di tmdbId). Restituisce `punteggio` e `contributi` ordinati per contributo decrescente.",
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
            await yaca.requestForInstance(instanceId, "/api/agent/v1/explain", {
              method: "POST",
              body: JSON.stringify(body),
            }),
          );
          const rawContrib = Array.isArray(payload.contributi) ? payload.contributi : [];
          return {
            ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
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
            await yaca.requestForInstance(instanceId, `/api/agent/v1/neighbors${qs}`, {
              method: "GET",
            }),
          );
          const rawTitoli = Array.isArray(payload.titoli) ? payload.titoli : [];
          return {
            ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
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
        "Cerca su YACA per risolvere nomi in id/tmdbId: `tipo` ∈ titolo | genere | keyword | persona, `q` (testo) e `limit` (1-50, default 15). Restituisce `results` e gli eventuali `motivi`.",
      parameters: SearchParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof SearchParamsSchema>) {
        return runCall(async (instanceId) => {
          const limit = clampInt(params.limit, DEFAULT_SEARCH_LIMIT, 1, MAX_SEARCH_LIMIT);
          const qs = buildQuery({
            tipo: params.tipo,
            q: params.q,
            limit,
          });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/ricerca${qs}`, {
              method: "GET",
            }),
          );
          const rawResults = Array.isArray(payload.results) ? payload.results : [];
          return {
            totale: rawResults.length,
            troncato: rawResults.length > limit,
            results: rawResults.slice(0, limit).map(compactSearchItem),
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
        "Esegue l'anteprima di una ricerca in sintassi YACA (`prompt` o `testo`) oppure di un catalogo (`id` o `filters`). Restituisce fino a 20 card compatte (titolo, anno, poster, type, voto, durata, badgeIta) e la diagnosi (oppure intenti/queries/motivi per la sintassi YACA).",
      parameters: PreviewParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof PreviewParamsSchema>) {
        const prompt = params.prompt?.trim();
        const testo = params.testo?.trim();
        const id = params.id?.trim();
        const hasFilters = Boolean(params.filters && typeof params.filters === "object");

        if (!prompt && !testo && !id && !hasFilters) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `prompt` (sintassi YACA), `testo`, `id` oppure `filters`.",
          });
        }

        return runCall(async (instanceId) => {
          const body: Record<string, unknown> = {};
          if (prompt) body.prompt = prompt;
          if (testo) body.testo = testo;
          if (id) body.id = id;
          if (params.type) body.type = params.type;
          if (hasFilters) body.filters = params.filters;
          if (params.profileId?.trim()) body.profileId = params.profileId.trim();

          const payload = asRecord(
            await yaca.requestForInstance(instanceId, "/api/configurazione/anteprima", {
              method: "POST",
              body: JSON.stringify(body),
            }),
          );
          const rawCards = Array.isArray(payload.cards)
            ? payload.cards
            : Array.isArray(payload.items)
              ? payload.items
              : [];
          const cards = rawCards.slice(0, MAX_PREVIEW_CARDS).map(compactPreviewCard);

          return {
            ...(payload.name !== undefined ? { name: payload.name } : {}),
            ...(payload.type !== undefined ? { type: payload.type } : {}),
            ...(payload.testo !== undefined ? { testo: payload.testo } : {}),
            ...(payload.intenti !== undefined ? { intenti: payload.intenti } : {}),
            ...(payload.queries !== undefined ? { queries: payload.queries } : {}),
            ...(payload.motivi !== undefined ? { motivi: payload.motivi } : {}),
            ...(payload.diagnosi !== undefined ? { diagnosi: payload.diagnosi } : {}),
            total: typeof payload.total === "number" ? payload.total : rawCards.length,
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
      name: "scrivi_cura",
      label: FILM_TOOL_LABELS.scrivi_cura!,
      description:
        "Scrive la cura del profilo attivo (`PUT /api/agent/v1/cure` con le 10 operazioni ammesse, max 30 per richiesta, 24 righe, 32 caratteri per nome, 20 semi per riga) e, se il salvataggio riesce, lancia automaticamente `POST /api/agent/v1/compile`. Restituisce sia la cura salvata sia l'istantanea compilata (oppure esito parziale esplicito se la compilazione fallisce). Eccezione: `cura.svuota` (unica operazione) non viene scritta subito — apre una card di conferma HITL da aspettare con `hitl_wait`.",
      parameters: WriteCureParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof WriteCureParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;

          // `cura.svuota` azzera tutte le righe dell'agente: da confermare con una card
          // (`film.svuota_cura`, confirm) invece di scrivere di slancio (ticket film-v2/04).
          // La versione attesa si legge alla conferma: qui non la fissiamo.
          if (params.operazioni.some((op) => op.op === "cura.svuota")) {
            if (params.operazioni.length !== 1) {
              return {
                status: "error",
                code: "richiesta_non_valida",
                message:
                  "`cura.svuota` deve essere l'unica operazione della richiesta.",
              };
            }
            const emptyPayload: FilmEmptyCurePayload = {
              title: "Svuota la cura",
              ...(profileId ? { profileId } : {}),
            };
            const { action, deduplicated } = proposeFilmAction(
              FILM_EMPTY_CURE_ACTION_TYPE,
              emptyPayload,
              filmEmptyCureDedupeKey(emptyPayload),
            );
            return {
              status: "pending_user_confirmation",
              createdActionId: action.id,
              deduplicated,
              ...(profileId ? { profileId } : {}),
              nota: "La versione attesa della cura verrà letta al momento della conferma.",
              summary:
                "Svuotare la cura azzera tutte le righe: ho inviato una card di conferma e nessuna modifica è stata fatta. Aspetta la decisione dell'utente con `hitl_wait`.",
            };
          }

          const cureBody: Record<string, unknown> = {
            operazioni: params.operazioni,
          };
          if (params.expectedVersion !== undefined) {
            cureBody.expectedVersion = params.expectedVersion;
          }
          if (profileId) cureBody.profileId = profileId;

          const curePayload = asRecord(
            await yaca.requestForInstance(instanceId, "/api/agent/v1/cure", {
              method: "PUT",
              body: JSON.stringify(cureBody),
            }),
          );
          const savedCure = compactCureResponse(curePayload);
          // La cura è cambiata: le proposte spontanee pendenti sullo stesso profilo non
          // descrivono più la home reale (best-effort, prima della compilazione: anche se
          // il motore poi fallisce, la cura è già scritta).
          invalidateAfterWrite(filmCureTopics(profileId));

          // Auto-compilazione: solo dopo un PUT riuscito, così la home si aggiorna in un solo passo.
          // Se il motore fallisce o è occupato, la cura salvata non si perde e restituiamo un esito parziale chiaro.
          try {
            const compileInit: RequestInit = profileId
              ? { method: "POST", body: JSON.stringify({ profileId }) }
              : { method: "POST" };
            const compilePayload = asRecord(
              await yaca.requestForInstance(instanceId, "/api/agent/v1/compile", compileInit),
            );
            return {
              status: "ok",
              ...(compilePayload.versioni !== undefined
                ? { versioni: compilePayload.versioni }
                : {}),
              cura: savedCure,
              compilazione: {
                esito: "ok",
                ...compactCompileResponse(compilePayload),
              },
            };
          } catch (compileErr) {
            return {
              status: "partial",
              message:
                "Cura salvata, compilazione fallita: la home precedente resta online.",
              ...(curePayload.versioni !== undefined ? { versioni: curePayload.versioni } : {}),
              cura: savedCure,
              compilazione: {
                esito: "errore",
                ...toErrorInfo(compileErr),
              },
            };
          }
        });
      },
    },

    {
      name: "compila",
      label: FILM_TOOL_LABELS.compila!,
      description:
        "Esegue esplicitamente `POST /api/agent/v1/compile` sul profilo attivo senza modificare la cura (utile dopo nuovi segnali o dopo una compilazione fallita). Ritorna la nuova istantanea con `id`, `creataIl`, `durataMs` e righe compatte.",
      parameters: CompileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CompileParamsSchema>) {
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const init: RequestInit = profileId
            ? { method: "POST", body: JSON.stringify({ profileId }) }
            : { method: "POST" };
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, "/api/agent/v1/compile", init),
          );
          return compactCompileResponse(payload);
        });
      },
    },

    {
      name: "istantanee",
      label: FILM_TOOL_LABELS.istantanee!,
      description:
        "Elenca le compilazioni conservate del profilo (`GET /api/agent/v1/istantanee`, fino a 10 più la viva): `id`, `creataIl`, `durataMs`, `esito` (ok|errore), `viva`, eventuale `errore` e sommario delle `righe` (dove `semi` e `titoli` sono conteggi).",
      parameters: SnapshotsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof SnapshotsParamsSchema>) {
        return runCall(async (instanceId) => {
          const qs = buildQuery({ profileId: params.profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/istantanee${qs}`, {
              method: "GET",
            }),
          );
          const rawList = Array.isArray(payload.istantanee) ? payload.istantanee : [];
          return {
            ...(payload.versioni !== undefined ? { versioni: payload.versioni } : {}),
            ...(payload.profileId !== undefined ? { profileId: payload.profileId } : {}),
            totale: rawList.length,
            troncato: rawList.length > MAX_SNAPSHOTS,
            istantanee: rawList.slice(0, MAX_SNAPSHOTS),
          };
        });
      },
    },

    {
      name: "torna_istantanea",
      label: FILM_TOOL_LABELS.torna_istantanea!,
      description:
        "Riporta la home a una compilazione precedente (`POST /api/agent/v1/istantanee/:id/attiva`) senza toccare la cura e senza chiamare il motore. Non accetta istantanee con `esito: errore`.",
      parameters: ActivateSnapshotParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ActivateSnapshotParamsSchema>) {
        const snapshotId = params.id.trim();
        if (!snapshotId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica l'id dell'istantanea da riattivare (leggilo con `istantanee`).",
          });
        }
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const init: RequestInit = profileId
            ? { method: "POST", body: JSON.stringify({ profileId }) }
            : { method: "POST" };
          const payload = asRecord(
            await yaca.requestForInstance(
              instanceId,
              `/api/agent/v1/istantanee/${encodeURIComponent(snapshotId)}/attiva`,
              init,
            ),
          );
          return compactCompileResponse(payload);
        });
      },
    },

    {
      name: "segna_gusto",
      label: FILM_TOOL_LABELS.segna_gusto!,
      description:
        "Registra un fatto esplicito dell'utente come segnale dell'agente (`source: agent`, `POST /api/agent/v1/signals`): non tocca i segnali Stremio. `tipo` ∈ loved (4) | liked (3) | watched (2) | negative (0); `at` ISO 8601 opzionale; `medium` (movie|series) obbligatorio di fatto quando il tmdbId esiste sia come film sia come serie (altrimenti il tool rifiuta con `medium_ambiguo`). Usalo solo quando l'utente lo dichiara esplicitamente.",
      parameters: AddSignalParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof AddSignalParamsSchema>) {
        return runCall(async (instanceId) => {
          // Regola del medium esplicito: se l'agente lo dichiara si usa e basta; altrimenti
          // si verifica solo l'ambiguità vera (id presente sia come film sia come serie).
          // Se le schede non sono leggibili il segnale si scrive lo stesso: YACA indicizza
          // i segnali per tmdbId e qui non mostriamo alcun titolo.
          if (!normalizeFilmMedium(params.medium)) {
            try {
              await resolveTitleMedium(detail, instanceId, params.tmdbId, {});
            } catch (err) {
              if (err instanceof MediumAmbiguoError && err.reason === "both_exist") {
                return mediumAmbiguoData(err);
              }
            }
          }
          const body: Record<string, unknown> = {
            tmdbId: params.tmdbId,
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
        "Rimuove un segnale scritto dall'agente (`DELETE /api/agent/v1/signals?tmdbId&tipo`) senza toccare i fatti Stremio.",
      parameters: RemoveSignalParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof RemoveSignalParamsSchema>) {
        return runCall(async (instanceId) => {
          const qs = buildQuery({
            tmdbId: params.tmdbId,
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
        "Crea un nuovo profilo-persona su YACA (`POST /api/profilo/profili`) con `nome` ed `emoji` opzionale. Non lo attiva automaticamente e nasce senza istantanea compilata. Il tipo si imposta solo sul frontend YACA. Usalo solo su richiesta esplicita dell'utente.",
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
        const emoji = params.emoji?.trim();
        return runCall(async (instanceId) => {
          const result = await yaca.createProfileForInstance(instanceId, {
            nome,
            ...(emoji ? { emoji: emoji.slice(0, YACA_PROFILE_EMOJI_MAX) } : {}),
          });
          return {
            status: "ok",
            ...result,
            nota: "Il nuovo profilo nasce senza istantanea compilata.",
          };
        });
      },
    },

    {
      name: "rinomina_profilo",
      label: FILM_TOOL_LABELS.rinomina_profilo!,
      description:
        "Rinomina un profilo-persona esistente (`PATCH /api/profilo/profili/:id` con il solo `nome`). Il tipo (`generale | anime | bambini`) non si cambia da qui. Usalo solo su richiesta esplicita dell'utente.",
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
          // Il nome del profilo è cambiato: eventuali card che lo descrivevano col nome
          // vecchio (eliminazione, altra rinomina) non sono più attuali.
          invalidateAfterWrite(filmProfileRenameTopics(profileId));
          return {
            status: "ok",
            ...result,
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
        "Propone una card di conferma HITL per eliminare un profilo-persona YACA. NON elimina mai direttamente: la cancellazione avviene solo se l'utente conferma la card (che elenca cronologia, gusti, cura e istantanee persi).",
      parameters: DeleteProfileParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof DeleteProfileParamsSchema>) {
        const instanceId = ctx.instanceId;
        if (!instanceId) return missingInstanceResult();
        const profileId = params.profileId.trim();
        if (!profileId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica `profileId` del profilo da eliminare.",
          });
        }

        try {
          const { profiles, activeProfileId } = await yaca.listProfilesForInstance(instanceId);
          const target = profiles.find((p) => p.id === profileId);
          if (!target) {
            return textResult({
              status: "error",
              code: "non_trovato",
              httpStatus: 404,
              message: `Profilo non trovato: ${profileId}.`,
            });
          }
          if (profiles.length <= 1) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              httpStatus: 400,
              message:
                "L'ultimo profilo dell'account non si elimina: l'account resterebbe senza profilo.",
            });
          }

          const losses = [...PROFILE_DELETE_LOSSES];
          const payload: FilmDeleteProfilePayload = {
            profileId: target.id,
            name: target.name,
            tipo: target.tipo,
            ...(target.emoji ? { emoji: target.emoji } : {}),
            attivo:
              activeProfileId !== null
                ? target.id === activeProfileId
                : target.attivo,
            losses,
          };

          const { action, deduplicated } = proposeFilmAction(
            FILM_DELETE_PROFILE_ACTION_TYPE,
            payload,
            filmDeleteProfileDedupeKey(payload),
          );

          return textResult({
            status: "pending_user_confirmation",
            createdActionId: action.id,
            deduplicated,
            profileId: target.id,
            name: target.name,
            losses,
            summary: `Card di conferma inviata per eliminare "${target.name}". Aspetta la decisione dell'utente: nessuna eliminazione è stata eseguita.`,
          });
        } catch (err) {
          return errorResult(err);
        }
      },
    },

    {
      name: "proponi_voti",
      label: FILM_TOOL_LABELS.proponi_voti!,
      description:
        "Legge i semi del profilo attivo (`GET /api/agent/v1/seeds`), seleziona fino a 5 titoli visti e non ancora votati (segnale più forte `watched`, i più recenti) che non siano già in un post `film.voti` aperto dello stesso profilo, arricchisce poster e anno e crea una card HITL `film.voti` con Amato / Piaciuto / Non mi è piaciuto / Salta. Ogni titolo porta il medium (`movie`|`series`): usa `medium` esplicito se lo conosci, altrimenti il tool verifica il titolo del seme sui due medium e rifiuta con `medium_ambiguo` se non è determinabile. Non scrive alcun segnale finché l'utente non conferma.",
      parameters: ProposeVotesParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ProposeVotesParamsSchema>) {
        const instanceId = ctx.instanceId;
        if (!instanceId) return missingInstanceResult();
        const quanti = clampInt(params.quanti, FILM_VOTES_MAX_ITEMS, 1, FILM_VOTES_MAX_ITEMS);
        const profileId = params.profileId?.trim() || undefined;

        try {
          const qs = buildQuery({ profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/seeds${qs}`, {
              method: "GET",
            }),
          );
          const rawSeeds = Array.isArray(payload.semi) ? payload.semi : [];

          // `/seeds` riporta il segnale più forte per `tmdbId`: `watched` significa visto e non ancora votato.
          const watched = rawSeeds
            .map((entry, idx) => ({ seed: asRecord(entry), idx }))
            .filter(({ seed }) => {
              const tmdbId = seed.tmdbId;
              return (
                seed.tipo === "watched" &&
                typeof tmdbId === "number" &&
                Number.isSafeInteger(tmdbId) &&
                tmdbId > 0
              );
            })
            .sort((a, b) => {
              const ta = typeof a.seed.at === "string" ? Date.parse(a.seed.at) : Number.NaN;
              const tb = typeof b.seed.at === "string" ? Date.parse(b.seed.at) : Number.NaN;
              const aValid = Number.isFinite(ta);
              const bValid = Number.isFinite(tb);
              if (aValid && bValid && ta !== tb) return tb - ta;
              if (aValid !== bValid) return aValid ? -1 : 1;
              return a.idx - b.idx;
            });

          // Titoli già in un altro post voti aperto dello stesso profilo: si escludono
          // prima di scegliere i più recenti, così più run senza utente accumulano card
          // con titoli disgiunti invece di riproporre sempre i primi 5. Il turno corrente
          // resta fuori dall'esclusione: lì la deduplica per chiave (filmVotesDedupeKey)
          // decide, come prima (es. una richiesta con `quanti` più piccolo nello stesso turno).
          const profileKey = profileId ?? "active";
          const openIds = new Set<number>();
          const openRows = listPendingActionsByType(
            {
              appId: ctx.appId,
              actionType: FILM_VOTES_ACTION_TYPE,
              userId: ctx.userId,
              instanceId: ctx.chatInstanceId ?? null,
            },
            { database: deps.database },
          );
          for (const row of openRows) {
            if (row.chatId === ctx.chatId && row.turnId === ctx.turnId) continue;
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

          const excludedIds = new Set<number>();
          const freshWatched = watched.filter(({ seed }) => {
            const tmdbId = seed.tmdbId as number;
            if (!openIds.has(tmdbId)) return true;
            excludedIds.add(tmdbId);
            return false;
          });
          const excludedCount = excludedIds.size;

          const uniqueSeeds: Array<Record<string, unknown>> = [];
          const seenIds = new Set<number>();
          for (const { seed } of freshWatched) {
            const tmdbId = seed.tmdbId as number;
            if (seenIds.has(tmdbId)) continue;
            seenIds.add(tmdbId);
            uniqueSeeds.push(seed);
            if (uniqueSeeds.length >= quanti) break;
          }

          if (uniqueSeeds.length === 0) {
            return textResult({
              status: "ok",
              proposed: false,
              count: 0,
              excludedCount,
              message:
                excludedCount > 0
                  ? `Nessun titolo nuovo da votare: ${excludedCount} ${excludedCount === 1 ? "titolo è già" : "titoli sono già"} in un post voti aperto.`
                  : "Nessun titolo visto senza voto.",
            });
          }

          // Regola unica: il medium arriva dal chiamante (`medium` del tool), dal seme
          // (quando YACA lo esporrà) oppure dalla verifica incrociata sul titolo del seme.
          // Se un titolo resta ambiguo il tool rifiuta senza creare la card.
          const explicitMedium = params.medium ?? null;
          const items: FilmVoteItem[] = [];
          for (const seed of uniqueSeeds) {
            const tmdbId = seed.tmdbId as number;
            const rawSeedTitle = asString(seed.titolo);
            const seedMedium = normalizeFilmMedium(seed.medium ?? seed.type);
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

          return textResult({
            status: "pending_user_confirmation",
            createdActionId: action.id,
            deduplicated,
            count: items.length,
            excludedCount,
            items: items.map(({ tmdbId, titolo, anno, medium }) => ({
              tmdbId,
              titolo,
              anno,
              ...(medium ? { medium } : {}),
            })),
            summary: `Card dei voti inviata con ${items.length} ${items.length === 1 ? "titolo visto senza voto" : "titoli visti senza voto"}${excludedCount > 0 ? ` (${excludedCount} già in un post voti aperto)` : ""}. Nessun segnale è stato scritto finché l'utente non conferma.`,
          });
        } catch (err) {
          return errorResult(err);
        }
      },
    },

    {
      name: "proponi_modifica",
      label: FILM_TOOL_LABELS.proponi_modifica!,
      description:
        "Propone una modifica spontanea di una riga tramite card HITL modificabile `film.proposta` (`tipo`: crea | rinomina | stato | ordina | separa) con anteprima poster, nome modificabile (max 32), chip semi e posizione. Ogni seme accetta `{ tmdbId, medium }` (movie|series): passa il medium quando lo conosci, altrimenti un id condiviso tra film e serie viene rifiutato con `medium_ambiguo`. Per separare semi da una riga del motore usa `tipo: \"separa\"`. NON scrive nulla su YACA né compila finché l'utente non conferma.",
      parameters: ProposeChangeParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ProposeChangeParamsSchema>) {
        const instanceId = ctx.instanceId;
        if (!instanceId) return missingInstanceResult();
        const profileId = params.profileId?.trim() || undefined;
        const motivo = params.motivo?.trim() || undefined;

        try {
          const qs = buildQuery({ profileId });
          const [cureRaw, rowsRaw] = await Promise.all([
            yaca.requestForInstance(instanceId, `/api/agent/v1/cure${qs}`, {
              method: "GET",
            }),
            yaca.requestForInstance(instanceId, `/api/agent/v1/rows${qs}`, {
              method: "GET",
            }),
          ]);

          const curePayload = asRecord(cureRaw);
          const rowsPayload = asRecord(rowsRaw);
          const cureOps = Array.isArray(curePayload.operazioni)
            ? (curePayload.operazioni as Array<Record<string, unknown>>)
            : [];
          const liveRows = Array.isArray(rowsPayload.righe)
            ? (rowsPayload.righe as Array<Record<string, unknown>>)
                .slice(0, MAX_ROWS)
                .sort((a, b) => {
                  const oa = typeof a.ordine === "number" ? a.ordine : 999;
                  const ob = typeof b.ordine === "number" ? b.ordine : 999;
                  return oa - ob;
                })
            : [];

          const ordineCorrente = liveRows
            .map((r) => asString(r.rowId))
            .filter((id): id is string => id !== null);
          const totaleRighe = Math.min(
            MAX_ROWS,
            Math.max(1, ordineCorrente.length + (params.tipo === "crea" ? 1 : 0)),
          );

          if (params.tipo === "crea") {
            const nome = params.nome?.trim() ?? "";
            if (!nome) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: "Indica il nome della nuova riga proposta (max 32 caratteri).",
              });
            }
            if (nome.length > MAX_ROW_NAME_CHARS) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Il nome della riga non può superare ${MAX_ROW_NAME_CHARS} caratteri.`,
              });
            }
            const rawRowId = params.rowId?.trim();
            if (rawRowId && !AGENT_ROW_ID_REGEX.test(rawRowId)) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Identificativo riga non valido: "${rawRowId}". Usa il formato r_<id> oppure omettilo.`,
              });
            }
            const rawSemi = Array.isArray(params.semi) ? params.semi : [];
            if (rawSemi.length === 0) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message:
                  "Indica da 1 a 20 semi (`tmdbId`) per proporre una nuova riga.",
              });
            }
            if (rawSemi.length > FILM_PROPOSAL_MAX_SEEDS) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Una riga può avere al massimo ${FILM_PROPOSAL_MAX_SEEDS} semi.`,
              });
            }
            const parsedSeeds = parseSeedRefs(rawSemi);
            if (!parsedSeeds.ok) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: parsedSeeds.message,
              });
            }

            // Per una riga nuova non c'è un medium di riga: ogni seme usa il proprio
            // `medium` esplicito oppure la verifica incrociata (ambiguo → rifiuto).
            const semi = await enrichProposalSeeds(detail, instanceId, parsedSeeds.refs);
            const posizione = params.posizione;
            const payload: FilmProposalPayload = {
              title: compactProposalTitle("crea", nome, undefined, undefined, posizione),
              tipo: "crea",
              ...(rawRowId ? { rowId: rawRowId } : {}),
              nome,
              ...(motivo ? { motivo } : {}),
              ...(posizione !== undefined ? { posizione } : {}),
              totaleRighe,
              origine: "agente",
              ...(ordineCorrente.length > 0 ? { ordineCorrente } : {}),
              semi,
              ...(profileId ? { profileId } : {}),
            };

            const { action, deduplicated } = proposeFilmAction(
              FILM_PROPOSAL_ACTION_TYPE,
              payload,
              filmProposalDedupeKey(payload),
            );

            return textResult({
              status: "pending_user_confirmation",
              createdActionId: action.id,
              deduplicated,
              tipo: "crea",
              nome,
              countSemi: semi.length,
              ...(posizione !== undefined ? { posizione } : {}),
              summary: `Proposta inviata per la nuova riga "${nome}" (${semi.length} semi). Nessuna modifica è stata applicata: aspetta la conferma dell'utente.`,
            });
          }

          // Modifiche su riga esistente: `rinomina | stato | ordina`.
          const rowId = params.rowId?.trim() ?? "";
          if (!rowId) {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: `Indica \`rowId\` della riga da modificare (${params.tipo}).`,
            });
          }

          const liveRow = liveRows.find((r) => asString(r.rowId) === rowId);
          const cureAddOp = cureOps.find(
            (op) => op.op === "riga.aggiungi" && asString(op.rowId) === rowId,
          );
          if (!liveRow && !cureAddOp) {
            return textResult({
              status: "error",
              code: "non_trovato",
              httpStatus: 404,
              message: `Riga non trovata nell'istantanea viva né nella cura: ${rowId}.`,
            });
          }

          const nomeAttuale =
            asString(liveRow?.nome) ?? asString(cureAddOp?.nome) ?? rowId;
          const origine: "agente" | "motore" =
            liveRow?.origine === "agente" || Boolean(cureAddOp)
              ? "agente"
              : "motore";
          // Il medium della riga viva è la fonte esplicita per i suoi semi. Se la riga
          // esiste solo nella cura (`riga.aggiungi` non dichiara il medium) resta `null`:
          // in quel caso si passa alla verifica incrociata invece di indovinare «movie».
          const rowMedium: FilmMedium | null = normalizeFilmMedium(liveRow?.medium);

          let nome = nomeAttuale;
          if (params.tipo === "rinomina" || params.tipo === "separa") {
            const proposedName = params.nome?.trim() ?? "";
            if (!proposedName) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message:
                  params.tipo === "separa"
                    ? "Indica il nome della nuova riga separata (max 32 caratteri)."
                    : "Indica il nuovo nome proposto per la riga (max 32 caratteri).",
              });
            }
            if (proposedName.length > MAX_ROW_NAME_CHARS) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Il nome della riga non può superare ${MAX_ROW_NAME_CHARS} caratteri.`,
              });
            }
            nome = proposedName;
          } else if (params.nome?.trim()) {
            nome = params.nome.trim().slice(0, MAX_ROW_NAME_CHARS);
          }

          if (params.tipo === "stato" && typeof params.acceso !== "boolean") {
            return textResult({
              status: "error",
              code: "richiesta_non_valida",
              message: "Indica `acceso` (true o false) per proporre l'accensione o lo spegnimento della riga.",
            });
          }

          let posizione = params.posizione;
          if (params.tipo === "ordina") {
            if (
              posizione === undefined ||
              !Number.isInteger(posizione) ||
              posizione < 1 ||
              posizione > MAX_ROWS
            ) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Indica una \`posizione\` intera compresa tra 1 e ${MAX_ROWS}.`,
              });
            }
          } else if (posizione === undefined && liveRow) {
            if (
              typeof liveRow.ordine === "number" &&
              Number.isInteger(liveRow.ordine) &&
              liveRow.ordine >= 1 &&
              liveRow.ordine <= MAX_ROWS
            ) {
              posizione = liveRow.ordine;
            }
          }

          const rawRowSeeds = Array.isArray(liveRow?.semi)
            ? liveRow!.semi
            : Array.isArray(cureAddOp?.semi)
              ? cureAddOp!.semi
              : [];
          const seedIds: number[] = [];
          const seen = new Set<number>();
          for (const candidate of rawRowSeeds) {
            if (
              typeof candidate === "number" &&
              Number.isSafeInteger(candidate) &&
              candidate > 0 &&
              !seen.has(candidate)
            ) {
              seen.add(candidate);
              seedIds.push(candidate);
              if (seedIds.length >= FILM_PROPOSAL_MAX_SEEDS) break;
            }
          }

          let semi: FilmProposalSeed[];
          let semiRiga: FilmProposalSeed[] | undefined;

          if (params.tipo === "separa") {
            const rawExtract = Array.isArray(params.semi) ? params.semi : [];
            if (rawExtract.length === 0) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message:
                  "Indica da 1 a 20 semi (`tmdbId`) da separare dalla riga.",
              });
            }
            if (rawExtract.length > FILM_PROPOSAL_MAX_SEEDS) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Una riga può avere al massimo ${FILM_PROPOSAL_MAX_SEEDS} semi.`,
              });
            }
            const parsedExtract = parseSeedRefs(rawExtract);
            if (!parsedExtract.ok) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: parsedExtract.message,
              });
            }
            const sourceSet = new Set(seedIds);
            const extractIds: number[] = [];
            for (const ref of parsedExtract.refs) {
              if (!sourceSet.has(ref.tmdbId)) {
                return textResult({
                  status: "error",
                  code: "richiesta_non_valida",
                  message: `Il seme TMDB ${ref.tmdbId} non appartiene alla riga "${nomeAttuale}".`,
                });
              }
              extractIds.push(ref.tmdbId);
            }
            if (extractIds.length >= seedIds.length) {
              return textResult({
                status: "error",
                code: "richiesta_non_valida",
                message: `Lascia almeno 1 seme nella riga "${nomeAttuale}".`,
              });
            }

            const rowRefs = seedIds.map((tmdbId) => ({ tmdbId }));
            semiRiga = await enrichProposalSeeds(
              detail,
              instanceId,
              rowRefs,
              rowMedium ?? undefined,
            );
            const byId = new Map(semiRiga.map((s) => [s.tmdbId, s]));
            semi = extractIds
              .map((id) => byId.get(id))
              .filter((s): s is FilmProposalSeed => s !== undefined);
          } else {
            const rowRefs = seedIds.map((tmdbId) => ({ tmdbId }));
            semi = await enrichProposalSeeds(
              detail,
              instanceId,
              rowRefs,
              rowMedium ?? undefined,
            );
          }

          const payload: FilmProposalPayload = {
            title: compactProposalTitle(
              params.tipo,
              nome,
              nomeAttuale,
              params.acceso,
              posizione,
            ),
            tipo: params.tipo,
            rowId,
            nomeAttuale,
            nome,
            ...(motivo ? { motivo } : {}),
            ...(params.tipo === "stato" ? { acceso: params.acceso } : {}),
            ...(posizione !== undefined ? { posizione } : {}),
            totaleRighe,
            origine,
            ...(ordineCorrente.length > 0 ? { ordineCorrente } : {}),
            semi,
            ...(semiRiga ? { semiRiga } : {}),
            ...(profileId ? { profileId } : {}),
          };

          const { action, deduplicated } = proposeFilmAction(
            FILM_PROPOSAL_ACTION_TYPE,
            payload,
            filmProposalDedupeKey(payload),
          );

          return textResult({
            status: "pending_user_confirmation",
            createdActionId: action.id,
            deduplicated,
            tipo: params.tipo,
            rowId,
            nome,
            countSemi: semi.length,
            ...(params.tipo === "stato" ? { acceso: params.acceso } : {}),
            ...(posizione !== undefined ? { posizione } : {}),
            summary: `Proposta inviata (${params.tipo}) per "${nomeAttuale}". Nessuna modifica è stata applicata: aspetta la conferma dell'utente.`,
          });
        } catch (err) {
          if (err instanceof MediumAmbiguoError) return mediumAmbiguoResult(err);
          return errorResult(err);
        }
      },
    },

    {
      name: "cataloghi",
      label: FILM_TOOL_LABELS.cataloghi!,
      description:
        "Legge i cataloghi del profilo attivo raggruppati come Esplora (`GET /api/profilo/cataloghi`): `suggerimenti`, `watchlist`, `creazioni`, `tutti`, con `id`, `nome`, `tipo`, `media`, `fonte`, stato `attivo` e `ordine`. Supporta filtri opzionali `q` (cerca per nome o id su tutti i cataloghi, utile oltre il limite di 50 per gruppo), `gruppo` e `soloAttivi`. I gruppi vuoti sono omessi.",
      parameters: CatalogsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CatalogsParamsSchema>) {
        return runCall(async (instanceId) => {
          const explore = await yaca.getExploreForInstance(instanceId, params.profileId);
          const needle = params.q?.trim().toLowerCase() ?? "";
          const onlyActive = params.soloAttivi === true;
          const groupFilter = params.gruppo;

          const gruppi: Partial<
            Record<YacaExploreGroupKey, ReturnType<typeof compactExploreEntry>[]>
          > = {};
          const totali: Partial<Record<YacaExploreGroupKey, number>> = {};
          const totaliDisponibili: Partial<Record<YacaExploreGroupKey, number>> = {};
          let troncato = false;
          const attiviMap = new Map<string, number>();

          for (const key of YACA_EXPLORE_GROUP_ORDER) {
            const list = explore.gruppi[key];
            if (!list || list.length === 0) continue;
            totaliDisponibili[key] = list.length;

            // `attivi` riflette sempre l'insieme completo del profilo (necessario per `ordina_cataloghi`).
            for (const entry of list) {
              if (entry.attivo && !attiviMap.has(entry.id)) {
                attiviMap.set(entry.id, entry.ordine ?? Number.MAX_SAFE_INTEGER);
              }
            }

            if (groupFilter && key !== groupFilter) continue;
            const filtered = list.filter((entry) => {
              if (onlyActive && !entry.attivo) return false;
              if (!needle) return true;
              return (
                entry.nome.toLowerCase().includes(needle) ||
                entry.id.toLowerCase().includes(needle)
              );
            });
            if (filtered.length === 0) continue;

            totali[key] = filtered.length;
            if (filtered.length > MAX_CATALOGS_PER_GROUP) troncato = true;
            gruppi[key] = filtered.slice(0, MAX_CATALOGS_PER_GROUP).map(compactExploreEntry);
          }

          const attivi = [...attiviMap.entries()]
            .sort((a, b) => a[1] - b[1])
            .map(([id]) => id);

          return {
            profiloId: explore.profiloId,
            tipo: explore.tipo,
            configVersion: explore.configVersion,
            attivi,
            totali,
            totaliDisponibili,
            troncato,
            gruppi,
          };
        });
      },
    },

    {
      name: "attiva_catalogo",
      label: FILM_TOOL_LABELS.attiva_catalogo!,
      description:
        "Attiva o disattiva un catalogo sul profilo attivo (`POST /api/profilo/cataloghi/attiva`, strato manuale del profilo — NON scrive operazioni nella cura) e poi lancia automaticamente `POST /api/agent/v1/compile`. Usalo solo su richiesta esplicita dell'utente.",
      parameters: ToggleCatalogParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ToggleCatalogParamsSchema>) {
        const catalogId = params.id.trim();
        if (!catalogId) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Indica l'id del catalogo da attivare o disattivare.",
          });
        }
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const toggleResult = await yaca.toggleExploreCatalogForInstance(instanceId, {
            id: catalogId,
            attivo: params.attivo,
            profileId,
          });
          return await compileAfterCatalogChange(yaca, instanceId, profileId, {
            ...toggleResult,
          });
        });
      },
    },

    {
      name: "ordina_cataloghi",
      label: FILM_TOOL_LABELS.ordina_cataloghi!,
      description:
        "Riordina i cataloghi attivi del profilo (`POST /api/profilo/cataloghi/ordine`, permutazione esatta di `ids`, strato manuale del profilo — NON scrive operazioni nella cura) e poi lancia automaticamente `POST /api/agent/v1/compile`. Usalo solo su richiesta esplicita dell'utente.",
      parameters: ReorderCatalogsParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof ReorderCatalogsParamsSchema>) {
        const ids = params.ids.map((id) => id.trim());
        if (ids.some((id) => !id)) {
          return textResult({
            status: "error",
            code: "richiesta_non_valida",
            message: "Ogni elemento di `ids` deve essere un id catalogo non vuoto.",
          });
        }
        return runCall(async (instanceId) => {
          const profileId = params.profileId?.trim() || undefined;
          const orderResult = await yaca.reorderExploreCatalogsForInstance(instanceId, {
            ids,
            profileId,
          });
          return await compileAfterCatalogChange(yaca, instanceId, profileId, {
            ...orderResult,
          });
        });
      },
    },

    {
      name: "libreria",
      label: FILM_TOOL_LABELS.libreria!,
      description:
        "Legge la watchlist/libreria dell'account YACA (`GET /api/profilo/libreria`, condivisa tra i profili dell'account): restituisce `itemId`, `titolo`, `tipo`, `anno`, `stato` (`in_watchlist`|`visto`) e `visto`. La watchlist è un fatto di libreria, non un segnale dei gusti.",
      parameters: LibraryParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof LibraryParamsSchema>) {
        return runCall(async (instanceId) => {
          const limit = clampInt(params.limit, MAX_LIBRARY_ITEMS, 1, MAX_LIBRARY_ITEMS);
          const payload = await yaca.requestForInstance(instanceId, "/api/profilo/libreria", {
            method: "GET",
          });
          const rawItems = Array.isArray(payload) ? payload : [];
          return {
            totale: rawItems.length,
            troncato: rawItems.length > limit,
            titoli: rawItems.slice(0, limit).map(compactLibraryItem),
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
  ];
}
