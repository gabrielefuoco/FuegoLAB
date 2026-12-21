import type { InboxHitlItem } from "@fuegolab/shared/inbox";
import type { NotificationDto } from "@fuegolab/shared/notifications";

/**
 * Modello della lista unica delle notifiche (D12, T11).
 *
 * Sostituisce il vecchio modello a pagine (`notificationPages.ts`):
 * - `pending`: proposte HITL in attesa di qualunque giorno, più recenti in cima;
 * - `today`: notifiche del giorno (già filtrate dal contratto server), più recenti in cima.
 */
export interface InboxModel {
  pending: InboxHitlItem[];
  today: NotificationDto[];
}

function timeOf(iso: string): number {
  const value = new Date(iso).getTime();
  return Number.isNaN(value) ? 0 : value;
}

export function buildInbox(
  notifications: readonly NotificationDto[],
  pendingHitl: readonly InboxHitlItem[],
): InboxModel {
  const pending = [...pendingHitl].sort(
    (a, b) => timeOf(b.createdAt) - timeOf(a.createdAt),
  );
  const today = [...notifications].sort(
    (a, b) => timeOf(b.createdAt) - timeOf(a.createdAt),
  );
  return { pending, today };
}

/**
 * Trova la notifica `hitl` corrispondente a un'azione (stessa chat e stessa app, orario
 * più vicino). Serve quando l'utente risolve una card in «In attesa di te» per segnare
 * letta anche la notifica collegata, e per aprire il deep-link esatto dell'istanza.
 */
export function findMatchingHitlNotification(
  action: Pick<InboxHitlItem, "appId" | "chatId" | "createdAt">,
  notifications: readonly NotificationDto[],
): NotificationDto | null {
  const candidates = notifications.filter(
    (notification) =>
      notification.type === "hitl" &&
      notification.link.kind === "chat" &&
      notification.link.appId === action.appId &&
      notification.link.chatId === action.chatId,
  );
  if (candidates.length === 0) return null;
  const at = timeOf(action.createdAt);
  return (
    [...candidates].sort(
      (a, b) => Math.abs(timeOf(a.createdAt) - at) - Math.abs(timeOf(b.createdAt) - at),
    )[0] ?? null
  );
}
