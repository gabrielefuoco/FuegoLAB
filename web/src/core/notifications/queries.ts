import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InboxDto } from "@fuegolab/shared/inbox";
import type {
  NotificationsDto,
  NotificationPreferencesDto,
  NotificationType,
} from "@fuegolab/shared/notifications";
import { ANON_USER, useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { notificationsKeys } from "@/core/data/keys";
import {
  fetchNotificationPreferences,
  fetchNotifications,
  fetchPendingHitlActions,
  markAllNotificationsRead,
  markNotificationRead,
  setNotificationPreference,
} from "./api";

/**
 * Le query e le mutazioni delle notifiche (ticket 192), su React Query.
 *
 * `enabled: userId !== ANON_USER`: prima della sessione non si chiede niente al server (la
 * chiave è dell'anonimo, il dato non è di nessuno). Le mutazioni aggiornano la cache con la
 * risposta del server — il `unreadCount` aggiornato è quello che muove i pallini.
 */

export function useNotificationsQuery(options: { enabled?: boolean } = {}) {
  const userId = useCurrentUserId();
  return useQuery<NotificationsDto>({
    queryKey: notificationsKeys.list(userId),
    queryFn: fetchNotifications,
    ...volatileQueryOptions,
    // Un minuto: il pallino compare anche senza reload o cambio fuoco (QA UI 2026-12-18).
    // `refetchIntervalInBackground` resta spento: a scheda nascosta non si chiede niente.
    refetchInterval: 60_000,
    enabled: userId !== ANON_USER && (options.enabled ?? true),
  });
}

export function usePendingHitlQuery(options: { enabled?: boolean } = {}) {
  const userId = useCurrentUserId();
  return useQuery<InboxDto>({
    queryKey: notificationsKeys.pendingHitl(userId),
    queryFn: () => fetchPendingHitlActions(),
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER && (options.enabled ?? true),
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = notificationsKeys.list(userId);
  return useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: (data) => {
      queryClient.setQueryData<NotificationsDto>(key, (previous) => {
        if (!previous) return previous;
        return {
          notifications: previous.notifications.map((notification) =>
            notification.id === data.notification.id
              ? data.notification
              : notification,
          ),
          unreadCount: data.unreadCount,
        };
      });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = notificationsKeys.list(userId);
  return useMutation({
    mutationFn: () => markAllNotificationsRead(),
    onSuccess: (data) => {
      const readAt = new Date().toISOString();
      queryClient.setQueryData<NotificationsDto>(key, (previous) => {
        if (!previous) return previous;
        return {
          notifications: previous.notifications.map((notification) =>
            notification.readAt ? notification : { ...notification, readAt },
          ),
          unreadCount: data.unreadCount,
        };
      });
    },
  });
}

export function useNotificationPreferencesQuery() {
  const userId = useCurrentUserId();
  return useQuery<NotificationPreferencesDto>({
    queryKey: notificationsKeys.preferences(userId),
    queryFn: fetchNotificationPreferences,
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER,
  });
}

export function useSetNotificationPreference() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = notificationsKeys.preferences(userId);
  return useMutation({
    mutationFn: (input: { type: NotificationType; enabled: boolean }) =>
      setNotificationPreference(input.type, input.enabled),
    onSuccess: (data) => {
      queryClient.setQueryData<NotificationPreferencesDto>(key, data);
    },
  });
}
