/**
 * Il primitivo dei gruppi di processi, per l'executor dell'officina.
 *
 * **Una sola implementazione**: `shared/src/process.ts`. Questo file esiste per due ragioni:
 *
 * 1. in questo repo (`bun test`, `bun run sandbox/exec-server.ts`) risolve il file condiviso;
 * 2. nell'immagine Docker `sandbox/Dockerfile` copia `shared/src/process.ts` **sopra**
 *    `/app/process.ts`, quindi il container esegue lo stesso codice, non una copia.
 *
 * Non aggiungere logica qui: se serve qualcosa, va in `shared/src/process.ts`.
 */
export * from "../shared/src/process.ts";
