/** Tipi pubblici del plugin Briefing (ticket 184). */

export type BriefingSourceKind = "rss" | "youtube";
export type BriefingSourceTier = "important" | "normal";

export interface BriefingSourceDto {
  id: string;
  instanceId: string;
  name: string;
  url: string;
  kind: BriefingSourceKind;
  tier: BriefingSourceTier;
  /** Etichetta libera facoltativa (raggruppa nel pannello, non è un elenco chiuso). */
  category: string | null;
  active: boolean;
  addedAt: string;
  lastFetchAt: string | null;
  etag: string | null;
  lastModified: string | null;
  /** Ultimo errore di fetch (messaggio), `null` se l'ultimo fetch è riuscito o non ce n'è stato. */
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface BriefingItemDto {
  id: string;
  instanceId: string;
  sourceId: string;
  guid: string;
  /** URL normalizzato (senza `utm_*`). */
  url: string;
  title: string;
  summary: string | null;
  publishedAt: string | null;
  fetchedAt: string;
}

/** Item con i dati della fonte, come lo restituisce `GET /briefing/items`. */
export interface BriefingItemView extends BriefingItemDto {
  sourceName: string;
  sourceKind: BriefingSourceKind;
  sourceTier: BriefingSourceTier;
  sourceCategory: string | null;
}

export interface CreateBriefingSourceInput {
  name: string;
  url: string;
  kind: BriefingSourceKind;
  tier?: BriefingSourceTier;
  category?: string | null;
  active?: boolean;
}

export interface UpdateBriefingSourcePatch {
  name?: string;
  url?: string;
  kind?: BriefingSourceKind;
  tier?: BriefingSourceTier;
  category?: string | null;
  active?: boolean;
}

export interface ListBriefingItemsOptions {
  /** Solo gli item il cui `fetchedAt >= since` (novità dall'ultimo giro). */
  since?: Date;
  /** Solo gli item pubblicati da `publishedSince` in poi. */
  publishedSince?: Date;
  sourceId?: string;
  /** Default 200, massimo 500. */
  limit?: number;
}

export type SourceFetchStatus = "ok" | "not_modified" | "error";

export interface SourceFetchReport {
  sourceId: string;
  name: string;
  url: string;
  status: SourceFetchStatus;
  httpStatus?: number;
  /** Inizio della finestra applicata a questa fonte (ISO). */
  windowStart: string;
  /** Entry lette dal feed (dopo il parsing). */
  parsed: number;
  /** Entry dentro la finestra (candidate all'inserimento). */
  inWindow: number;
  /** Entry nuove inserite in tabella. */
  inserted: number;
  /** Entry già viste (stesso guid o stesso URL normalizzato). */
  duplicates: number;
  /** Entry scartate perché più vecchie della finestra. */
  outOfWindow: number;
  error?: string;
}

export interface FetchReport {
  instanceId: string;
  fetchedAt: string;
  sources: SourceFetchReport[];
  totalParsed: number;
  totalInserted: number;
  errors: number;
}
