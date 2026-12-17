import {
  isNotificationType,
  type MarkNotificationReadDto,
  type MarkNotificationsReadDto,
  type NotificationPreferencesDto,
  type NotificationsDto,
} from "@fuegolab/shared/notifications";
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import { jsonError } from "../http/errors";
import { notify } from "./notify";
import {
  countUnreadNotificationsForUser,
  listNotificationPreferences,
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
  pruneNotificationsBefore,
  setNotificationPreference,
  startOfLocalDay,
  toNotificationDto,
} from "./store";

/**
 * Le rotte delle **notifiche** (ticket 189), sotto `/api`:
 *
 * | metodo | percorso                                | cosa fa                                   |
 * | ------ | --------------------------------------- | ----------------------------------------- |
 * | `GET`  | `/api/notifications`                    | quelle di **oggi** + non lette; **pota** il resto |
 * | `POST` | `/api/notifications/:id/read`           | segna letta una (idempotente)             |
 * | `POST` | `/api/notifications/read-all`           | segna lette tutte le proprie              |
 * | `GET`  | `/api/notifications/preferences`        | i quattro interruttori (default: accesi)  |
 * | `PUT`  | `/api/notifications/preferences/:type`  | accende/spegne un tipo                    |
 *
 * Lo scope è la sessione: `recipientId` è sempre `user.id`, mai un parametro. Una notifica
 * di un altro utente, o di un'istanza di cui non si è più membri, è un `404` — non un
 * `403`: non deve nemmeno essere possibile indovinare che esiste.
 *
 * La **potatura** sta nella GET (e solo lì): è una scrittura su lettura, ma idempotente —
 * due GET in parallelo fanno due delete e la seconda non trova niente. Non c'è un timer:
 * il giorno lo decide la prima apertura dell'inbox.
 */
export interface NotificationRoutesDeps {
  db?: ChatDb;
  /** Orologio iniettabile (test): decide «oggi» e il `readAt`. */
  now?: () => Date;
}

function unreadToday(db: ChatDb, userId: string, now: Date): number {
  return countUnreadNotificationsForUser(db, {
    userId,
    since: startOfLocalDay(now),
  });
}

export function createNotificationRoutes(
  deps: NotificationRoutesDeps = {},
): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const router = new Hono<AppEnv>();

  router.get("/notifications", (c) => {
    const user = c.get("user");
    const current = now();
    const since = startOfLocalDay(current);

    // Potatura: l'inbox tiene solo il giorno corrente (letta o no).
    pruneNotificationsBefore(db, since);

    const rows = listNotificationsForUser(db, { userId: user.id, since });
    const body: NotificationsDto = {
      notifications: rows.map(toNotificationDto),
      // Contato sulle stesse righe restituite: il pallino e la lista non possono divergere.
      unreadCount: rows.filter((row) => row.readAt === null).length,
    };
    return c.json(body);
  });

  /**
   * `:id/read` prima di `read-all`? Non serve: `read-all` è un segmento solo, `:id/read`
   * due, quindi Hono non li confonde. L'ordine qui è quello leggibile.
   */
  router.post("/notifications/read-all", (c) => {
    const user = c.get("user");
    const current = now();
    const marked = markAllNotificationsRead(db, { userId: user.id, now: current });
    const body: MarkNotificationsReadDto = {
      marked,
      unreadCount: unreadToday(db, user.id, current),
    };
    return c.json(body);
  });

  router.post("/notifications/:id/read", (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    if (!id) return jsonError(c, "NOT_FOUND", "Notifica non trovata", 404);
    const current = now();
    const result = markNotificationRead(db, { id, userId: user.id, now: current });
    if (!result) {
      return jsonError(c, "NOT_FOUND", "Notifica non trovata", 404);
    }
    const body: MarkNotificationReadDto = {
      notification: toNotificationDto(result.row),
      unreadCount: unreadToday(db, user.id, current),
    };
    return c.json(body);
  });

  router.get("/notifications/preferences", (c) => {
    const user = c.get("user");
    const body: NotificationPreferencesDto = {
      preferences: listNotificationPreferences(db, user.id),
    };
    return c.json(body);
  });

  router.put("/notifications/preferences/:type", async (c) => {
    const user = c.get("user");
    const type = c.req.param("type");
    if (!isNotificationType(type)) {
      return jsonError(c, "VALIDATION", `Tipo di notifica sconosciuto: "${type}"`, 400);
    }
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
    }
    const enabled =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as { enabled?: unknown }).enabled
        : undefined;
    if (typeof enabled !== "boolean") {
      return jsonError(c, "VALIDATION", "Campo 'enabled' (booleano) obbligatorio", 400);
    }
    setNotificationPreference(db, { userId: user.id, type, enabled });
    const body: NotificationPreferencesDto = {
      preferences: listNotificationPreferences(db, user.id),
    };
    return c.json(body);
  });

  return router;
}

// `notify` non si monta: è la funzione che il Core e i plugin chiamano. Riesportata qui
// accanto alle rotte perché chi importa le notifiche trova tutto in un posto.
export { notify };
