/**
 * Cache SWR in memoria per i DTO del plugin `film`.
 *
 * Perché esiste: YACA è lento su alcune letture (`state` 2,5–3,5 s a freddo,
 * `rows` con idratazione anteprime, `esplora` con preset). Il pannello riapre
 * spesso le stesse risorse; questa cache serve subito una voce ancora valida e,
 * se scaduta ma entro la finestra `staleMax`, restituisce subito la vecchia
 * mentre un unico refresh in background aggiorna la voce.
 *
 * - chiave: stringa costruita dal chiamante (include sempre istanza e profilo);
 * - `freshTtlMs`: finestra in cui la voce è servita senza refresh;
 * - `staleMaxMs`: oltre `freshTtlMs` la voce è servita subito + refresh
 *   single-flight; oltre anche questa finestra il chiamante aspetta il loader;
 * - invalidazione per `instanceId` (o totale): un contatore di generazione
 *   impedisce a un refresh partito prima dell'invalidazione di ripopolare la
 *   cache con dati vecchi;
 * - gli errori del refresh in background non cancellano la voce stale; gli
 *   errori di un caricamento bloccante non vengono cachati.
 */

export const DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS = 60_000;
export const DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS = 15 * 60_000;
export const DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES = 200;

export interface SwrCacheOptions {
  freshTtlMs?: number;
  staleMaxMs?: number;
  maxEntries?: number;
  now?: () => number;
}

interface SwrEntry {
  instanceId: string;
  value: unknown;
  freshUntil: number;
  staleUntil: number;
}

interface SwrInFlight {
  instanceId: string;
  promise: Promise<unknown>;
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

export function createSwrCache(options: SwrCacheOptions = {}) {
  const freshTtlMs =
    options.freshTtlMs ?? DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS;
  const staleMaxMs =
    options.staleMaxMs ?? DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_FILM_RESPONSE_CACHE_MAX_ENTRIES;
  const now = options.now ?? (() => Date.now());

  const enabled = freshTtlMs > 0 && maxEntries > 0;
  const entries = new Map<string, SwrEntry>();
  const inFlight = new Map<string, SwrInFlight>();
  const generations = new Map<string, number>();

  const currentGen = (instanceId: string): number => generations.get(instanceId) ?? 0;

  const touch = (key: string, entry: SwrEntry): void => {
    entries.delete(key);
    entries.set(key, entry);
  };

  const write = (instanceId: string, key: string, value: unknown): void => {
    if (!enabled) return;
    if (entries.has(key)) entries.delete(key);
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
    const at = now();
    entries.set(key, {
      instanceId,
      value: cloneValue(value),
      freshUntil: at + freshTtlMs,
      staleUntil: at + freshTtlMs + Math.max(0, staleMaxMs),
    });
  };

  const startLoad = <T>(
    instanceId: string,
    key: string,
    loader: () => Promise<T>,
  ): Promise<T> => {
    const existing = inFlight.get(key);
    if (existing && existing.instanceId === instanceId) {
      return existing.promise.then((value) => cloneValue(value) as T);
    }
    const startGen = currentGen(instanceId);
    const promise = loader().then(
      (value) => {
        if (inFlight.get(key)?.promise === promise) inFlight.delete(key);
        if (currentGen(instanceId) === startGen) {
          write(instanceId, key, value);
        }
        return value;
      },
      (err) => {
        if (inFlight.get(key)?.promise === promise) inFlight.delete(key);
        throw err;
      },
    );
    inFlight.set(key, { instanceId, promise });
    return promise;
  };

  /**
   * Legge la voce o la carica. Va chiamata con una `key` che includa già
   * `instanceId`; `instanceId` serve solo a isolare l'invalidazione.
   */
  const getOrLoad = async <T>(
    instanceId: string,
    key: string,
    loader: () => Promise<T>,
  ): Promise<T> => {
    if (!enabled) return loader();

    const entry = entries.get(key);
    if (entry) {
      const at = now();
      if (at < entry.freshUntil) {
        touch(key, entry);
        return cloneValue(entry.value) as T;
      }
      if (at < entry.staleUntil) {
        touch(key, entry);
        if (!inFlight.has(key)) {
          // SWR: il refresh parte in background e non blocca la risposta.
          startLoad(instanceId, key, loader).catch(() => {
            // Un refresh fallito non deve cancellare la voce stale.
          });
        }
        return cloneValue(entry.value) as T;
      }
      entries.delete(key);
    }

    const value = await startLoad(instanceId, key, loader);
    return cloneValue(value) as T;
  };

  /** Invalida tutte le voci di un'istanza (o tutte se `instanceId` è assente). */
  const invalidate = (instanceId?: string): void => {
    if (instanceId) {
      generations.set(instanceId, currentGen(instanceId) + 1);
      for (const [key, entry] of entries) {
        if (entry.instanceId === instanceId) entries.delete(key);
      }
      for (const [key, pending] of inFlight) {
        if (pending.instanceId === instanceId) inFlight.delete(key);
      }
      return;
    }
    const ids = new Set<string>([
      ...generations.keys(),
      ...[...entries.values()].map((entry) => entry.instanceId),
      ...[...inFlight.values()].map((pending) => pending.instanceId),
    ]);
    for (const id of ids) {
      generations.set(id, currentGen(id) + 1);
    }
    entries.clear();
    inFlight.clear();
  };

  return { getOrLoad, invalidate };
}

export type SwrCache = ReturnType<typeof createSwrCache>;
