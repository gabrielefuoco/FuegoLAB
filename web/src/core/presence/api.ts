import type { PresenceBeat } from "./beat";

/** La rotta del battito (ticket 190): protetta, lo scope è la sessione. */
export const PRESENCE_ENDPOINT = "/api/presence";

/**
 * Manda un battito. È **best effort**: un battito perso (offline, 401 perché la sessione è
 * scaduta, 500) non è un errore da mostrare all'utente — al massimo nasce una notifica in
 * più. Per questo non lancia mai: restituisce `true` se il server l'ha accettato.
 */
export async function sendPresenceBeat(beat: PresenceBeat): Promise<boolean> {
  try {
    const res = await fetch(PRESENCE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(beat),
    });
    return res.ok;
  } catch {
    return false;
  }
}
