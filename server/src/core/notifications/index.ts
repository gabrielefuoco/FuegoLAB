/**
 * Le **notifiche** del Core (ticket 189).
 *
 * - `notify()` — la funzione che scrive (o zittisce) una notifica: la chiamano il Core e i
 *   plugin, con il proprio `db`.
 * - `setPresenceCheck()` — dove il ticket 190 collega la presenza, senza toccare il resto.
 * - `createNotificationRoutes()` — le rotte `/api/notifications*`.
 */
export * from "./notify";
export * from "./store";
export * from "./routes";
