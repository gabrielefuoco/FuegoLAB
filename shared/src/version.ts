/**
 * Contratti versionati (ticket 157) — la versione minima, non un protocollo.
 *
 * Il server e i suoi client (la PWA installata sul telefono, la CLI `fuego` già
 * distribuita) non si aggiornano insieme. Perciò il vocabolario condiviso ha **un numero
 * di versione** e una regola sola, scritta in `docs/spec/10-contratti.md`:
 *
 * > una feature che cambia il protocollo aggiorna `PROTOCOL_VERSION` e la tabella;
 * > una che non lo cambia non tocca niente.
 *
 * Il numero viaggia su ogni richiesta in `X-Client-Version` e il server lo **conta**: un
 * client sotto `MIN_SUPPORTED_CLIENT` viene loggato, mai rifiutato (rifiutarlo senza il
 * conteggio renderebbe impossibile sapere quando alzare la soglia).
 *
 * ## Versione → cosa aggiunge
 *
 * | versione | cosa aggiunge |
 * | -------- | ------------- |
 * | 1 | il vocabolario che esisteva al ticket 157: tutti gli eventi di `shared/src/sse.ts` (`turn_start` … `delivery_updated`, coda compresa), i DTO di `shared/*.ts` e le rotte `/api/*` non versionate. |
 *
 * La tabella si legge dall'alto: ogni riga nuova è un **evento nuovo, una rotta nuova o un
 * `-vN` nuovo**, mai un campo tolto o rinominato dentro una riga che c'è già (`shared/src/
 * __tests__/protocolSnapshot.test.ts` è la difesa eseguibile di questa frase).
 */

/** Versione del protocollo che **questo** codice parla. Sale solo con un cambio di contratto. */
export const PROTOCOL_VERSION = 1;

/**
 * La versione più vecchia che il server serve volentieri. Sotto questa soglia il client
 * viene **loggato e contato** (`clientVersion` in `GET /api/metrics`), non rifiutato: il
 * numero serve a decidere *quando* alzare la soglia, e senza conteggio la decisione è a
 * naso. Alzarla è una scelta scritta in `docs/spec/10-contratti.md`, non un riflesso.
 */
export const MIN_SUPPORTED_CLIENT = 1;

/**
 * Header con cui ogni client dichiara la versione che parla (SSE e CLI).
 *
 * Il nome è definitivo, non "da inventare": il precedente che copiamo è
 * `TEAM_PROTOCOL_VERSION_HEADER = "OpenBot-Protocol-Version"` (OpenBot, `team-protocol/v1.ts`).
 */
export const CLIENT_VERSION_HEADER = "X-Client-Version";

/**
 * Legge `X-Client-Version`. **Non lancia mai**: un header assente, vuoto o non numerico
 * vale `0` = "non dichiarata", che è sotto qualunque minimo e finisce nel conteggio invece
 * che in un `400`. Un client vecchio non deve poter rompere il server dichiarandosi male.
 */
export function parseClientVersion(raw: string | null | undefined): number {
  if (typeof raw !== "string") return 0;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : 0;
}

/** `true` se il client dichiara almeno `MIN_SUPPORTED_CLIENT`. */
export function isClientVersionSupported(version: number): boolean {
  return Number.isSafeInteger(version) && version >= MIN_SUPPORTED_CLIENT;
}

/** Etichetta per il log e le metriche: `v3`, oppure `non dichiarata`. */
export function clientVersionLabel(version: number): string {
  return Number.isSafeInteger(version) && version > 0 ? `v${version}` : "non dichiarata";
}

/** Header da mandare con ogni richiesta: `{ "X-Client-Version": "1" }`. */
export function clientVersionHeaders(): Record<string, string> {
  return { [CLIENT_VERSION_HEADER]: String(PROTOCOL_VERSION) };
}
