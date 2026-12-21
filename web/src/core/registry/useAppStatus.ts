import type { FrontendAppManifest } from "./types";

/**
 * La riga di stato viva di un'app in Home (D11, T09 punto 5).
 *
 * `status` nel manifest web è un **hook React** (`status?: () => string | null`), non un
 * componente: l'app decide come calcolarla (una query leggera su una sua rotta) e restituisce
 * solo il testo, oppure `null` quando non c'è niente da dire.
 *
 * Convenzione per i plugin (T16 — Libri, Viaggi, Briefing, Studio):
 * - l'hook legge **una sola** sorgente già in cache (es. `useQuery` sul conteggio dei libri da
 *   leggere) e non lancia mai: caricamento o errore → `null`;
 * - il testo è corto e in italiano, senza numeri interni all'utente («12 da leggere»,
 *   «Bozza in corso», «Ultimo briefing: ieri»);
 * - se `status` manca, la Home ricade sul conteggio dei non letti; se anche quello è zero,
 *   nessuna riga.
 *
 * I manifest sono oggetti statici (uno per app, identità stabile): la hook del plugin viene
 * chiamata sempre nello stesso ordine fra un render e l'altro. Per questo il controllo
 * `typeof app.status === "function"` è sicuro qui — non dipende da props o stato.
 */
export function useAppStatus(app: FrontendAppManifest): string | null {
  if (typeof app.status !== "function") return null;
  const line = app.status();
  if (typeof line !== "string") return null;
  const trimmed = line.trim();
  return trimmed.length > 0 ? trimmed : null;
}
