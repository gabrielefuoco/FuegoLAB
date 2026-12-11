/**
 * Chiave di deduplica delle proposte HITL (ticket 128).
 *
 * Il dominio dichiara l'identità della proposta con `HitlHandler.computeDedupeKey`;
 * `proposePendingAction` la salva in `pending_actions.dedupe_key` e l'indice unico
 * parziale `uq_pending_active_dedupe` fa la deduplica in O(log n), senza mai leggere il
 * payload delle altre righe.
 *
 * Regola d'oro: **meglio `null` che una chiave ambigua**. Una chiave sbagliata non crea
 * un duplicato in più, nasconde una proposta legittima; quando l'identità non è certa il
 * dominio deve restituire `null` (nessuna deduplica).
 */

/** Oltre questa lunghezza la chiave viene troncata (l'indice resta leggero). */
const MAX_DEDUPE_KEY_LENGTH = 200;

/**
 * Normalizza una parte della chiave: minuscole, niente diacritici, spazi collassati.
 * `null` se la parte è vuota o assente: la chiave risultante sarà `null`.
 */
export function normalizeDedupePart(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Compone una chiave `namespace:parte:parte...` normalizzando ogni parte.
 * Restituisce `null` se una parte è mancante o vuota (identità incompleta).
 */
export function buildDedupeKey(
  parts: ReadonlyArray<string | null | undefined>,
): string | null {
  if (parts.length === 0) return null;
  const normalized: string[] = [];
  for (const part of parts) {
    const value = normalizeDedupePart(part);
    if (value === null) return null;
    normalized.push(value);
  }
  return truncateDedupeKey(normalized.join(":"));
}

/** Tronca la chiave a `MAX_DEDUPE_KEY_LENGTH` caratteri (confine dei byte dell'indice). */
export function truncateDedupeKey(key: string): string {
  return key.length > MAX_DEDUPE_KEY_LENGTH
    ? key.slice(0, MAX_DEDUPE_KEY_LENGTH)
    : key;
}

/**
 * Chiave pronta per il DB: solo `trim` (l'identità la decide il dominio, non il core) e
 * `null` quando è vuota. Nessuna conversione di caso: due id diversi restano diversi.
 */
export function normalizeDedupeKey(
  key: string | null | undefined,
): string | null {
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  return trimmed.length > 0 ? truncateDedupeKey(trimmed) : null;
}
