import type {
  BookDeletePayload,
  BookUpsertPayload,
} from "@fuegolab/shared/books";
import { Type, type Static } from "typebox";
import {
  proposePendingAction,
  type HitlDatabase,
} from "@core/hitl/propose";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import {
  booksService as defaultBooksService,
  BookValidationError,
  clampRating,
  normalizeFlair,
  type BooksService,
} from "./booksService";
import { bookDeleteDedupeKey, bookUpsertDedupeKey } from "./dedupeKeys";
import {
  searchGoogleBooks as defaultSearchGoogleBooks,
  type SearchGoogleBooksParams,
  probeCover,
} from "./googleBooks";
import { EditionSchema } from "./hitlHandlers";

const SearchBooksParamsSchema = Type.Object({
  query: Type.String({ description: "Titolo o parole chiave del libro" }),
  author: Type.Optional(Type.String({ description: "Nome autore opzionale" })),
  maxResults: Type.Optional(
    Type.Number({
      description: "Numero risultati (default 5, max 8)",
      minimum: 1,
      maximum: 8,
    }),
  ),
});

const GetLibraryParamsSchema = Type.Object({
  status: Type.Optional(
    Type.Union([
      Type.Literal("read"),
      Type.Literal("to_read"),
      Type.Literal("all"),
    ]),
  ),
  minRating: Type.Optional(Type.Number({ minimum: 0, maximum: 10 })),
  maxRating: Type.Optional(Type.Number({ minimum: 0, maximum: 10 })),
  flair: Type.Optional(
    Type.String({ description: "Filtra per etichetta (flair) esatta" }),
  ),
  sort: Type.Optional(
    Type.Union([
      Type.Literal("recent"),
      Type.Literal("rating"),
      Type.Literal("title"),
      Type.Literal("readAt"),
    ]),
  ),
  search: Type.Optional(
    Type.String({ description: "Filtro testuale su titolo o autore" }),
  ),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200 })),
});

const ProposeBookActionItemSchema = Type.Object({
  mode: Type.Union([Type.Literal("add"), Type.Literal("update")]),
  bookId: Type.Optional(
    Type.String({ description: "Obbligatorio se mode = update" }),
  ),
  status: Type.Union([Type.Literal("read"), Type.Literal("to_read")]),
  // Voto 0–10 con passi di 0,5 (es. 8.5).
  rating: Type.Optional(
    Type.Union([
      Type.Number({ minimum: 0, maximum: 10, multipleOf: 0.5 }),
      Type.Null(),
    ]),
  ),
  readAt: Type.Optional(
    Type.Union([
      Type.String({ description: "Data ISO YYYY-MM-DD" }),
      Type.Null(),
    ]),
  ),
  notes: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  flair: Type.Optional(
    Type.Array(
      Type.String({
        minLength: 1,
        maxLength: 40,
        description: "Etichetta libera (genere/tema), es. 'fantascienza'",
      }),
      { maxItems: 20 },
    ),
  ),
  metadata: EditionSchema,
  alternatives: Type.Optional(Type.Array(EditionSchema)),
});

const ProposeBookActionsParamsSchema = Type.Object({
  actions: Type.Array(ProposeBookActionItemSchema, { minItems: 1 }),
});

const ProposeBookDeleteParamsSchema = Type.Object({
  bookId: Type.String({ minLength: 1 }),
  reason: Type.Optional(Type.String()),
});

type ProposeBookActionItem = Static<typeof ProposeBookActionItemSchema>;

export interface BooksToolsDeps {
  service?: BooksService;
  searchGoogleBooks?: (
    params: SearchGoogleBooksParams,
  ) => ReturnType<typeof defaultSearchGoogleBooks>;
  database?: HitlDatabase;
}

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: {},
  };
}

/**
 * La scheda del libro arriva al modello **completa**: senza `description` e
 * `longDescription` il Libraio dichiarava che autore, editore e trama non esistevano
 * (QA1 BUG-4). Per non gonfiare il contesto: la sinossi breve c'è sempre (accorciata),
 * la trama lunga solo quando la selezione è ristretta (≤ 6 libri, es. `search` sul titolo).
 */
const LIBRARY_LONG_DESCRIPTION_MAX_BOOKS = 6;
const LIBRARY_DESCRIPTION_MAX_CHARS = 360;
const LIBRARY_LONG_DESCRIPTION_MAX_CHARS = 1800;

/** Testo accorciato con l'ellissi quando supera il tetto; `null` se non c'è. */
function clipText(value: string | null | undefined, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > maxChars
    ? `${trimmed.slice(0, maxChars - 1).trimEnd()}…`
    : trimmed;
}

/** L'istanza del turno (ticket 171): senza, i tool non hanno un perimetro di dati. */
function requireInstanceId(ctx: ToolContext): string {
  if (!ctx.instanceId) {
    throw new Error("ToolContext senza instanceId: la libreria è di un'istanza, non di un utente.");
  }
  return ctx.instanceId;
}

export function createBooksTools(
  ctx: ToolContext,
  deps: BooksToolsDeps = {},
): CustomToolDefinition[] {
  const service = deps.service ?? defaultBooksService;
  const searchGoogleBooks = deps.searchGoogleBooks ?? defaultSearchGoogleBooks;
  const database = deps.database;

  return [
    {
      name: "search_books",
      label: "Cerco metadati...",
      description:
        "Cerca metadati ufficiali di un libro su Google Books (priorità edizioni italiane). Restituisce titolo, autori, anno, ISBN-13, pagine (pageCount), editore (publisher), lingua (language), sinossi breve (description), trama lunga (longDescription) e copertina.",
      parameters: SearchBooksParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof SearchBooksParamsSchema>,
        signal: AbortSignal | undefined,
      ) {
        const results = await searchGoogleBooks({ ...params, signal });
        return textResult({ results });
      },
    },

    {
      name: "get_library",
      label: "Leggo la tua libreria...",
      description:
        "Restituisce la libreria aggiornata dell'utente ordinata dal più recente al più vecchio, con filtri opzionali su stato, voto (0-10, passi 0,5), etichetta (flair), ordinamento e testo. Ogni libro include la sinossi breve (description); la trama lunga (longDescription) c'è quando la selezione è ristretta (≤ 6 libri: usa search o i filtri per leggere il dettaglio di un libro preciso) — in quel caso la risposta ha longDescriptionsIncluded: true.",
      parameters: GetLibraryParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GetLibraryParamsSchema>,
      ) {
        const list = await service.list(requireInstanceId(ctx), {
          status: params.status ?? "all",
          minRating: params.minRating,
          maxRating: params.maxRating,
          search: params.search,
          ...(params.flair !== undefined ? { flair: params.flair } : {}),
          ...(params.sort !== undefined ? { sort: params.sort } : {}),
          limit: params.limit ?? 80,
        });

        // Scheda completa (autore, editore, pagine, sinossi e, se la selezione è ristretta,
        // trama lunga): il payload compatto faceva inventare assenze al modello (QA1 BUG-4).
        const longDescriptionsIncluded = list.length <= LIBRARY_LONG_DESCRIPTION_MAX_BOOKS;
        return textResult({
          totalMatched: list.length,
          longDescriptionsIncluded,
          books: list.map((b) => ({
            id: b.id,
            externalId: b.externalId,
            title: b.title,
            authors: b.authors,
            publishedYear: b.publishedYear,
            categories: b.categories,
            status: b.status,
            rating: b.rating,
            flair: b.flair,
            pages: b.pages,
            publisher: b.publisher,
            language: b.language,
            readAt: b.readAt,
            notes: b.notes,
            description: clipText(b.description, LIBRARY_DESCRIPTION_MAX_CHARS),
            ...(longDescriptionsIncluded
              ? {
                  longDescription: clipText(
                    b.longDescription,
                    LIBRARY_LONG_DESCRIPTION_MAX_CHARS,
                  ),
                }
              : {}),
          })),
        });
      },
    },

    {
      name: "propose_book_actions",
      label: "Preparo le schede...",
      description:
        "Crea una o più schede HITL di aggiunta/modifica in attesa di conferma utente. Non scrive mai direttamente sulla tabella books. Accetta voto 0-10 a passi di 0,5, flair (etichette libere), pagine, editore, lingua, trama lunga (longDescription) e sinossi breve (description) dentro metadata.",
      parameters: ProposeBookActionsParamsSchema,
      async execute(
        _toolCallId: string,
        params: { actions: ProposeBookActionItem[] },
      ) {
        for (const item of params.actions) {
          if (item.mode === "update") {
            if (!item.bookId) {
              return textResult({
                status: "error",
                message: "bookId obbligatorio quando mode = update.",
              });
            }
            const exists = service.getByIdSync(requireInstanceId(ctx), item.bookId);
            if (!exists) {
              return textResult({
                status: "error",
                message: `bookId ${item.bookId} non trovato nella libreria dell'utente.`,
              });
            }
          }
          if (item.flair !== undefined) {
            try {
              normalizeFlair(item.flair);
            } catch (err) {
              if (err instanceof BookValidationError) {
                return textResult({ status: "error", message: err.message });
              }
              throw err;
            }
          }
        }

        const createdIds: string[] = [];
        const todayIso = new Date().toISOString().slice(0, 10);

        for (const item of params.actions) {
          // Voto a passi di 0,5, limitato a 0..10 (il tool normalizza, lo schema HITL poi valida).
          const normalizedRating =
            item.status === "read" && item.rating != null
              ? clampRating(item.rating)
              : null;

          const normalizedReadAt =
            item.status === "read"
              ? item.readAt?.trim() || todayIso
              : null;

          // Google risponde con un PNG «image not available»: se è un placeholder, la card
          // mostrerebbe un riquadro grigio. Si scarta qui, prima della proposta.
          const coverOk = !(await probeCover(item.metadata.coverUrl));
          const metadata = coverOk ? item.metadata : { ...item.metadata, coverUrl: null };
          const alternatives = (item.alternatives ?? []).slice(0, 3);
          const safeAlternatives = await Promise.all(
            alternatives.map(async (alt) =>
              (await probeCover(alt.coverUrl)) ? { ...alt, coverUrl: null } : alt,
            ),
          );

          const normalizedPayload: BookUpsertPayload = {
            mode: item.mode,
            ...(item.bookId ? { bookId: item.bookId } : {}),
            status: item.status,
            rating: normalizedRating,
            readAt: normalizedReadAt,
            notes: item.notes ?? null,
            ...(item.flair !== undefined
              ? { flair: normalizeFlair(item.flair) }
              : {}),
            metadata,
            alternatives: safeAlternatives,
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
              actionType: "book.upsert",
              payload: normalizedPayload,
              dedupeKey: bookUpsertDedupeKey(normalizedPayload),
            },
            { database },
          );

          if (!deduplicated) {
            ctx.emitHitlProposed(action);
          }
          createdIds.push(action.id);
        }

        return textResult({
          status: "pending_user_confirmation",
          createdActionIds: createdIds,
          summary: `Create ${createdIds.length} schede in attesa di conferma utente.`,
        });
      },
    },

    {
      name: "propose_book_delete",
      label: "Preparo rimozione...",
      description:
        "Crea una scheda HITL per chiedere conferma prima di rimuovere un libro dalla libreria.",
      parameters: ProposeBookDeleteParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof ProposeBookDeleteParamsSchema>,
      ) {
        const book = service.getByIdSync(requireInstanceId(ctx), params.bookId);
        if (!book) {
          return textResult({ status: "error", message: "Libro non trovato." });
        }

        const payload: BookDeletePayload = {
          bookId: book.id,
          title: book.title,
          authors: book.authors,
          coverUrl: book.coverUrl,
          reason: params.reason,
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
            actionType: "book.delete",
            payload,
            dedupeKey: bookDeleteDedupeKey(payload),
          },
          { database },
        );

        if (!deduplicated) {
          ctx.emitHitlProposed(action);
        }

        return textResult({
          status: "pending_user_confirmation",
          createdActionId: action.id,
          summary: `Proposta rimozione di "${book.title}" in attesa di conferma.`,
        });
      },
    },
  ];
}
