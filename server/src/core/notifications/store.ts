import { and, desc, eq, exists, gte, isNull, lt } from "drizzle-orm";
import {
  NOTIFICATION_TYPES,
  type NotificationDto,
  type NotificationLink,
  type NotificationPreferenceDto,
  type NotificationType,
} from "@fuegolab/shared/notifications";
import type { ChatDb } from "../chat/messagesRepo";
import {
  instanceMembers,
  notificationPreferences,
  notifications,
} from "../db/schema";

/**
 * Le query delle notifiche (ticket 189). Nessuna rotta qui: solo SQL, così i test possono
 * provarle su un DB temporaneo senza montare un server.
 *
 * Tre regole che valgono più del resto:
 *
 * 1. **Solo le proprie.** Ogni `where` porta `recipient_id = userId` (quello della
 *    sessione, mai un parametro della richiesta).
 * 2. **Solo le istanze di cui si è ancora membri.** Le notifiche si leggono con un
 *    `EXISTS` su `instance_members`: chi è stato tolto dall'istanza non le vede più, e per
 *    lui sono un `404` come se non fossero mai esistite.
 * 3. **Solo il giorno corrente.** La `GET` pota tutto ciò che è prima della mezzanotte di
 *    oggi (letta o no): l'inbox tiene un giorno, non è un archivio.
 */

export type NotificationRow = typeof notifications.$inferSelect;

/**
 * Inizio del giorno **locale del server**: è il confine della potatura e della lettura.
 * Un solo posto in cui si decide «cos'è oggi», così GET e test non possono divergere.
 */
export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Il `link` del DTO → colonne. Le varianti sono quelle di `NotificationLink`. */
export function linkToColumns(link: NotificationLink): {
  linkKind: NotificationLink["kind"];
  linkAppId: string;
  linkChatId: string | null;
  linkArtifactId: string | null;
} {
  switch (link.kind) {
    case "app":
    case "instance":
      return {
        linkKind: link.kind,
        linkAppId: link.appId,
        linkChatId: null,
        linkArtifactId: null,
      };
    case "chat":
      return {
        linkKind: "chat",
        linkAppId: link.appId,
        linkChatId: link.chatId,
        linkArtifactId: null,
      };
    case "artifact":
      return {
        linkKind: "artifact",
        linkAppId: link.appId,
        linkChatId: null,
        linkArtifactId: link.artifactId,
      };
  }
}

/**
 * Colonne → `link`. Un `chat` senza `chat_id` (o un `artifact` senza `artifact_id`) è una
 * riga corrotta: meglio dirlo qui che disegnare un collegamento che non porta da nessuna
 * parte. Il `CHECK` non c'è in tabella — l'invariante la tiene `linkToColumns`.
 */
function linkFromRow(row: NotificationRow): NotificationLink {
  switch (row.linkKind) {
    case "app":
      return { kind: "app", appId: row.linkAppId };
    case "instance":
      return { kind: "instance", appId: row.linkAppId };
    case "chat":
      if (!row.linkChatId) {
        throw new Error(`Notifica "${row.id}": link chat senza chat_id`);
      }
      return { kind: "chat", appId: row.linkAppId, chatId: row.linkChatId };
    case "artifact":
      if (!row.linkArtifactId) {
        throw new Error(`Notifica "${row.id}": link artifact senza artifact_id`);
      }
      return {
        kind: "artifact",
        appId: row.linkAppId,
        artifactId: row.linkArtifactId,
      };
  }
}

export function toNotificationDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    instanceId: row.instanceId,
    recipientId: row.recipientId,
    type: row.type as NotificationType,
    title: row.title,
    link: linkFromRow(row),
    actorId: row.actorId,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt ? row.readAt.toISOString() : null,
  };
}

export type NewNotificationRow = typeof notifications.$inferInsert;

export function insertNotificationRow(
  db: ChatDb,
  row: NewNotificationRow,
): NotificationRow {
  db.insert(notifications).values(row).run();
  return row as NotificationRow;
}

/**
 * La **potatura**: via tutto ciò che è prima della mezzanotte di oggi, letto o no, di
 * chiunque. Idempotente (due GET in parallelo fanno due delete, la seconda non trova
 * nulla). Restituisce quante righe sono sparite.
 */
export function pruneNotificationsBefore(db: ChatDb, cutoff: Date): number {
  return db
    .delete(notifications)
    .where(lt(notifications.createdAt, cutoff))
    .returning({ id: notifications.id })
    .all().length;
}

/** «L'utente è (ancora) membro dell'istanza della notifica». */
function memberOfInstance(db: ChatDb, userId: string) {
  return exists(
    db
      .select({ one: instanceMembers.userId })
      .from(instanceMembers)
      .where(
        and(
          eq(instanceMembers.instanceId, notifications.instanceId),
          eq(instanceMembers.userId, userId),
        ),
      ),
  );
}

/** Le notifiche di oggi della persona: proprie, di istanze di cui è ancora membro. */
export function listNotificationsForUser(
  db: ChatDb,
  params: { userId: string; since: Date },
): NotificationRow[] {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientId, params.userId),
        gte(notifications.createdAt, params.since),
        memberOfInstance(db, params.userId),
      ),
    )
    // Più recenti prima: l'ultima cosa successa è quella da guardare.
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .all();
}

/** Non lette di oggi, **visibili** (stesso filtro della lista: i due numeri combaciano). */
export function countUnreadNotificationsForUser(
  db: ChatDb,
  params: { userId: string; since: Date },
): number {
  return db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientId, params.userId),
        gte(notifications.createdAt, params.since),
        isNull(notifications.readAt),
        memberOfInstance(db, params.userId),
      ),
    )
    .all().length;
}

/**
 * Segna letta **una** notifica. `null` = inesistente, di un altro, o di un'istanza di cui
 * non si è più membri: le rotte rispondono `404` in tutti e tre i casi.
 */
export function markNotificationRead(
  db: ChatDb,
  params: { id: string; userId: string; now: Date },
): { row: NotificationRow; marked: boolean } | null {
  const row = db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.id, params.id),
        eq(notifications.recipientId, params.userId),
        memberOfInstance(db, params.userId),
      ),
    )
    .get();
  if (!row) return null;
  if (row.readAt) return { row, marked: false };

  const updated = db
    .update(notifications)
    .set({ readAt: params.now })
    .where(
      and(
        eq(notifications.id, params.id),
        eq(notifications.recipientId, params.userId),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id })
    .all();
  return {
    row: { ...row, readAt: params.now },
    marked: updated.length > 0,
  };
}

/** «Segna tutte»: tutte le non lette **visibili** della persona. */
export function markAllNotificationsRead(
  db: ChatDb,
  params: { userId: string; now: Date },
): number {
  return db
    .update(notifications)
    .set({ readAt: params.now })
    .where(
      and(
        eq(notifications.recipientId, params.userId),
        isNull(notifications.readAt),
        memberOfInstance(db, params.userId),
      ),
    )
    .returning({ id: notifications.id })
    .all().length;
}

/**
 * Il tipo è acceso per quella persona? **L'assenza di riga vale acceso**: il default è
 * tutti e quattro i tipi attivi, e una preferenza nuova non richiede un backfill.
 */
export function isNotificationTypeEnabled(
  db: ChatDb,
  userId: string,
  type: NotificationType,
): boolean {
  const row = db
    .select({ enabled: notificationPreferences.enabled })
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.type, type),
      ),
    )
    .get();
  return row?.enabled ?? true;
}

/** Tutti e quattro i tipi, anche quelli mai toccati (default acceso). */
export function listNotificationPreferences(
  db: ChatDb,
  userId: string,
): NotificationPreferenceDto[] {
  const rows = db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId))
    .all();
  const byType = new Map(rows.map((row) => [row.type as NotificationType, row.enabled]));
  return NOTIFICATION_TYPES.map((type) => ({
    type,
    enabled: byType.get(type) ?? true,
  }));
}

export function setNotificationPreference(
  db: ChatDb,
  params: { userId: string; type: NotificationType; enabled: boolean },
): NotificationPreferenceDto {
  db.insert(notificationPreferences)
    .values({
      userId: params.userId,
      type: params.type,
      enabled: params.enabled,
    })
    .onConflictDoUpdate({
      target: [notificationPreferences.userId, notificationPreferences.type],
      set: { enabled: params.enabled },
    })
    .run();
  return { type: params.type, enabled: params.enabled };
}
