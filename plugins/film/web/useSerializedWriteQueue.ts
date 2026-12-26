import { useEffect, useRef } from "react";

export interface SerializedWriteContext {
  /** True se la coda è stata invalidata (errore o reset) o se il componente è stato smontato. */
  isStale: () => boolean;
  /** Numero di scritture attualmente in volo (inclusa quella in esecuzione). */
  inFlightCount: () => number;
  /** Incrementa l'epoca così eventuali task già accodati dopo questo non verranno eseguiti. */
  invalidate: () => void;
}

export interface SerializedWriteQueue {
  /** Accoda un'operazione asincrona garantendo esecuzione strettamente sequenziale. */
  enqueue: <T>(
    run: (ctx: SerializedWriteContext) => Promise<T>,
    staleFallback: T,
  ) => Promise<T>;
  /** Invalida le scritture in coda e azzera il contatore locale (es. cambio profilo). */
  reset: () => void;
  /** Riattiva la coda dopo un unmount/remount simulato (es. React StrictMode). */
  revive: () => void;
  /** Rende la coda inattiva allo smontaggio del componente. */
  dispose: () => void;
  /** Numero corrente di scritture accodate o in esecuzione. */
  getInFlight: () => number;
}

/**
 * Controller puro per serializzare scritture HTTP con epoch guard.
 * Usato nel pannello `film` sia per `PUT /api/film/cure` (dove ogni scrittura legge la
 * `versione` aggiornata dalla precedente) sia per Esplora (`attiva`/`ordine`, dove ogni
 * gesto invia una permutazione coerente).
 */
export function createSerializedWriteQueue(): SerializedWriteQueue {
  let chain: Promise<void> = Promise.resolve();
  let epoch = 0;
  let resetGen = 0;
  let inFlight = 0;
  let disposed = false;

  return {
    enqueue<T>(
      run: (ctx: SerializedWriteContext) => Promise<T>,
      staleFallback: T,
    ): Promise<T> {
      const epochAtEnqueue = epoch;
      const genAtEnqueue = resetGen;
      inFlight += 1;

      const decInFlight = () => {
        if (resetGen === genAtEnqueue) {
          inFlight = Math.max(0, inFlight - 1);
        }
      };

      const ctx: SerializedWriteContext = {
        isStale: () => disposed || epoch !== epochAtEnqueue,
        inFlightCount: () => (resetGen === genAtEnqueue ? inFlight : 0),
        invalidate: () => {
          epoch += 1;
        },
      };

      const task = chain.then(async (): Promise<T> => {
        if (ctx.isStale()) {
          decInFlight();
          return staleFallback;
        }
        try {
          return await run(ctx);
        } finally {
          decInFlight();
        }
      });

      // Mantiene viva la catena anche se `run` lancia un'eccezione non gestita.
      chain = task.then(
        () => undefined,
        () => undefined,
      );

      return task;
    },

    reset() {
      epoch += 1;
      resetGen += 1;
      inFlight = 0;
    },

    revive() {
      disposed = false;
    },

    dispose() {
      disposed = true;
      epoch += 1;
    },

    getInFlight() {
      return inFlight;
    },
  };
}

/**
 * Hook React che mantiene una singola coda di scrittura serializzata per l'intera vita
 * del componente e la invalida automaticamente allo smontaggio.
 */
export function useSerializedWriteQueue(): SerializedWriteQueue {
  const queueRef = useRef<SerializedWriteQueue | null>(null);
  if (queueRef.current === null) {
    queueRef.current = createSerializedWriteQueue();
  }

  useEffect(() => {
    const queue = queueRef.current;
    queue?.revive();
    return () => {
      queue?.dispose();
    };
  }, []);

  return queueRef.current;
}
