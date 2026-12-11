/**
 * Chiavi di idempotenza per le richieste HITL (ticket 127).
 *
 * Ogni conferma porta un `requestId` stabile: se la risposta si perde per rete, il
 * retry riusa la stessa chiave e il server restituisce la risposta salvata invece di
 * rieseguire il commit. La chiave cambia se cambia il payload (diverso payload con la
 * stessa chiave sarebbe `409 IDEMPOTENCY_CONFLICT`).
 */
export function newHitlRequestId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  return `hitl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

interface RequestIdEntry {
  signature: string;
  requestId: string;
}

/**
 * Piccolo registro in memoria (ref del componente): `get(key, signature)` riusa la
 * chiave finché la firma del payload non cambia, `forget(key)` la chiude quando la
 * richiesta è conclusa (riuscita, o con un conflitto da riconciliare).
 */
export class HitlRequestIdStore {
  private readonly entries = new Map<string, RequestIdEntry>();

  get(key: string, signature: string): string {
    const entry = this.entries.get(key);
    if (entry && entry.signature === signature) {
      return entry.requestId;
    }
    const requestId = newHitlRequestId();
    this.entries.set(key, { signature, requestId });
    return requestId;
  }

  forget(key: string): void {
    this.entries.delete(key);
  }
}

/** Firma stabile del payload lato client (solo per riusare la chiave, non è l'hash del server). */
export function payloadSignature(payload: unknown): string {
  try {
    return JSON.stringify(payload) ?? "undefined";
  } catch {
    return String(payload);
  }
}
