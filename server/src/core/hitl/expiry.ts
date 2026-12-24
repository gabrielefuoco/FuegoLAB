import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { pendingActions } from "../db/schema";
import { hitlNatureOf, hitlTopicsOf, type HitlAppLookup } from "./nature";
import type { HitlDatabase, PendingActionRow } from "./propose";
import { closeHitlWaitsForActions, closeHitlWaitsForChat } from "./waits";

/**
 * Scadenza delle proposte HITL (ticket 146, rivista dal ticket film-v2/01).
 *
 * **Niente timer, niente sweep**: la scadenza nasce da un **evento** o da una **lettura**.
 * La natura della card (dichiarata dall'handler, risolta a runtime) decide se le regole la
 * riguardano: le `post` non scadono mai se non con l'archivio della chat.
 *
 * | evento / lettura                                  | chi lo esegue          | effetto                                     |
 * | ------------------------------------------------- | ---------------------- | ------------------------------------------- |
 * | `PATCH /chats/:id { archived: true }`              | `chat/routes.ts`       | **tutte** le `pending` → `expired` (anche `post`) |
 * | nascita di una nuova card (`proposePendingAction`) | `hitl/propose.ts`      | `confirm` di **altri turni**, con un messaggio utente dopo → `expired` |
 * | fine del turno, politica `require-answer`          | `chat/headlessTurn.ts` | `confirm` **di quel turno** → `expired` (ticket 153) |
 * | azione diretta su un topic (PUT/DELETE del plugin) | rotta/tool del plugin  | pending (`confirm` e `post`) con topic in intersezione → `expired` (ticket film-v2/02, 04) |
 * | lettura (azioni della chat, inbox, elenchi)        | rotte/tool             | `confirm` superate e più vecchie di 24h → `expired` |
 *
 * La scadenza entra **nella stessa transazione** dell'evento che la provoca: o l'evento e
 * la scadenza committano insieme, o nessuno dei due. Il ripristino (chat de-archiviata) non
 * riapre nulla: una proposta è valida solo nel contesto in cui è nata.
 *
 * `resolved_at` viene valorizzato anche qui: è il momento in cui la riga ha smesso di essere
 * `pending`, e serve solo a ordinare la cronologia (nessun consumatore lo interpreta come
 * "confermata").
 */
export type ExpiryWriter = Pick<HitlDatabase, "update">;
type ExpiryReaderWriter = Pick<HitlDatabase, "select" | "update">;

/**
 * **Unica** definizione del TTL delle card `confirm` superate: 24 ore da `created_at`.
 * Un `post` non lo guarda nemmeno; una card ancora «ultima cosa in chat» (nessun messaggio
 * utente dopo) non scade per tempo, quindi qui non entra.
 */
export const CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Predicato SQL: «dopo questa card c'è almeno un messaggio **di una persona**?».
 *
 * L'ordine è quello **deterministico** di `chat_messages.seq` (immutabile e monotono per
 * chat, ticket 122), non un confronto di timestamp che a parità di millisecondo mente:
 * il messaggio deve stare in un **altro turno** (`turn_id <>`) e avere `seq` maggiore del
 * primo messaggio del turno della card (il messaggio che ha aperto il turno).
 *
 * Perché «altro turno»: le card dello stesso turno convivono (anche uno steer arriva nello
 * stesso turno e non deve far scadere il lavoro appena proposto). Perché `hidden = 0`: i
 * messaggi dei risvegli (slave, attese HITL, eventi di sistema) sono `role = 'user'` per la
 * contabilità del turno ma non sono una richiesta della persona.
 */
function userMessageAfterSql() {
  // I riferimenti a `pending_actions` sono qualificati a mano: dentro un frammento `sql`
  // Drizzle rende i nomi di colonna senza tabella, e nella sottoquery correlata
  // `chat_messages.chat_id`/`turn_id` (omonimi!) si legherebbero alla tabella interna.
  return sql<number>`exists (
    select 1 from chat_messages m
    where m.chat_id = pending_actions.chat_id
      and m.role = 'user'
      and m.hidden = 0
      and m.seq is not null
      and m.turn_id <> pending_actions.turn_id
      and m.seq > coalesce((
        select min(t0.seq) from chat_messages t0
        where t0.chat_id = pending_actions.chat_id
          and t0.turn_id = pending_actions.turn_id
      ), 0)
  )`;
}

/** Id delle righe indicate che hanno almeno un messaggio utente successivo. */
function idsWithUserMessageAfter(
  db: Pick<HitlDatabase, "select">,
  ids: readonly string[],
): Set<string> {
  if (ids.length === 0) return new Set();
  const rows = db
    .select({ id: pendingActions.id, after: userMessageAfterSql() })
    .from(pendingActions)
    .where(inArray(pendingActions.id, [...ids]))
    .all();
  return new Set(
    rows.filter((row) => Number(row.after) === 1).map((row) => row.id),
  );
}

/**
 * Chiude le righe indicate (`pending` → `expired`) e le attese collegate.
 * Il `WHERE status = 'pending'` è la guardia: una card già decisa non si tocca.
 */
function expireRows(
  writer: ExpiryWriter,
  ids: readonly string[],
  now: Date,
): number {
  if (ids.length === 0) return 0;
  const expired = writer
    .update(pendingActions)
    .set({ status: "expired", resolvedAt: now })
    .where(
      and(
        inArray(pendingActions.id, [...ids]),
        eq(pendingActions.status, "pending"),
      ),
    )
    .returning({ id: pendingActions.id })
    .all();
  if (expired.length > 0) {
    closeHitlWaitsForActions(writer, {
      actionIds: expired.map((row) => row.id),
      reason: "expired",
      now,
    });
  }
  return expired.length;
}

/** Evento (a): la chat è stata archiviata. Scade **tutto**, `post` compresi. */
export function expirePendingActionsForChat(
  writer: ExpiryWriter,
  chatId: string,
  now = new Date(),
): number {
  const expired = writer
    .update(pendingActions)
    .set({ status: "expired", resolvedAt: now })
    .where(
      and(
        eq(pendingActions.chatId, chatId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .returning({ id: pendingActions.id })
    .all();
  closeHitlWaitsForChat(writer, chatId, "expired", now);
  return expired.length;
}

/**
 * Evento (b), ticket film-v2/01: **superamento**.
 *
 * Quando l'agente propone una **nuova** card, le `confirm` ancora `pending` della chat che
 * stanno in un **altro turno** e hanno già un messaggio utente dopo di loro sono superate:
 * l'utente è andato avanti (o l'agente ha cambiato discorso) e quella card non è più la
 * cosa da decidere. Nella stessa transazione dell'INSERT che la provoca.
 *
 * Non si scadono: le card dello stesso turno (convivono), i `post` (si accumulano) e le
 * `confirm` che sono ancora l'ultima cosa in chat (**persistenza assoluta**).
 */
export function expireSupersededConfirmActions(
  db: ExpiryReaderWriter,
  params: {
    chatId: string;
    turnId: string;
    getApp?: HitlAppLookup;
    now?: Date;
  },
): number {
  const now = params.now ?? new Date();
  const candidates = db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.chatId, params.chatId),
        eq(pendingActions.status, "pending"),
        // Lo stesso turno non scade sé stesso, nemmeno con uno steer in mezzo.
        ne(pendingActions.turnId, params.turnId),
      ),
    )
    .all()
    .filter(
      (row) =>
        hitlNatureOf(params.getApp, row.appId, row.actionType) === "confirm",
    );
  if (candidates.length === 0) return 0;

  const superseded = idsWithUserMessageAfter(
    db,
    candidates.map((row) => row.id),
  );
  return expireRows(
    db,
    candidates.filter((row) => superseded.has(row.id)).map((row) => row.id),
    now,
  );
}

/**
 * Evento (c), ticket 153: il turno finisce e nella sua politica HITL non c'è nessuno che
 * possa rispondere (`require-answer`, cioè un run di routine).
 *
 * Il predicato è **il turno** (e la natura): una card di un altro turno non è affare di
 * questo run, e una card `post` nasce proprio per restare lì (ticket film-v2/01) — anche
 * se il run di routine che l'ha creata è finito. Le card già `confirmed`/`rejected` non si
 * toccano: un lavoro approvato durante il run non si uccide a fine run.
 *
 * Qui, a differenza di (a) e (b), non c'è una transazione da condividere: l'evento è la
 * chiusura del turno, che è una `UPDATE` sola e arriva subito dopo. Se il processo muore in
 * mezzo, il recovery all'avvio chiude il turno `PROCESS_RESTART` e il run si ritenta: una
 * card scaduta in più è la cosa meno cara che può succedere.
 */
export function expireUnansweredPendingActions(
  db: ExpiryReaderWriter,
  params: {
    chatId: string;
    turnId: string;
    getApp?: HitlAppLookup;
    now?: Date;
  },
): number {
  const now = params.now ?? new Date();
  const candidates = db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.chatId, params.chatId),
        eq(pendingActions.turnId, params.turnId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .all()
    .filter(
      (row) =>
        hitlNatureOf(params.getApp, row.appId, row.actionType) === "confirm",
    );
  return expireRows(
    db,
    candidates.map((row) => row.id),
    now,
  );
}

/**
 * Evento (d), ticket film-v2/01: **TTL 24h lazy in lettura**.
 *
 * Una card `confirm` che è stata superata da un messaggio utente (nessuna nuova card
 * dell'agente è arrivata a chiudere il discorso) e ha più di 24 ore di vita scade qui,
 * quando qualcuno la legge. La scrittura avviene in transazione (`immediate`), insieme alla
 * chiusura delle attese collegate: chi legge vede subito lo stato nuovo, e due letture
 * concorrenti non fanno doppio lavoro (`WHERE status = 'pending'`).
 *
 * Le righe candidate le passa il chiamante (che ha già filtrato per visibilità — chat o
 * inbox): qui non si decide *chi* vede cosa.
 */
export function expireOverdueConfirmActions(
  db: HitlDatabase,
  params: {
    rows: readonly PendingActionRow[];
    getApp?: HitlAppLookup;
    now?: Date;
  },
): number {
  const now = params.now ?? new Date();
  const overdue = params.rows.filter(
    (row) =>
      row.status === "pending" &&
      hitlNatureOf(params.getApp, row.appId, row.actionType) === "confirm" &&
      now.getTime() - row.createdAt.getTime() > CONFIRM_TTL_MS,
  );
  if (overdue.length === 0) return 0;

  const superseded = idsWithUserMessageAfter(
    db,
    overdue.map((row) => row.id),
  );
  const ids = overdue.filter((row) => superseded.has(row.id)).map((r) => r.id);
  if (ids.length === 0) return 0;

  return db.transaction((tx) => expireRows(tx, ids, now), {
    behavior: "immediate",
  });
}

/** Comodità per le letture di una chat: legge le `pending` della chat e applica il TTL. */
export function expireOverdueConfirmActionsForChat(
  db: HitlDatabase,
  params: { chatId: string; getApp?: HitlAppLookup; now?: Date },
): number {
  const rows = db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.chatId, params.chatId),
        eq(pendingActions.status, "pending"),
      ),
    )
    .all();
  if (rows.length === 0) return 0;
  return expireOverdueConfirmActions(db, {
    rows,
    ...(params.getApp ? { getApp: params.getApp } : {}),
    ...(params.now ? { now: params.now } : {}),
  });
}

/**
 * Evento (e), ticket film-v2/02: **invalidazione da azione diretta**.
 *
 * Quando un plugin scrive direttamente (PUT/DELETE di una rotta o di un tool: cura di una
 * riga, rinomina, eliminazione profilo) passa qui i **topic** che ha toccato; il Core scade
 * le card ancora `pending` di quella persona/app il cui handler dichiara almeno un topic in
 * intersezione. Non serve una chat: le azioni dirette arrivano anche dal pannello, quindi
 * lo scope è **utente + app** (opzionalmente ristretto a una **istanza**, che è dove vivono
 * i dati del plugin — ticket 171).
 *
 * L'invalidazione non è una scadenza da superamento: vale anche per una card che sarebbe
 * ancora «l'ultima cosa in chat», e vale per le `confirm` **e** per i `post` che dichiarano
 * topic (film-v2/04: la proposta spontanea sulla cura `post` si invalida quando la cura
 * cambia a mano) — la card non descrive più lo stato reale.
 *
 * Cosa **non** si tocca, per costruzione:
 * - i `post` **senza** topic (es. i voti): si accumulano e restano lì;
 * - gli handler senza `topics`: la card non è collegata a nessuno stato, resta valida;
 * - le card già risolte (`confirmed`/`rejected`/`expired`): il `WHERE status = 'pending'`
 *   di `expireRows` è la guardia, quindi ripetere la chiamata è idempotente;
 * - gli altri topic: un argomento non collegato non fa scadere nulla di estraneo.
 *
 * «Azione fallita non invalida» lo decide il chiamante: la funzione scade solo se la
 * scrittura è già riuscita e lui la chiama dopo. Lei stessa è **difensiva** (payload
 * illeggibile o `topics` che lancia = nessun topic), perché un'invalidazione non deve mai
 * far fallire una scrittura riuscita.
 *
 * La scadenza e la chiusura delle attese collegate (`expired`, senza risveglio: chi
 * aspettava non ha più niente da attendere) avvengono nella **stessa transazione**.
 */
export function invalidatePendingActionsByTopics(
  db: HitlDatabase,
  params: {
    appId: string;
    userId: string;
    /** Restringe a una singola istanza del plugin; assente = tutte quelle dell'utente. */
    instanceId?: string | null;
    topics: readonly string[];
    getApp?: HitlAppLookup;
    now?: Date;
  },
): number {
  const now = params.now ?? new Date();
  const wanted = new Set(
    params.topics.filter((key) => typeof key === "string" && key.length > 0),
  );
  if (wanted.size === 0) return 0;

  // Le candidate si leggono **prima** della transazione di scrittura (i topic vanno
  // calcolati in JS dal payload); la guardia `status = 'pending'` dentro `expireRows`
  // rende comunque innocuo un corridoio con un'altra scadenza o conferma.
  const candidates = db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.appId, params.appId),
        eq(pendingActions.userId, params.userId),
        eq(pendingActions.status, "pending"),
        ...(params.instanceId !== undefined
          ? [
              params.instanceId === null
                ? isNull(pendingActions.instanceId)
                : eq(pendingActions.instanceId, params.instanceId),
            ]
          : []),
      ),
    )
    .all();

  const ids = candidates
    .filter((row) =>
      hitlTopicsOf(
        params.getApp,
        row.appId,
        row.actionType,
        row.payloadJson,
      ).some((key) => wanted.has(key)),
    )
    .map((row) => row.id);
  if (ids.length === 0) return 0;

  return db.transaction((tx) => expireRows(tx, ids, now), {
    behavior: "immediate",
  });
}
