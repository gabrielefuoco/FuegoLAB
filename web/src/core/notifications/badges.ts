import type { NotificationDto } from "@fuegolab/shared/notifications";

/**
 * I pallini con il numero delle non lette (ticket 192): rail (istanze), chat, e il totale.
 *
 * Un solo passaggio sulle notifiche di oggi produce tutte le mappe: il numero sul bottone e
 * quello nel popup vengono dalla stessa lista, quindi non possono divergere.
 */
export interface UnreadBadges {
  total: number;
  byInstanceId: Record<string, number>;
  byChatId: Record<string, number>;
  byAppId: Record<string, number>;
}

export const EMPTY_UNREAD_BADGES: UnreadBadges = {
  total: 0,
  byInstanceId: {},
  byChatId: {},
  byAppId: {},
};

export function computeUnreadBadges(
  notifications: readonly NotificationDto[],
): UnreadBadges {
  const byInstanceId: Record<string, number> = {};
  const byChatId: Record<string, number> = {};
  const byAppId: Record<string, number> = {};
  let total = 0;

  for (const notification of notifications) {
    if (notification.readAt !== null) continue;
    total += 1;
    byInstanceId[notification.instanceId] =
      (byInstanceId[notification.instanceId] ?? 0) + 1;
    byAppId[notification.link.appId] = (byAppId[notification.link.appId] ?? 0) + 1;
    if (notification.link.kind === "chat") {
      byChatId[notification.link.chatId] =
        (byChatId[notification.link.chatId] ?? 0) + 1;
    }
  }

  return { total, byInstanceId, byChatId, byAppId };
}
