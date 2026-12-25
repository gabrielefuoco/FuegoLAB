/**
 * Cache in memoria breve con deduplica single-flight per le letture GET costose verso YACA.
 *
 * Perché esiste:
 * - Le letture principali di YACA impiegano secondi (`state` ~2,9 s, `seeds` ~1,7 s,
 *   `rows?dettagli=1` ~6,5 s, `libreria` ~2,1 s) e spesso vengono richieste più volte
 *   nello stesso turno o in parallelo dal pannello e dai tool.
 * - Un TTL breve (default 5 s) abbatte le riletture duplicate senza introdurre dati stantii.
 * - La single-flight evita la "thundering herd": due chiamate concorrenti identiche
 *   condividono la stessa richiesta HTTP.
 * - Un contatore di generazione per `instanceId` impedisce alle letture partite prima di
 *   una scrittura di ripopolare la cache con dati vecchi dopo l'invalidazione.
 */

export const DEFAULT_YACA_READ_CACHE_TTL_MS = 5_000;
export const DEFAULT_YACA_READ_CACHE_MAX_ENTRIES = 200;

const CACHEABLE_READ_PATHS = new Set<string>([
  "/api/agent/v1/state",
  "/api/agent/v1/seeds",
  "/api/agent/v1/rows",
  "/api/agent/v1/cure",
  "/api/profilo",
  "/api/profilo/profili",
  "/api/profilo/cataloghi",
  "/api/profilo/libreria",
  "/api/agent/v1/stremio/libreria",
  "/api/agent/v1/stremio/libreria/diagnostica",
  "/api/agent/v1/stremio/libreria/meta",
  "/api/agent/v1/stremio/libreria/snapshot",
  "/api/agent/v1/stremio/addon",
  "/api/agent/v1/stremio/profili",
]);

const STREMIO_PROFILE_ADDONS_RE = /^\/api\/agent\/v1\/stremio\/profili\/[^/]+\/addon$/;

/** POST intrinsecamente di sola lettura: non devono svuotare la cache letture. */
const READ_ONLY_POST_PATHS = new Set<string>([
  "/api/configurazione/anteprima",
  "/api/agent/v1/explain",
  "/api/agent/v1/semi/dettagli",
  "/api/profilo/cataloghi/valuta",
]);

function splitPathname(pathname: string): { path: string; search: string } {
  const qIndex = pathname.indexOf("?");
  if (qIndex === -1) return { path: pathname, search: "" };
  return { path: pathname.slice(0, qIndex), search: pathname.slice(qIndex + 1) };
}

/** True se il path GET rientra nelle letture costose autorizzate alla cache breve. */
export function isCacheableReadPath(pathname: string): boolean {
  const { path } = splitPathname(pathname);
  return CACHEABLE_READ_PATHS.has(path) || STREMIO_PROFILE_ADDONS_RE.test(path);
}

/** True se il metodo/path è una mutazione o compilazione che deve invalidare la cache. */
export function isWriteInvalidatingRequest(method: string, pathname: string): boolean {
  const upper = method.toUpperCase();
  if (upper === "GET" || upper === "HEAD" || upper === "OPTIONS") return false;
  const { path } = splitPathname(pathname);
  if (upper === "POST" && READ_ONLY_POST_PATHS.has(path)) return false;
  return true;
}

/**
 * Costruisce la chiave canonica di cache: `instanceId + profileId + path + query`.
 * I parametri query sono ordinati così permutazioni equivalenti condividono la stessa voce
 * e profili/istanze diversi non possono mai condividere risultati.
 */
export function buildReadCacheKey(instanceId: string, pathname: string): string {
  const { path, search } = splitPathname(pathname);
  const params = new URLSearchParams(search);
  const profileId = (params.get("profileId") ?? "").trim() || "active";
  const sorted = new URLSearchParams(
    [...params.entries()].sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey),
    ),
  );
  return `${instanceId}\0${profileId}\0${path}\0${sorted.toString()}`;
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

export interface ReadCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

interface CacheEntry {
  instanceId: string;
  value: unknown;
  expiresAt: number;
}

interface InFlightEntry {
  instanceId: string;
  promise: Promise<unknown>;
}

export function createReadCache(options: ReadCacheOptions = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_YACA_READ_CACHE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_YACA_READ_CACHE_MAX_ENTRIES;
  const now = options.now ?? (() => Date.now());

  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, InFlightEntry>();
  const generations = new Map<string, number>();

  const currentGen = (instanceId: string): number => generations.get(instanceId) ?? 0;

  const readValid = (key: string): { hit: true; value: unknown } | { hit: false } => {
    if (ttlMs <= 0) return { hit: false };
    const entry = entries.get(key);
    if (!entry) return { hit: false };
    if (entry.expiresAt <= now()) {
      entries.delete(key);
      return { hit: false };
    }
    // Aggiorna la posizione LRU in fondo alla Map.
    entries.delete(key);
    entries.set(key, entry);
    return { hit: true, value: cloneValue(entry.value) };
  };

  const write = (instanceId: string, key: string, value: unknown): void => {
    if (ttlMs <= 0 || maxEntries <= 0) return;
    if (entries.has(key)) entries.delete(key);
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
    entries.set(key, {
      instanceId,
      value: cloneValue(value),
      expiresAt: now() + ttlMs,
    });
  };

  const getOrLoad = async <T>(
    instanceId: string,
    key: string,
    loader: () => Promise<T>,
  ): Promise<T> => {
    const cached = readValid(key);
    if (cached.hit) return cached.value as T;

    const existing = inFlight.get(key);
    if (existing) {
      const shared = await existing.promise;
      return cloneValue(shared) as T;
    }

    const startGen = currentGen(instanceId);
    const promise = loader().then(
      (value) => {
        if (inFlight.get(key) === entry) inFlight.delete(key);
        // Se è avvenuta una scrittura mentre questa GET era in volo, non ripopoliamo la cache.
        if (currentGen(instanceId) === startGen) {
          write(instanceId, key, value);
        }
        return value;
      },
      (err) => {
        if (inFlight.get(key) === entry) inFlight.delete(key);
        // Mai cachare risposte d'errore.
        throw err;
      },
    );
    const entry: InFlightEntry = { instanceId, promise };
    inFlight.set(key, entry);

    const result = await promise;
    return cloneValue(result);
  };

  const invalidateInstance = (instanceId: string): void => {
    generations.set(instanceId, currentGen(instanceId) + 1);
    for (const [key, entry] of entries) {
      if (entry.instanceId === instanceId) entries.delete(key);
    }
    for (const [key, entry] of inFlight) {
      if (entry.instanceId === instanceId) inFlight.delete(key);
    }
  };

  const invalidateAll = (): void => {
    for (const instanceId of new Set([
      ...generations.keys(),
      ...[...entries.values()].map((e) => e.instanceId),
      ...[...inFlight.values()].map((e) => e.instanceId),
    ])) {
      generations.set(instanceId, currentGen(instanceId) + 1);
    }
    entries.clear();
    inFlight.clear();
  };

  return {
    getOrLoad,
    invalidateInstance,
    invalidateAll,
    stats: () => ({ size: entries.size, inFlight: inFlight.size }),
  };
}

export type ReadCache = ReturnType<typeof createReadCache>;
