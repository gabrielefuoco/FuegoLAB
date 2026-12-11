/**
 * Middleware di autenticazione: nessuna istanza a livello di modulo.
 *
 * Il composition root (`createCore`) costruisce il middleware con la propria istanza
 * `auth` e il proprio `db`; per i test resta disponibile la factory.
 */
export { createRequireAuth } from "./createAuth";
