export type BookStatus = "read" | "to_read";

/** Tipi di immagine della galleria: la copertina più le immagini extra del volume. */
export type BookImageKind = "cover" | "spine" | "back" | "other";
/** Immagini extra caricabili dall'utente (la copertina la gestisce il flusso cover). */
export type BookExtraImageKind = Exclude<BookImageKind, "cover">;

export interface BookGalleryImage {
  kind: BookImageKind;
  /** URL relativo servito dall'API (es. `/api/books/covers/<file>` o `/api/books/:id/images/spine`). */
  url: string;
}

export interface BookEditionCandidate {
  externalId?: string | null;
  isbn13?: string | null;
  title: string;
  authors: string[];
  publishedYear?: number | null;
  /** Numero di pagine (Google Books `pageCount`). */
  pageCount?: number | null;
  publisher?: string | null;
  /** Codice lingua (ISO 639-1, es. "it") o nome se il codice non c'è. */
  language?: string | null;
  categories?: string[];
  /** Sinossi breve. */
  description?: string | null;
  /** Trama lunga. */
  longDescription?: string | null;
  coverUrl?: string | null;
}

export interface BookItem {
  id: string;
  externalId: string | null;
  isbn13: string | null;
  title: string;
  authors: string[];
  publishedYear: number | null;
  categories: string[];
  description: string | null;
  /** Trama lunga (Google Books `description` integrale). */
  longDescription: string | null;
  pages: number | null;
  publisher: string | null;
  /** Codice lingua ISO 639-1 (es. "it", "ko") oppure nome se il codice non è disponibile. */
  language: string | null;
  coverUrl: string | null;
  /** Copertina (se presente) come `kind: "cover"` + immagini extra caricate dall'utente. */
  gallery: BookGalleryImage[];
  status: BookStatus;
  /** Voto 0–10 con passi di 0,5 (es. 8.5). `null` = non votato. */
  rating: number | null;
  /** Etichette libere (generi/temi), filtrabili. Default `[]`. */
  flair: string[];
  notes: string | null;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookUpsertPayload {
  mode: "add" | "update";
  bookId?: string;
  status: BookStatus;
  rating: number | null;
  readAt: string | null;
  notes: string | null;
  metadata: BookEditionCandidate;
  /** Etichette libere proposte (generi/temi). */
  flair?: string[];
  alternatives?: BookEditionCandidate[];
}

export interface BookUpsertResult {
  bookId: string;
  title: string;
  status: BookStatus;
  rating: number | null;
}

export interface BookDeletePayload {
  bookId: string;
  title: string;
  authors: string[];
  coverUrl?: string | null;
  reason?: string;
}

export interface BookPatchRequest {
  status?: BookStatus;
  /** 0–10 con passi di 0,5. */
  rating?: number | null;
  readAt?: string | null;
  notes?: string | null;
  description?: string | null;
  longDescription?: string | null;
  pages?: number | null;
  publisher?: string | null;
  language?: string | null;
  flair?: string[];
}

/** `POST /api/books`: creazione diretta (senza passare dall'agente). */
export interface BookCreateRequest extends BookPatchRequest {
  title: string;
  authors?: string[];
  publishedYear?: number | null;
  isbn13?: string | null;
}
