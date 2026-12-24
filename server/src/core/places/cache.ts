/**
 * Cache calda in memoria con TTL (ticket 244), dietro un'interfaccia minima.
 *
 * Le chiavi e i TTL sono quelli decisi il 24 dicembre (`to-questionnaire-posti-viaggi.md`):
 * dettagli `place_id` 30 g · query→`fid` 7 g · geocode 30 g · foto 7 g · negativi 1 h.
 * Non è la persistenza — quella è la tabella `places` (`places/store.ts`): quando arriverà
 * il **Redis condiviso** cambierà solo l'implementazione dietro `TtlCache` (`get`/`set`/
 * `delete` restano gli stessi, quindi chi la usa non si tocca).
 *
 * Clock iniettabile (`now`) e tetto di memoria (`maxEntries`): nei test nessun timer vero,
 * in produzione niente crescita illimitata.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Dettagli di un posto per `place_id` (o `osm_id`): 30 giorni. */
export const PLACE_DETAILS_TTL_MS = 30 * DAY_MS;
/** Query → feature id (`fid`) dello scraping Maps: 7 giorni. */
export const QUERY_FID_TTL_MS = 7 * DAY_MS;
/** Risultato di geocodifica Nominatim: 30 giorni. */
export const GEOCODE_TTL_MS = 30 * DAY_MS;
/** URL delle foto: 7 giorni. */
export const PHOTO_TTL_MS = 7 * DAY_MS;
/** Risposta negativa (nessun risultato / errore): 1 ora. */
export const NEGATIVE_TTL_MS = HOUR_MS;

export const DEFAULT_TTL_CACHE_MAX_ENTRIES = 500;

/**
 * L'interfaccia minima della cache: tre metodi, niente scadenze esplicite né iterazione.
 * È il seam per Redis: stessa forma, stessa semantica (`get` di una voce scaduta è un
 * `undefined`, `set` con `ttlMs <= 0` cancella).
 */
export interface TtlCache {
  get<T = unknown>(key: string): T | undefined;
  set<T = unknown>(key: string, value: T, ttlMs: number): void;
  delete(key: string): void;
}

export interface TtlCacheOptions {
  /** Orologio iniettabile (ms epoch). Default `Date.now`. */
  now?: () => number;
  /** Tetto di voci in memoria: oltre, si butta la più vecchia. Default 500. */
  maxEntries?: number;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

export function createTtlCache(options: TtlCacheOptions = {}): TtlCache {
  const now = options.now ?? (() => Date.now());
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_TTL_CACHE_MAX_ENTRIES));
  const entries = new Map<string, CacheEntry>();

  const pruneExpired = (currentTime: number): void => {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= currentTime) entries.delete(key);
    }
  };

  return {
    get<T = unknown>(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value as T;
    },

    set<T = unknown>(key: string, value: T, ttlMs: number): void {
      const currentTime = now();
      // Un TTL non positivo equivale a non mettere in cache (e cancella l'eventuale voce).
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
        entries.delete(key);
        return;
      }
      pruneExpired(currentTime);
      // Riscrivere una chiave esistente la rimette in coda all'ordine di inserimento.
      entries.delete(key);
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      entries.set(key, { value, expiresAt: currentTime + ttlMs });
    },

    delete(key: string): void {
      entries.delete(key);
    },
  };
}
