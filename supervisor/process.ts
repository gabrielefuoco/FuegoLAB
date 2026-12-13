/**
 * Il primitivo dei gruppi di processi, per il supervisor.
 *
 * Come `sandbox/process.ts`: una sola implementazione (`shared/src/process.ts`), e
 * `supervisor/Dockerfile` la copia sopra `/app/supervisor/process.ts` nell'immagine.
 * Non aggiungere logica qui.
 */
export * from "../shared/src/process.ts";
