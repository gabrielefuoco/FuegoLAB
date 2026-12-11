import type { PendingActionRow } from "./propose";

/**
 * Idempotenza di **richiesta** (ticket 127, review Q11): chiave `requestId` +
 * hash canonico del payload.
 *
 * Il contratto e' volutamente senza tabelle aggiuntive: la richiesta che ha risolto
 * un'azione resta scritta sulla riga stessa (`pending_actions.request_id` +
 * `pending_actions.payload_hash`), cosi' il replay restituisce la risposta salvata
 * (il DTO dell'azione) senza ricalcolarla.
 *
 * Nessuna scadenza/TTL: lo stato `expired` è il ticket 146, e si applica per evento
 * (archiviazione della chat o nuovo turno), mai per orologio.
 */

export type HitlIntent = "confirm" | "reject";

/**
 * JSON canonico stabile: chiavi ordinate ricorsivamente, array nell'ordine dato.
 * `JSON.stringify` dell'oggetto cosi' com'e' NON va bene: due client possono
 * serializzare le stesse chiavi in ordine diverso.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const parts: string[] = [];
  for (const key of keys) {
    if (record[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  }
  return `{${parts.join(",")}}`;
}

export function sha256Hex(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

/** `payloadHash = sha256(canonicalJson(payload))`. */
export function payloadHashOf(payload: unknown): string {
  return sha256Hex(canonicalJson(payload));
}

/**
 * Il reject non ha payload: l'hash della richiesta e' un marcatore namespaced,
 * cosi' due reject della stessa azione restano replay idempotenti.
 */
export const REJECT_REQUEST_HASH = sha256Hex("hitl:reject");

/**
 * Ogni item di un batch ha la sua sotto-chiave (`<batchRequestId>#<index>`): un retry
 * dopo caduta di rete a meta' batch non riesegue gli item gia' committati.
 */
export function batchItemRequestId(
  requestId: string,
  index: number,
): string {
  return `${requestId}#${index}`;
}

export type RedeliveryDecision =
  | { kind: "pending" }
  | { kind: "replay" }
  | { kind: "idempotency-conflict" }
  | { kind: "state-conflict" };

export interface RedeliveryParams {
  requestId?: string | null;
  requestHash: string;
  intent: HitlIntent;
}

type RedeliveryRow = Pick<
  PendingActionRow,
  "status" | "requestId" | "payloadHash"
>;

/**
 * Le 4 regole di idempotenza della review Q11 applicate a un'azione gia' risolta.
 *
 * 1. stesso `requestId` + stesso hash  -> `replay` (200 con la risposta salvata);
 * 2. stesso `requestId` + hash diverso -> `idempotency-conflict` (409);
 * 3. `requestId` diverso/assente + stesso hash -> `replay` (retrocompatibile col
 *    doppio tap dei client legacy);
 * 4. `requestId` diverso/assente + hash diverso o stato opposto -> `state-conflict`
 *    (409 con `currentAction`, la UI si riconcilia).
 *
 * Regola 0 (ticket 146): una proposta `expired` è **sempre** un conflitto, anche con la
 * stessa `requestId` e lo stesso hash. La scadenza non è un esito della richiesta: è il
 * contesto che è cambiato (chat archiviata o nuovo turno), quindi non esiste replay che
 * possa restituire 200 su una card che l'utente non può più confermare.
 */
export function decideRedelivery(
  row: RedeliveryRow,
  params: RedeliveryParams,
): RedeliveryDecision {
  if (row.status === "pending") {
    return { kind: "pending" };
  }

  if (row.status === "expired") {
    return { kind: "state-conflict" };
  }

  if (params.requestId && row.requestId === params.requestId) {
    return row.payloadHash === params.requestHash
      ? { kind: "replay" }
      : { kind: "idempotency-conflict" };
  }

  if (row.payloadHash === null) {
    // Riga risolta prima della migrazione 0005: si conserva la semantica storica
    // (confirm su confirmed -> 200, reject su rejected -> 200, stato opposto -> 409).
    const opposite = params.intent === "confirm" ? "rejected" : "confirmed";
    return row.status === opposite
      ? { kind: "state-conflict" }
      : { kind: "replay" };
  }

  return row.payloadHash === params.requestHash
    ? { kind: "replay" }
    : { kind: "state-conflict" };
}
