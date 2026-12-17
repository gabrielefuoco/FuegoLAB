/**
 * La **presenza** dal lato client (ticket 190).
 *
 * - `beat.ts` — la forma del battito (`{ appId, instanceId?, chatId?, artifactId? }`) e il
 *   contesto della vista → battito;
 * - `heartbeat.ts` — il cuore: batte solo a finestra in primo piano, a bassa frequenza,
 *   e tace in background (`visibilitychange`, `blur`/`focus`);
 * - `api.ts` — `POST /api/presence`, best effort;
 * - `usePresenceHeartbeat` — il gancio che il guscio monta una volta.
 */
export * from "./beat";
export * from "./api";
export * from "./heartbeat";
export * from "./usePresenceHeartbeat";
