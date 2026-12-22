/**
 * Un caricatore **idempotente**: la promise è la cache, quindi ripetere la chiamata non
 * rilancia l'`import()` (che scaricherebbe di nuovo il chunk). Se l'import fallisce la
 * cache si azzera, così il tentativo successivo riparte da zero.
 */
export function createPreloader<T>(load: () => Promise<T>): () => Promise<T> {
  let chunk: Promise<T> | null = null;
  return () => {
    if (!chunk) {
      chunk = load().catch((error: unknown) => {
        chunk = null;
        throw error;
      });
    }
    return chunk;
  };
}
