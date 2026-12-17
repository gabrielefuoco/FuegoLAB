import type { InboxHitlItem } from "@fuegolab/shared/inbox";
import type { NotificationDto } from "@fuegolab/shared/notifications";

/**
 * Le **pagine** del popup: una notifica per pagina. Una notifica `hitl` si porta appresso
 * anche la sua azione in attesa, quando ce n'è una corrispondente (stessa chat, stesso
 * `appId`, creata nello stesso giro): è quella che disegna la card HITL da confermare.
 *
 * Le azioni si assegnano una sola volta e alla notifica con l'orario più vicino: due
 * proposte nella stessa chat non si contendono la stessa card.
 */
export interface NotificationPageModel {
  notification: NotificationDto;
  action: InboxHitlItem | null;
}

function timeOf(iso: string): number {
  const value = new Date(iso).getTime();
  return Number.isNaN(value) ? 0 : value;
}

export function buildNotificationPages(
  notifications: readonly NotificationDto[],
  actions: readonly InboxHitlItem[],
): NotificationPageModel[] {
  const claimed = new Set<string>();
  return notifications.map((notification) => {
    if (notification.type !== "hitl" || notification.link.kind !== "chat") {
      return { notification, action: null };
    }
    const chatId = notification.link.chatId;
    const candidates = actions.filter(
      (action) =>
        !claimed.has(action.id) &&
        action.chatId === chatId &&
        action.appId === notification.link.appId,
    );
    if (candidates.length === 0) return { notification, action: null };
    const at = timeOf(notification.createdAt);
    const chosen = [...candidates].sort(
      (a, b) => Math.abs(timeOf(a.createdAt) - at) - Math.abs(timeOf(b.createdAt) - at),
    )[0]!;
    claimed.add(chosen.id);
    return { notification, action: chosen };
  });
}
