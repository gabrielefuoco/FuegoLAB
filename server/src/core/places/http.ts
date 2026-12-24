/**
 * Infrastruttura HTTP condivisa dai client dei luoghi (Nominatim, Google Maps):
 * una coda serializzata con pacing minimo fra due partenze e un `fetch` con timeout
 * che non lascia mai una promise appesa (e non produce unhandled rejection dopo l'abort).
 */

import type { FetchLike } from "./fetch";

export interface SerialQueueOptions {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  minIntervalMs: number;
}

/**
 * Coda serializzata: una richiesta per volta, e almeno `minIntervalMs` fra due partenze.
 * Il clock è iniettabile così i test non aspettano davvero.
 */
export function createSerialQueue(
  options: SerialQueueOptions,
): <T>(task: () => Promise<T>) => Promise<T> {
  const { now, sleep, minIntervalMs } = options;
  let lastStartAt: number | null = null;
  let tail: Promise<unknown> = Promise.resolve();

  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(async () => {
      if (lastStartAt !== null) {
        const wait = minIntervalMs - (now() - lastStartAt);
        if (wait > 0) await sleep(wait);
      }
      lastStartAt = now();
      return await task();
    });
    // La coda non si rompe se un task fallisce: il prossimo parte comunque.
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export interface FetchWithTimeoutOptions {
  /** Default `follow` (comportamento standard di fetch). */
  redirect?: RequestRedirect;
  /** Prefisso del messaggio di timeout (es. `nominatim`, `googlemaps`). */
  label?: string;
}

/** `fetch` con timeout: dopo `timeoutMs` la richiesta viene abortita e la promise rifiuta. */
export async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  options: FetchWithTimeoutOptions = {},
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${options.label ?? "places"}: timeout dopo ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    const request = fetchImpl(url, {
      method: "GET",
      headers,
      redirect: options.redirect ?? "follow",
      signal: controller.signal,
    });
    // Una richiesta che rifiuta dopo l'abort non deve diventare unhandled rejection.
    request.catch(() => undefined);
    return await Promise.race([request, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Attesa reale (default iniettabile dei client nei test). */
export function sleepReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
