import { Type, type Static } from "typebox";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YacaApiError, type YacaClient } from "./yacaClient";

/**
 * Tool di sola lettura dell'agente **YACA** (`film`, ticket 03).
 *
 * Scelta progettuale:
 * - Un tool sottile per ogni rotta di lettura di YACA (nessuna aggregazione magica né stato
 *   locale): la fonte di verità resta l'API di YACA.
 * - Ogni chiamata usa `yaca.requestForInstance`, che legge il Bearer dal segreto d'istanza
 *   del Core senza mai esporlo nei risultati o nei log.
 * - Nessun errore di YACA deve far fallire il turno: torna sempre un JSON con
 *   `status: "error"`, `code` e `message` leggibile in italiano.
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
};

const MAX_SEEDS = 50;
const MAX_ROWS = 24;
const MAX_TITLES_PER_ROW = 15;
const MAX_CURE_OPS = 30;
const MAX_EXPLAIN_CONTRIBUTIONS = 25;
const MAX_NEIGHBORS_K = 100;
const DEFAULT_NEIGHBORS_K = 20;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 15;
const MAX_PREVIEW_CARDS = 20;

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

export interface FilmToolsDeps {
  yaca: YacaClient;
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
  if (err.kind === "timeout" || err.kind === "unreachable") {
    return "YACA o il motore a grafo non rispondono ora: dillo all'utente senza inventare titoli o stati.";
  }
  if (err.status === 404) {
    return "Profilo, riga o risorsa inesistente su YACA.";
  }
  return undefined;
}

function errorResult(err: unknown) {
  if (err instanceof YacaApiError) {
    const hint = hintForYacaError(err);
    return textResult({
      status: "error",
      code: err.code,
      httpStatus: err.status,
      message: err.message,
      ...(hint ? { hint } : {}),
    });
  }
  return textResult({
    status: "error",
    code: "errore_interno",
    message: err instanceof Error ? err.message : "Errore imprevisto nella chiamata a YACA.",
  });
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

/**
 * Crea gli otto tool di lettura verso YACA per l'agente `yaca` (ticket 03).
 *
 * Tutti i tool sono in sola lettura: sei usano `GET`, due (`spiega` e `anteprima`) usano
 * `POST` perché le rotte corrispondenti di YACA calcolano senza salvare stato.
 */
export function createTools(
  ctx: ToolContext,
  deps: FilmToolsDeps,
): CustomToolDefinition[] {
  const { yaca } = deps;

  const runRead = async (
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

  return [
    {
      name: "stato",
      label: FILM_TOOL_LABELS.stato!,
      description:
        "Legge lo stato compatto del profilo attivo (o di `profileId`): profilo (id, nome, tipo, attivo), conteggi dei semi, elenco sintetico delle righe con conteggio semi e stato, versione della cura, esito dell'ultima compilazione, `segnaliDopo` e versioni del grafo.",
      parameters: StateParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof StateParamsSchema>) {
        return runRead(async (instanceId) => {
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
        return runRead(async (instanceId) => {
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
        return runRead(async (instanceId) => {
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
          const righe = rawRows.slice(0, MAX_ROWS).map((entry) => {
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
          });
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
        "Legge la cura salvata del profilo: `versione`, `aggiornataIl` e l'elenco delle `operazioni` dichiarate (rinomina, stato, ordina, aggiungi, togli, semi, sposta, unisci, separa, svuota). In questa fase la cura è in sola lettura.",
      parameters: CureParamsSchema,
      async execute(_toolCallId: string, params: Static<typeof CureParamsSchema>) {
        return runRead(async (instanceId) => {
          const qs = buildQuery({ profileId: params.profileId });
          const payload = asRecord(
            await yaca.requestForInstance(instanceId, `/api/agent/v1/cure${qs}`, {
              method: "GET",
            }),
          );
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

        return runRead(async (instanceId) => {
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
        return runRead(async (instanceId) => {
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
        return runRead(async (instanceId) => {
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

        return runRead(async (instanceId) => {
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
  ];
}
