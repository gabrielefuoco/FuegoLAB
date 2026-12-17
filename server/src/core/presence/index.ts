/**
 * La **presenza** del Core (ticket 190).
 *
 * - `PresenceStore` — l'ultimo battito per utente, in memoria, con TTL corto; `isPresent`
 *   è il `PresenceCheck` che `notify()` consulta per zittire ciò che stai già guardando.
 * - `createPresenceRoutes()` — `POST /api/presence`, il battito del client.
 */
export * from "./store";
export * from "./routes";
