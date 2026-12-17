/**
 * La **presenza** dal lato client (ticket 190): la forma del battito e le regole pure che
 * dicono *cosa* si sta guardando.
 *
 * La forma è quella che il server valida su `POST /api/presence`
 * (`server/src/core/presence/store.ts`): sono i due lati dello stesso filo, non un tipo
 * condiviso perché il web non importa dal server.
 */

/**
 * Il battito: `appId` c'è sempre, il resto quando la vista lo sa. Non è un
 * `NotificationLink` (una variante per volta): è il **contesto intero** di dove si è —
 * in una chat di un'istanza si è anche in quell'istanza e in quell'app.
 */
export interface PresenceBeat {
  appId: string;
  instanceId?: string;
  chatId?: string;
  artifactId?: string;
}

/** Cosa il guscio sa della vista attiva: campi assenti o `null` = non si è lì. */
export interface PresenceView {
  appId: string;
  instanceId?: string | null;
  chatId?: string | null;
  artifactId?: string | null;
}

/**
 * Contesto della vista → battito. `null` se non c'è nemmeno l'app (non si batte a vuoto).
 * I campi vuoti si omettono: il payload resta minimo (una manciata di byte).
 */
export function buildPresenceBeat(view: PresenceView): PresenceBeat | null {
  const appId = view.appId.trim();
  if (!appId) return null;
  const beat: PresenceBeat = { appId };
  for (const field of ["instanceId", "chatId", "artifactId"] as const) {
    const value = view[field];
    if (typeof value === "string" && value.trim() !== "") beat[field] = value;
  }
  return beat;
}

/**
 * Chiave stabile del battito: due oggetti con gli stessi campi (ma identità diversa a ogni
 * render) danno la stessa chiave, così il cuore non riparte a ogni ridisegno; una vista
 * diversa dà una chiave diversa, e il battito parte subito.
 */
export function beatKey(beat: PresenceBeat | null): string {
  if (!beat) return "";
  return JSON.stringify([
    beat.appId,
    beat.instanceId ?? "",
    beat.chatId ?? "",
    beat.artifactId ?? "",
  ]);
}
