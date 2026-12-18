import { readErrorMessage } from "@/core/http/errorMessage";
import type { InboxDto } from "@fuegolab/shared/inbox";
import { INBOX_MAX_LIMIT } from "@fuegolab/shared/inbox";
import type {
  MarkNotificationReadDto,
  MarkNotificationsReadDto,
  NotificationPreferencesDto,
  NotificationType,
  NotificationsDto,
} from "@fuegolab/shared/notifications";

/**
 * Le chiamate alle rotte delle **notifiche** (ticket 189/192), fuori dai componenti.
 *
 * Tutte le risposte hanno la stessa forma degli errori (`{ message }`): qui si legge una
 * volta sola e si porta lo `status` appresso, così il chiamante distingue un `401` da un
 * errore qualsiasi.
 */
export class NotificationsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "NotificationsApiError";
    this.status = status;
  }
}

async function readError(res: Response, fallback: string): Promise<NotificationsApiError> {
  return new NotificationsApiError(
    res.status,
    await readErrorMessage(res, `${fallback} (${res.status})`),
  );
}

async function jsonRequest<T>(
  url: string,
  init: RequestInit,
  fallback: string,
): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) throw await readError(res, fallback);
  return (await res.json()) as T;
}

/** `GET /api/notifications`: solo le notifiche di oggi + il conteggio delle non lette. */
export function fetchNotifications(): Promise<NotificationsDto> {
  return jsonRequest<NotificationsDto>(
    "/api/notifications",
    { method: "GET" },
    "Impossibile leggere le notifiche",
  );
}

/** `POST /api/notifications/:id/read`: idempotente. */
export function markNotificationRead(id: string): Promise<MarkNotificationReadDto> {
  return jsonRequest<MarkNotificationReadDto>(
    `/api/notifications/${encodeURIComponent(id)}/read`,
    { method: "POST" },
    "Impossibile segnare la notifica",
  );
}

/** `POST /api/notifications/read-all`: segna lette tutte le proprie. */
export function markAllNotificationsRead(): Promise<MarkNotificationsReadDto> {
  return jsonRequest<MarkNotificationsReadDto>(
    "/api/notifications/read-all",
    { method: "POST" },
    "Impossibile segnare le notifiche",
  );
}

/** `GET /api/notifications/preferences`: i quattro tipi, anche quelli mai toccati. */
export function fetchNotificationPreferences(): Promise<NotificationPreferencesDto> {
  return jsonRequest<NotificationPreferencesDto>(
    "/api/notifications/preferences",
    { method: "GET" },
    "Impossibile leggere le preferenze",
  );
}

/** `PUT /api/notifications/preferences/:type` con `{ enabled }`. */
export function setNotificationPreference(
  type: NotificationType,
  enabled: boolean,
): Promise<NotificationPreferencesDto> {
  return jsonRequest<NotificationPreferencesDto>(
    `/api/notifications/preferences/${encodeURIComponent(type)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
    "Impossibile salvare la preferenza",
  );
}

/**
 * Le azioni HITL ancora in attesa (`GET /api/inbox`, che resta la lettura aggregata del
 * core). Il popup delle notifiche la usa **solo** per trovare la card da disegnare su una
 * notifica di tipo `hitl`: il DTO della notifica non porta il payload dell'azione.
 */
export function fetchPendingHitlActions(limit = INBOX_MAX_LIMIT): Promise<InboxDto> {
  return jsonRequest<InboxDto>(
    `/api/inbox?limit=${encodeURIComponent(String(limit))}`,
    { method: "GET" },
    "Impossibile leggere le azioni in attesa",
  );
}
