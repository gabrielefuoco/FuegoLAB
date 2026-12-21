import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, X } from "lucide-react";
import type { InboxDto, InboxHitlItem } from "@fuegolab/shared/inbox";
import type { NotificationDto, NotificationType } from "@fuegolab/shared/notifications";
import { ANON_USER, invalidateApp, useCurrentUserId } from "@/core/data";
import { notificationsKeys } from "@/core/data/keys";
import { t, type StringKey } from "@/core/i18n/strings.it";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationsQuery,
  usePendingHitlQuery,
} from "@/core/notifications";
import { resolveNotificationTarget } from "@/core/notifications/target";
import { Button, IconButton, QueryRetryState, cn, useToast } from "@/core/ui";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/core/ui/shadcn/dialog";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { buildInbox, findMatchingHitlNotification } from "./buildInbox";
import { HitlNotificationCard } from "./HitlNotificationCard";
import { chatPathFor, formatInboxTime } from "./inboxLabels";
import { launcherHitlRenderers } from "./hitlRenderers";

const TYPE_LABEL: Record<NotificationType, StringKey> = {
  mention: "notifications.typeMention",
  artifact: "notifications.typeArtifact",
  hitl: "notifications.typeHitl",
  member: "notifications.typeMember",
};

export interface NotificationsPopupProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Popup delle notifiche (D5, D12, T11): lista unica scorrevole, via pager e swipe.
 *
 * - «In attesa di te» (in cima, solo se ci sono proposte HITL): **unica eccezione** alla
 *   regola «niente card» (D5). Le proposte si disegnano con `HitlNotificationCard` /
 *   `HitlCard` direttamente — senza `ActionCard` come wrapper, perché `ActionCard` è un
 *   `<button>` e annidare i bottoni Conferma/Scarta sarebbe HTML invalido.
 * - «Oggi»: righe piatte con divisori hairline (pallino accent 6 px se non letta, titolo
 *   `text-body font-medium`, sottotitolo `text-meta`, ora `text-data`, `›`).
 * - Tap su una riga → verifica il deep-link, segna letta e naviga.
 * - Testata con «Segna lette» come azione di testo e chiusura `×`.
 */
export function NotificationsPopup({ open, onClose }: NotificationsPopupProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const { showToast } = useToast();
  const renderers = useMemo(() => launcherHitlRenderers(), []);

  const notificationsQuery = useNotificationsQuery();
  const pendingHitlQuery = usePendingHitlQuery({ enabled: open });
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  const [openingId, setOpeningId] = useState<string | null>(null);
  const titleId = useId();
  const pendingHeadingId = useId();
  const todayHeadingId = useId();

  const notifications = notificationsQuery.data?.notifications ?? [];
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const pendingHitl = pendingHitlQuery.data?.hitl ?? [];
  const inbox = useMemo(
    () => buildInbox(notifications, pendingHitl),
    [notifications, pendingHitl],
  );

  // A ogni apertura si rilegge lo stato fresco (notifiche di oggi e HITL in attesa).
  useEffect(() => {
    if (!open) return;
    if (userId !== ANON_USER) {
      void queryClient.invalidateQueries({ queryKey: notificationsKeys.list(userId) });
      void queryClient.invalidateQueries({
        queryKey: notificationsKeys.pendingHitl(userId),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const markReadSilently = useCallback(
    (notification: NotificationDto) => {
      if (notification.readAt) return;
      markRead.mutate(notification.id);
    },
    [markRead],
  );

  const handleMarkAll = () => {
    markAll.mutate(undefined, {
      onSuccess: () => showToast(t("notifications.markAllDone"), "success"),
    });
  };

  const handleOpenNotification = async (notification: NotificationDto) => {
    if (openingId) return;
    setOpeningId(notification.id);
    try {
      const target = await resolveNotificationTarget(notification);
      if (!target.ok) {
        showToast(t("notifications.targetGone"), "error");
        markReadSilently(notification);
        return;
      }
      markReadSilently(notification);
      onClose();
      navigate(target.to);
    } finally {
      setOpeningId(null);
    }
  };

  const handleOpenHitlChat = (item: InboxHitlItem) => {
    const matched = findMatchingHitlNotification(item, notifications);
    if (matched) {
      void handleOpenNotification(matched);
      return;
    }
    onClose();
    navigate(chatPathFor(item.appId, item.chatId));
  };

  const removePendingAction = (actionId: string) => {
    queryClient.setQueryData<InboxDto>(notificationsKeys.pendingHitl(userId), (previous) => {
      if (!previous || !previous.hitl.some((item) => item.id === actionId)) return previous;
      return {
        ...previous,
        hitl: previous.hitl.filter((item) => item.id !== actionId),
        counts: {
          ...previous.counts,
          hitl: Math.max(0, previous.counts.hitl - 1),
        },
      };
    });
  };

  const handleActionResolved = (item: InboxHitlItem) => {
    removePendingAction(item.id);
    const matched = findMatchingHitlNotification(item, notifications);
    if (matched) markReadSilently(matched);
  };

  const handleCommitted = (appId: string) => {
    void invalidateApp(queryClient, { userId, appId });
  };

  const handleRefresh = () => {
    void notificationsQuery.refetch();
    void pendingHitlQuery.refetch();
  };

  const handleUnauthorized = () => {
    onClose();
    navigate("/login");
  };

  const loading = notificationsQuery.isPending && notificationsQuery.data === undefined;
  const failed = notificationsQuery.isError && notificationsQuery.data === undefined;
  const isEmpty = inbox.pending.length === 0 && inbox.today.length === 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="lg"
        aria-label={t("notifications.title")}
        aria-labelledby={titleId}
        className="inset-0! left-0! top-0! flex h-[100dvh]! max-h-none! w-screen! max-w-none! translate-x-0! translate-y-0! flex-col overflow-hidden! rounded-none! p-0! ring-0!"
      >
        <DialogHeader className="mb-0! flex shrink-0 items-center! gap-2 border-b border-subtle px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <DialogTitle id={titleId} className="truncate text-title font-medium text-primary">
              {t("notifications.title")}
            </DialogTitle>
            <DialogDescription className="truncate text-meta text-muted">
              {unreadCount > 0
                ? unreadCount === 1
                  ? t("notifications.unreadCountOne")
                  : t("notifications.unreadCount", { count: unreadCount })
                : t("notifications.allRead")}
            </DialogDescription>
          </div>
          {unreadCount > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 shrink-0"
              disabled={markAll.isPending}
              loading={markAll.isPending}
              onClick={handleMarkAll}
            >
              {t("notifications.markAll")}
            </Button>
          ) : null}
          <DialogClose asChild>
            <IconButton size="md" variant="ghost" aria-label={t("common.close")}>
              <X className="h-4 w-4" strokeWidth={1.5} />
            </IconButton>
          </DialogClose>
        </DialogHeader>

        {loading ? (
          <div aria-busy="true" className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 px-4 py-6 sm:px-6">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : failed ? (
          <QueryRetryState
            message={t("notifications.loadError")}
            onRetry={() => void notificationsQuery.refetch()}
            retryLabel={t("notifications.retry")}
            className="flex flex-1 flex-col items-center justify-center"
          />
        ) : isEmpty ? (
          <div className="flex flex-1 items-center justify-center px-6 text-center">
            <p className="text-body text-secondary">{t("notifications.empty")}</p>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
              {inbox.pending.length > 0 ? (
                <section aria-labelledby={pendingHeadingId} data-inbox-section="pending">
                  <div className="mb-3 flex items-baseline gap-2">
                    <h2 id={pendingHeadingId} className="text-meta font-medium text-secondary">
                      {t("notifications.sectionPending")}
                    </h2>
                    <span className="text-data tabular-nums text-muted">
                      {inbox.pending.length}
                    </span>
                  </div>
                  <ul
                    role="list"
                    className={cn(
                      "grid grid-cols-1 gap-4",
                      inbox.pending.length > 1 && "md:grid-cols-2",
                    )}
                  >
                    {inbox.pending.map((item) => (
                      <li key={item.id} className="min-w-0">
                        <HitlNotificationCard
                          item={item}
                          renderers={renderers}
                          onResolved={() => handleActionResolved(item)}
                          onCommitted={handleCommitted}
                          onRefresh={handleRefresh}
                          onUnauthorized={handleUnauthorized}
                          onOpenChat={() => handleOpenHitlChat(item)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section aria-labelledby={todayHeadingId} data-inbox-section="today">
                <div className="mb-1 flex items-baseline gap-2">
                  <h2 id={todayHeadingId} className="text-meta font-medium text-secondary">
                    {t("notifications.sectionToday")}
                  </h2>
                  {inbox.today.length > 0 ? (
                    <span className="text-data tabular-nums text-muted">
                      {inbox.today.length}
                    </span>
                  ) : null}
                </div>
                {inbox.today.length === 0 ? (
                  <p className="py-3 text-body text-secondary">{t("notifications.empty")}</p>
                ) : (
                  <ul role="list" className="divide-y divide-subtle">
                    {inbox.today.map((notification) => (
                      <li key={notification.id}>
                        <NotificationRow
                          notification={notification}
                          busy={openingId === notification.id}
                          onOpen={() => void handleOpenNotification(notification)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function typeLabel(type: NotificationType): string {
  return t(TYPE_LABEL[type]);
}

function NotificationRow({
  notification,
  busy,
  onOpen,
}: {
  notification: NotificationDto;
  busy: boolean;
  onOpen: () => void;
}) {
  const unread = notification.readAt === null;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={busy}
      data-unread={unread ? "true" : "false"}
      aria-label={t("notifications.openNotification", { title: notification.title })}
      className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-control py-3 text-left transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        aria-hidden="true"
        data-unread-dot={unread ? "true" : "false"}
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          unread ? "bg-accent" : "bg-transparent",
        )}
      />
      <span className="sr-only">
        {unread ? t("notifications.unread") : t("notifications.read")}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-body font-medium",
            unread ? "text-primary" : "text-secondary",
          )}
        >
          {notification.title}
        </span>
        <span className="block truncate text-meta text-muted">
          {typeLabel(notification.type)}
        </span>
      </span>
      <span className="shrink-0 text-data tabular-nums text-muted">
        {formatInboxTime(notification.createdAt)}
      </span>
      <ChevronRight
        className="h-4 w-4 shrink-0 text-muted"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}
