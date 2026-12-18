import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCheck, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { InboxDto } from "@fuegolab/shared/inbox";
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
import { Button, Chip, IconButton, cn, useToast } from "@/core/ui";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/core/ui/shadcn/dialog";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { HitlNotificationCard } from "./HitlNotificationCard";
import { formatInboxWhen } from "./inboxLabels";
import { launcherHitlRenderers } from "./hitlRenderers";
import { buildNotificationPages, type NotificationPageModel } from "./notificationPages";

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
 * Il **popup a schermo intero** delle notifiche (ticket 192 + 211).
 *
 * - Sfondo oscurato e contenuto a tutto schermo (`Dialog` Radix: focus trap, Esc chiude,
 *   il resto della pagina diventa inerte, il focus torna al pulsante alla chiusura).
 * - Una notifica per **pagina**, scorrevoli lateralmente: swipe nativo su telefono
 *   (`snap-x snap-mandatory`), frecce e rotella orizzontale su desktop, frecce della
 *   tastiera.
 * - Le non lette si distinguono (tinta d'accento, pallino, etichetta); il click apre il
 *   collegamento e segna letta. «Segna tutte come lette» azzera il numero.
 * - Le notifiche `hitl` mostrano la **card** da confermare/scartare in loco; se l'azione
 *   non è più in attesa la pagina lo dice, senza rompersi.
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

  const [index, setIndex] = useState(0);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const indexRef = useRef(0);
  const titleId = useId();

  const notifications = notificationsQuery.data?.notifications ?? [];
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const pages = useMemo(
    () => buildNotificationPages(notifications, pendingHitlQuery.data?.hitl ?? []),
    [notifications, pendingHitlQuery.data],
  );
  const currentIndex = pages.length > 0 ? Math.min(index, pages.length - 1) : 0;
  indexRef.current = currentIndex;

  // A ogni apertura: si riparte dalla prima pagina e si rilegge (le notifiche sono di oggi).
  useEffect(() => {
    if (!open) return;
    setIndex(0);
    if (userId !== ANON_USER) {
      void queryClient.invalidateQueries({ queryKey: notificationsKeys.list(userId) });
      void queryClient.invalidateQueries({
        queryKey: notificationsKeys.pendingHitl(userId),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /**
   * Il popup è a schermo intero e ha il pager in fondo: il toast di sistema (fondo centro)
   * copriva «1 di 25». Il pager, quando si monta, dichiara al layer dei toast il proprio
   * ingombro (`--toast-clearance` sulla radice, tenuto aggiornato col `ResizeObserver`):
   * così il toast resta sopra il pager. Quando il pager sparisce la variabile si toglie.
   */
  const pagerObserverRef = useRef<ResizeObserver | null>(null);
  const pagerRef = useCallback((node: HTMLDivElement | null) => {
    const root = document.documentElement;
    pagerObserverRef.current?.disconnect();
    pagerObserverRef.current = null;
    if (!node) {
      root.style.removeProperty("--toast-clearance");
      return;
    }
    const misura = () => {
      const height = Math.round(node.getBoundingClientRect().height);
      if (height > 0) root.style.setProperty("--toast-clearance", `${height + 12}px`);
      else root.style.removeProperty("--toast-clearance");
    };
    misura();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(misura) : null;
    observer?.observe(node);
    pagerObserverRef.current = observer;
  }, []);

  const goTo = useCallback(
    (next: number) => {
      if (pages.length === 0) return;
      const clamped = Math.min(Math.max(next, 0), pages.length - 1);
      setIndex(clamped);
      const track = trackRef.current;
      if (track && typeof track.scrollTo === "function") {
        const width = track.clientWidth || 1;
        track.scrollTo({ left: clamped * width, behavior: "smooth" });
      }
    },
    [pages.length],
  );

  const handleTrackScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const width = track.clientWidth;
    if (!width) return;
    const next = Math.round(track.scrollLeft / width);
    setIndex((previous) => (previous === next ? previous : next));
  }, []);

  // Rotella verticale del mouse → pagina successiva/precedente, solo quando la pagina non
  // ha niente da far scorrere in verticale (una card HITL alta resta scorrevole).
  useEffect(() => {
    if (!open) return;
    const track = trackRef.current;
    if (!track) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0 || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const page = track.children[indexRef.current] as HTMLElement | undefined;
      if (page && page.scrollHeight > page.clientHeight + 1) return;
      event.preventDefault();
      track.scrollLeft += event.deltaY;
    };
    track.addEventListener("wheel", onWheel, { passive: false });
    return () => track.removeEventListener("wheel", onWheel);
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

  const handleOpen = async (page: NotificationPageModel) => {
    const notification = page.notification;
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

  const handleActionResolved = (actionId: string, page: NotificationPageModel) => {
    removePendingAction(actionId);
    markReadSilently(page.notification);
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

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goTo(currentIndex - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goTo(currentIndex + 1);
    }
  };

  const loading = notificationsQuery.isPending && notificationsQuery.data === undefined;
  const failed = notificationsQuery.isError && notificationsQuery.data === undefined;
  // Le card HITL hanno bisogno delle azioni in attesa: finché non arrivano (o se la
  // lettura fallisce) una notifica `hitl` non deve dire «non c'è più» per sbaglio.
  const hitlLoading =
    pendingHitlQuery.data === undefined && pendingHitlQuery.isPending;
  const hitlReady = pendingHitlQuery.data !== undefined;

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
        onKeyDown={handleKeyDown}
        className="inset-0! left-0! top-0! flex h-[100dvh]! max-h-none! w-screen! max-w-none! translate-x-0! translate-y-0! flex-col overflow-hidden! rounded-none! p-0! ring-0!"
      >
        <DialogHeader className="mb-0! flex shrink-0 items-center! gap-2 border-b border-subtle px-4 py-3">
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
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11 shrink-0"
            disabled={unreadCount === 0 || markAll.isPending}
            loading={markAll.isPending}
            leadingIcon={!markAll.isPending ? <CheckCheck className="h-4 w-4" /> : undefined}
            onClick={handleMarkAll}
          >
            {t("notifications.markAll")}
          </Button>
          <DialogClose asChild>
            <IconButton size="md" variant="ghost" aria-label={t("common.close")}>
              <X className="h-4 w-4" />
            </IconButton>
          </DialogClose>
        </DialogHeader>

        {loading ? (
          <div aria-busy="true" className="flex flex-1 flex-col gap-3 px-4 py-6 sm:px-8">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : failed ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-body text-secondary">{t("notifications.loadError")}</p>
            <Button variant="secondary" onClick={() => void notificationsQuery.refetch()}>
              {t("notifications.retry")}
            </Button>
          </div>
        ) : pages.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-6 text-center">
            <p className="text-body text-secondary">{t("notifications.empty")}</p>
          </div>
        ) : (
          <>
            <div
              ref={trackRef}
              onScroll={handleTrackScroll}
              className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden"
            >
              {pages.map((page) => (
                <section
                  key={page.notification.id}
                  data-notification-page="true"
                  aria-label={typeLabel(page.notification.type)}
                  className="flex w-full shrink-0 snap-start flex-col overflow-y-auto px-4 py-5 sm:px-8"
                >
                  {page.action ? (
                    <HitlPage
                      page={page}
                      renderers={renderers}
                      onOpen={() => void handleOpen(page)}
                      onResolved={(actionId) => handleActionResolved(actionId, page)}
                      onCommitted={handleCommitted}
                      onRefresh={handleRefresh}
                      onUnauthorized={handleUnauthorized}
                    />
                  ) : (
                    <PlainPage
                      page={page}
                      busy={openingId === page.notification.id}
                      hitlLoading={hitlLoading}
                      hitlReady={hitlReady}
                      onOpen={() => void handleOpen(page)}
                    />
                  )}
                </section>
              ))}
            </div>
            <div
              ref={pagerRef}
              className="flex shrink-0 items-center justify-center gap-3 border-t border-subtle px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <IconButton
                size="md"
                variant="ghost"
                aria-label={t("notifications.prevAria")}
                disabled={currentIndex <= 0}
                onClick={() => goTo(currentIndex - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </IconButton>
              <span className="min-w-16 text-center text-meta tabular-nums text-secondary">
                {t("notifications.pageOf", {
                  index: currentIndex + 1,
                  total: pages.length,
                })}
              </span>
              <IconButton
                size="md"
                variant="ghost"
                aria-label={t("notifications.nextAria")}
                disabled={currentIndex >= pages.length - 1}
                onClick={() => goTo(currentIndex + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </IconButton>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function typeLabel(type: NotificationType): string {
  return t(TYPE_LABEL[type]);
}

function PageMeta({ notification }: { notification: NotificationDto }) {
  const unread = notification.readAt === null;
  return (
    <div className="flex items-center justify-between gap-2">
      <Chip size="sm" tone={unread ? "accent" : "neutral"}>
        {typeLabel(notification.type)}
      </Chip>
      <span className="text-meta tabular-nums text-muted">
        {formatInboxWhen(notification.createdAt)}
      </span>
    </div>
  );
}

function PlainPage({
  page,
  busy,
  hitlLoading,
  hitlReady,
  onOpen,
}: {
  page: NotificationPageModel;
  busy: boolean;
  hitlLoading: boolean;
  hitlReady: boolean;
  onOpen: () => void;
}) {
  const notification = page.notification;
  const unread = notification.readAt === null;
  /**
   * Proposta HITL già gestita o scaduta: l'azione non c'è più. «Apri →» però portava a un
   * collegamento morto — toast d'errore e notifica segnata letta. Qui l'apertura non si
   * offre più: resta il titolo e la spiegazione, senza finta affordance.
   */
  const azioneSvanita = notification.type === "hitl" && hitlReady && !page.action;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <PageMeta notification={notification} />
      {azioneSvanita ? (
        <div
          className={cn(
            "flex min-h-11 w-full flex-col items-start gap-2 rounded-panel px-4 py-4 text-left",
            unread ? "bg-accent-soft ring-1 ring-accent" : "bg-canvas ring-1 ring-subtle",
          )}
        >
          <span className="min-w-0 flex-1 text-body font-medium text-primary">
            {notification.title}
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          disabled={busy}
          aria-label={t("notifications.openNotification", { title: notification.title })}
          className={cn(
            "flex min-h-11 w-full flex-col items-start gap-2 rounded-panel px-4 py-4 text-left transition-colors",
            unread
              ? "bg-accent-soft ring-1 ring-accent"
              : "bg-canvas ring-1 ring-subtle hover:bg-elevated",
          )}
        >
          <span className="flex w-full items-start gap-2">
            {unread ? (
              <span
                aria-hidden="true"
                className="mt-1.5 h-2 w-2 shrink-0 rounded-pill bg-accent"
              />
            ) : null}
            <span className="min-w-0 flex-1 text-body font-medium text-primary">
              {notification.title}
            </span>
          </span>
          <span className="flex items-center gap-1 text-meta font-medium text-accent">
            {t("notifications.open")}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      )}
      {notification.type === "hitl" && !page.action ? (
        hitlLoading ? (
          <Skeleton className="h-4 w-48" />
        ) : hitlReady ? (
          <p className="text-meta text-muted">{t("notifications.actionGoneHint")}</p>
        ) : null
      ) : null}
      <p className="text-meta text-muted">
        {unread ? t("notifications.unread") : t("notifications.read")}
      </p>
    </div>
  );
}

function HitlPage({
  page,
  renderers,
  onOpen,
  onResolved,
  onCommitted,
  onRefresh,
  onUnauthorized,
}: {
  page: NotificationPageModel;
  renderers: ReturnType<typeof launcherHitlRenderers>;
  onOpen: () => void;
  onResolved: (actionId: string) => void;
  onCommitted: (appId: string) => void;
  onRefresh: () => void;
  onUnauthorized: () => void;
}) {
  const notification = page.notification;
  const action = page.action!;
  const unread = notification.readAt === null;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <PageMeta notification={notification} />
      <p
        className={cn(
          "text-body",
          unread ? "font-medium text-primary" : "text-secondary",
        )}
      >
        {notification.title}
      </p>
      <HitlNotificationCard
        key={action.id}
        item={action}
        renderers={renderers}
        onResolved={onResolved}
        onCommitted={onCommitted}
        onRefresh={onRefresh}
        onUnauthorized={onUnauthorized}
        onOpenChat={onOpen}
      />
    </div>
  );
}
