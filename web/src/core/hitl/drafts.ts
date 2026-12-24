import type { PendingAction } from "@fuegolab/shared/hitl";

/**
 * Registro dei draft delle card HITL per `actionId`.
 *
 * Vive fuori da React perché il carosello viene smontato e rimontato durante la
 * vita di una stessa azione (es. passaggio dal bollo di streaming al messaggio
 * storico, o cambio e ritorno alla chat). Con un `useState` locale le scelte
 * fatte dall'utente si perdevano e la conferma finiva per inviare i valori di
 * default.
 *
 * Il draft resta finché l'azione è `pending` e viene azzerato appena passa a
 * `confirmed`, `rejected` o `expired`.
 */
const drafts = new Map<string, unknown>();
const listeners = new Set<() => void>();
let version = 0;

function notify(): void {
  version += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeHitlDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Snapshot numerico monotono per `useSyncExternalStore`. */
export function getHitlDraftsVersion(): number {
  return version;
}

export function hasHitlDraft(actionId: string): boolean {
  return drafts.has(actionId);
}

export function getHitlDraft(actionId: string): unknown {
  return drafts.get(actionId);
}

/** Ritorna il draft salvato per l'azione oppure, se assente, il `payload` iniziale. */
export function getHitlDraftOrFallback(action: PendingAction): unknown {
  return drafts.has(action.id) ? drafts.get(action.id) : action.payload;
}

export function setHitlDraft(actionId: string, value: unknown): void {
  drafts.set(actionId, value);
  notify();
}

/** Fonde `patch` sul draft corrente (o su `fallback` se non esiste ancora un draft). */
export function patchHitlDraft(
  actionId: string,
  fallback: unknown,
  patch: Partial<unknown>,
): void {
  const base = drafts.has(actionId) ? drafts.get(actionId) : fallback;
  const baseObj = typeof base === "object" && base !== null ? base : {};
  const patchObj = typeof patch === "object" && patch !== null ? patch : {};
  drafts.set(actionId, { ...baseObj, ...patchObj });
  notify();
}

export function clearHitlDraft(actionId: string): void {
  if (!drafts.delete(actionId)) return;
  notify();
}

export function clearAllHitlDrafts(): void {
  if (drafts.size === 0) return;
  drafts.clear();
  notify();
}
