/**
 * Le **notifiche** del Core (ticket 189): un avviso per persona, con memoria
 * (letto/non letto), generato da un fatto che la riguarda.
 *
 * Qui vive solo il vocabolario condiviso fra server e web: i quattro tipi, la forma del
 * **collegamento** che apre il click, e i DTO delle rotte `/api/notifications*`.
 *
 * Il collegamento è un oggetto **strutturato**, non un URL: le notifiche le scrive il
 * server, ma i percorsi del launcher e delle app li conosce solo il web (un plugin può
 * cambiare `basePath`, una chat non ha un URL proprio). 192 traduce `link` in navigazione,
 * 193 lo usa per capire su *cosa* si sta battendo la presenza.
 *
 * Convenzioni (invarianti, non suggerimenti):
 * - `appId` c'è **sempre** in ogni variante: il web lo usa per risalire all'app;
 * - l'**istanza** non sta nel link, sta sulla notifica (`instanceId`): una notifica senza
 *   istanza non esiste;
 * - `chatId` c'è solo per `kind: "chat"`, `artifactId` solo per `kind: "artifact"`.
 */

/** I tipi di notifica (le sorgenti del ticket 191; `agent` dalla mappa 12, ticket 229). */
export const NOTIFICATION_TYPES = [
  "mention",
  "artifact",
  "hitl",
  "member",
  "agent",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** I bersagli possibili di un click: app, istanza, chat, artefatto. */
export const NOTIFICATION_LINK_KINDS = [
  "app",
  "instance",
  "chat",
  "artifact",
] as const;

export type NotificationLinkKind = (typeof NOTIFICATION_LINK_KINDS)[number];

export type NotificationLink =
  | { kind: "app"; appId: string }
  | { kind: "instance"; appId: string }
  | { kind: "chat"; appId: string; chatId: string }
  | { kind: "artifact"; appId: string; artifactId: string };

export function isNotificationType(value: unknown): value is NotificationType {
  return (
    typeof value === "string" &&
    (NOTIFICATION_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Una notifica come la legge il client. `readAt` null = non letta; `actorId` null = l'ha
 * causata l'agente (per una menzione è invece l'utente che ha scritto).
 */
export interface NotificationDto {
  id: string;
  instanceId: string;
  recipientId: string;
  type: NotificationType;
  title: string;
  link: NotificationLink;
  actorId: string | null;
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601, `null` finché non è letta. */
  readAt: string | null;
}

/** `GET /api/notifications`: solo le notifiche di **oggi** (la GET pota il resto). */
export interface NotificationsDto {
  notifications: NotificationDto[];
  /** Non lette fra quelle restituite (stesse righe, nessun secondo stato). */
  unreadCount: number;
}

/** `POST /api/notifications/read-all`: quante righe sono passate da non lette a lette. */
export interface MarkNotificationsReadDto {
  marked: number;
  unreadCount: number;
}

/** `POST /api/notifications/:id/read`: la notifica aggiornata e il nuovo conteggio. */
export interface MarkNotificationReadDto {
  notification: NotificationDto;
  unreadCount: number;
}

/** `GET /api/notifications/preferences`: tutti e quattro i tipi, anche quelli mai toccati. */
export interface NotificationPreferencesDto {
  preferences: Array<{ type: NotificationType; enabled: boolean }>;
}

export interface NotificationPreferenceDto {
  type: NotificationType;
  enabled: boolean;
}
