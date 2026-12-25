import { getDefaultDb } from "@core/db/client";
import { invalidatePendingActionsByTopics } from "@core/hitl/expiry";
import type { HitlHandler } from "@core/hitl/handlerTypes";
import type { HitlAppLookup } from "@core/hitl/nature";
import type { HitlDatabase } from "@core/hitl/propose";

/**
 * Topic di invalidazione delle card HITL del plugin `film` (ticket film-v2/02 e 04).
 *
 * Le **card** (handler) e le **azioni dirette** (tool e rotte del pannello) dichiarano gli
 * stessi topic: quando l'azione diretta riesce, il Core scade le card pending che ne
 * condividono almeno uno — sono proposte su uno stato che nel frattempo è cambiato.
 *
 * Forma delle chiavi (documentata qui una volta per tutte):
 * - `film:cure:<profilo>` — la cura del profilo. `<profilo>` è l'id YACA esplicito, oppure
 *   l'alias `active` quando la richiesta omette `profileId` (cioè «profilo attivo»): così
 *   una proposta fatta sul profilo attivo e una scrittura diretta sul profilo attivo si
 *   incontrano sempre, senza dover risolvere l'id.
 * - `film:profilo:<id>` — l'anagrafica di un profilo (rinomina, eliminazione).
 *
 * Le operazioni che *non* cambiano la cura o i profili (compila, cataloghi, watchlist,
 * segnali, istantanee) non passano topic: non esiste una card da invalidare per loro.
 */
export const FILM_APP_ID = "film";

/** Topic della cura: `film:cure:<id>` oppure `film:cure:active` se il profilo non è indicato. */
export function filmCureTopic(profileId?: string | null): string {
  const id = typeof profileId === "string" ? profileId.trim() : "";
  return `film:cure:${id || "active"}`;
}

/** Topic dell'anagrafica di un profilo: `film:profilo:<id>`. */
export function filmProfileTopic(profileId: string): string {
  return `film:profilo:${profileId.trim()}`;
}

/** Topic toccati da una scrittura della cura (`scrivi_cura`, `PUT /api/film/cure`, svuota). */
export function filmCureTopics(profileId?: string | null): string[] {
  return [filmCureTopic(profileId)];
}

/**
 * Topic toccati dalla rinomina di un profilo: solo l'anagrafica. La cura non cambia, quindi
 * una proposta di riga resta valida; si invalida invece l'eventuale card di eliminazione
 * (o un'altra rinomina) che descriveva il profilo con il nome vecchio.
 */
export function filmProfileRenameTopics(profileId: string): string[] {
  return [filmProfileTopic(profileId)];
}

/**
 * Topic toccati dall'**eliminazione** di un profilo: l'anagrafica **e** la sua cura. Il
 * profilo sparisce insieme a cura e istantanee, quindi anche una proposta spontanea di riga
 * su quel profilo non ha più nulla su cui essere applicata.
 */
export function filmProfileDeleteTopics(profileId: string): string[] {
  return [filmProfileTopic(profileId), filmCureTopic(profileId)];
}

/**
 * Topic toccati dal **cambio tipo** di un profilo (`generale | anime | bambini`): YACA
 * elimina tutte le istantanee del profilo lasciando la cura, ma le card pendenti sul
 * profilo o sulle righe dell'istantanea vecchia non descrivono più la home reale.
 */
export function filmProfileTypeChangeTopics(profileId: string): string[] {
  return [filmProfileTopic(profileId), filmCureTopic(profileId)];
}

/**
 * Topic della collezione addon Stremio (`film:stremio:addon`): quando una modifica o un
 * ripristino viene confermato, eventuali altre card addon pendenti si invalidano perché
 * mostrano ordine/versione/totale ormai superati.
 */
export function filmStremioAddonTopic(): string {
  return "film:stremio:addon";
}

/** Topic toccati dalle scritture confermate sulla collezione addon Stremio. */
export function filmStremioAddonTopics(): string[] {
  return [filmStremioAddonTopic()];
}

/**
 * I db su cui provare l'invalidazione, in ordine di preferenza.
 *
 * - il `db` **esplicito** del plugin (nei test: il db temporaneo passato alla factory);
 * - il db **vero** del Core, quello installato da `createCore` (`getDefaultDb()`).
 *
 * Perché entrambi: in produzione il Core passa al plugin lo **scoped db** (confine tabelle:
 * solo `pending_actions`), ma l'invalidazione chiude anche le attese collegate
 * (`hitl_waits`), che stanno fuori da quel confine — lo scoped db lancia
 * `TableBoundaryError` e si passa al db vero. Nei test nessun db di default è installato
 * (o potrebbe essere quello di un altro test): si usa il db esplicito e si è a posto.
 * Nessun candidato utilizzabile = niente invalidazione (difensivo: è un effetto
 * collaterale di una scrittura già riuscita, non deve rompere nulla).
 */
export function filmInvalidationDatabases(
  explicit?: HitlDatabase | null,
): Array<() => HitlDatabase | null> {
  const candidates: Array<() => HitlDatabase | null> = [];
  if (explicit) candidates.push(() => explicit);
  candidates.push(() => {
    try {
      return getDefaultDb();
    } catch {
      return null;
    }
  });
  return candidates;
}

export interface FilmTopicInvalidatorInput {
  userId: string;
  /** Istanza della chat (tool) o della rotta (pannello): restringe l'invalidazione. */
  instanceId?: string | null;
  topics: readonly string[];
}

/**
 * Invalida le card HITL del plugin i cui topic intersecano quelli passati.
 * Best-effort per contratto: qualunque errore (db assente, confine, handler rotto) viene
 * inghiottito e la scrittura già riuscita resta riuscita.
 */
export type FilmTopicInvalidator = (input: FilmTopicInvalidatorInput) => number;

export interface FilmTopicInvalidatorOptions {
  /** Db candidati, in ordine (vedi `filmInvalidationDatabases`), risolti a ogni chiamata. */
  databases: ReadonlyArray<() => HitlDatabase | null>;
  /** Handler del plugin: servono a leggere i topic dichiarati (nessun I/O). */
  hitlHandlers: Record<string, HitlHandler | undefined>;
  getApp?: HitlAppLookup;
  now?: () => Date;
}

export function createFilmTopicInvalidator(
  options: FilmTopicInvalidatorOptions,
): FilmTopicInvalidator {
  // I topic delle card si calcolano dall'handler registrato: passiamo quelli del plugin
  // esplicitamente, senza dipendere dal registry (nei test l'app non è montata lì).
  const getApp: HitlAppLookup =
    options.getApp ??
    ((appId) =>
      appId === FILM_APP_ID ? { hitlHandlers: options.hitlHandlers } : undefined);

  return (input) => {
    if (input.topics.length === 0) return 0;
    for (const resolve of options.databases) {
      try {
        const database = resolve();
        if (!database) continue;
        return invalidatePendingActionsByTopics(database, {
          appId: FILM_APP_ID,
          userId: input.userId,
          ...(input.instanceId !== undefined
            ? { instanceId: input.instanceId }
            : {}),
          topics: input.topics,
          getApp,
          ...(options.now ? { now: options.now() } : {}),
        });
      } catch {
        // Questo db non è utilizzabile per l'invalidazione (es. confine tabelle dello
        // scoped db): si prova il candidato successivo.
      }
    }
    return 0;
  };
}
