import { buildDedupeKey } from "@core/hitl/dedupeKey";

/**
 * Chiavi di deduplica delle proposte HITL dei libri (ticket 128).
 *
 * Sono pure e deterministiche: le usano sia gli handler (`computeDedupeKey`, contratto
 * dichiarativo) sia i tool al momento della proposta, così la stessa entità produce la
 * stessa chiave nei due punti.
 *
 * Gli input sono strutturali (non i DTO): lo `Static` dello schema TypeBox di un handler e
 * il DTO condiviso differiscono per qualche campo opzionale (`null` vs assente), e la
 * chiave deve dipendere solo da ciò che identifica l'entità.
 */

export interface BookUpsertDedupeInput {
  bookId?: string | null | undefined;
  /** `read` / `to_read`: due proposte con stato diverso sono intenti diversi. */
  status?: string | null | undefined;
  metadata?:
    | {
        externalId?: string | null | undefined;
        title?: string | null | undefined;
        authors?: readonly string[] | null | undefined;
      }
    | null
    | undefined;
}

/**
 * `book.upsert`: identità dell'edizione + stato proposto.
 * 1. `bookId` (update di un libro esistente);
 * 2. `metadata.externalId` (id Google Books: stabile anche per un libro nuovo);
 * 3. `titolo + autori` normalizzati (senza externalId, come la deduplica della libreria).
 *
 * Lo `status` fa parte della chiave: «aggiungi a da leggere» e «segna come letto, voto 9»
 * nello stesso turno sono due proposte legittime (entrambe finiscono sullo stesso libro via
 * `books.dedupe_key`, ma l'utente deve vedere due card) — la deduplica ferma solo i doppioni
 * veri (stessa entità, stesso intento).
 */
export function bookUpsertDedupeKey(
  payload: BookUpsertDedupeInput,
): string | null {
  const status = payload.status ?? null;
  if (payload.bookId) {
    return buildDedupeKey(["book-id", payload.bookId, status]);
  }
  const externalId = payload.metadata?.externalId;
  if (externalId && externalId.trim().length > 0) {
    return buildDedupeKey(["book-ext", externalId, status]);
  }
  const authors = payload.metadata?.authors ?? [];
  if (authors.length === 0) {
    // Titolo senza autori: identità troppo debole, meglio nessuna deduplica.
    return null;
  }
  return buildDedupeKey([
    "book",
    payload.metadata?.title,
    [...authors].sort().join(" / "),
    status,
  ]);
}

/** `book.delete`: si deduplica per libro (una sola entità per proposta). */
export function bookDeleteDedupeKey(payload: {
  bookId: string;
}): string | null {
  return buildDedupeKey(["book-delete", payload.bookId]);
}
