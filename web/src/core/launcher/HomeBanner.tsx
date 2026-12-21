import { ArrowRight, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { NotificationDto } from "@fuegolab/shared/notifications";
import { t } from "@/core/i18n/strings.it";
import {
  resolveNotificationTarget,
  useMarkNotificationRead,
  useNotificationsQuery,
} from "@/core/notifications";
import { IconButton, useToast } from "@/core/ui";

/**
 * D11 / T10: banner «Ultimo completato».
 *
 * Mostra l'ultima **notifica non letta di completamento** (`type === "artifact"`).
 * I tipi `mention`, `hitl` e `member` sono esclusi. `×` segna letta (sparisce e resta
 * letta in inbox); `Apri →` risolve il link della notifica, segna letta e naviga.
 * Se non c'è alcuna notifica di completamento non letta, non rende nulla.
 */
export function selectLatestCompletion(
  notifications: readonly NotificationDto[],
): NotificationDto | null {
  let latest: NotificationDto | null = null;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const item of notifications) {
    if (item.readAt !== null || item.type !== "artifact") continue;
    const parsed = Date.parse(item.createdAt);
    const time = Number.isNaN(parsed) ? 0 : parsed;
    if (!latest || time > latestTime) {
      latest = item;
      latestTime = time;
    }
  }
  return latest;
}

export function HomeBanner() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const notificationsQuery = useNotificationsQuery();
  const markRead = useMarkNotificationRead();
  const [opening, setOpening] = useState(false);

  const notification = useMemo(
    () => selectLatestCompletion(notificationsQuery.data?.notifications ?? []),
    [notificationsQuery.data],
  );

  if (!notification) return null;

  const handleDismiss = () => {
    markRead.mutate(notification.id);
  };

  const handleOpen = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const target = await resolveNotificationTarget(notification);
      markRead.mutate(notification.id);
      if (target.ok) {
        navigate(target.to);
      } else {
        showToast(t("notifications.targetGone"), "error");
      }
    } finally {
      setOpening(false);
    }
  };

  return (
    <section
      aria-label={t("home.bannerKicker")}
      className="flex items-center gap-3 rounded-control border-l-2 border-accent bg-accent-softer py-2.5 pl-4 pr-1.5"
    >
      <div className="min-w-0 flex-1">
        <div className="text-data uppercase tracking-wider text-accent-ink">
          {t("home.bannerKicker")}
        </div>
        <p className="truncate text-body text-primary">{notification.title}</p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => void handleOpen()}
          disabled={opening}
          className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-control px-2.5 text-body font-medium text-accent-ink transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-accent-soft disabled:opacity-50"
        >
          <span>{t("home.bannerOpen")}</span>
          <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        </button>

        <IconButton
          variant="bare"
          size="lg"
          onClick={handleDismiss}
          disabled={markRead.isPending}
          aria-label={t("home.bannerDismissAria")}
        >
          <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </div>
    </section>
  );
}
