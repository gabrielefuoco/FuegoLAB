import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { frontendApps } from "@/apps/registry";
import { t } from "@/core/i18n/strings.it";
import { useUnreadBadges } from "@/core/notifications";
import type { FrontendAppManifest } from "@/core/registry/types";
import { useAppStatus } from "@/core/registry/useAppStatus";
import { AppTile, cn } from "@/core/ui";

export interface PinnedAppsGridProps {
  pinnedIds: readonly string[];
  onTogglePin: (appId: string, pinned: boolean) => void;
}

function PinnedAppTileItem({
  app,
  unread,
  editMode,
  onOpen,
  onUnpin,
  className,
}: {
  app: FrontendAppManifest;
  unread: number;
  editMode: boolean;
  onOpen: () => void;
  onUnpin: () => void;
  className?: string;
}) {
  const AppIcon = app.icon;
  const liveStatus = useAppStatus(app);
  const unreadLabel =
    unread === 1
      ? t("notifications.unreadCountOne")
      : unread > 1
        ? t("notifications.unreadCount", { count: unread })
        : null;

  return (
    <AppTile
      name={app.name}
      status={liveStatus ?? unreadLabel}
      icon={<AppIcon className="h-5 w-5" />}
      badge={unread > 0 ? unread : undefined}
      live={unread > 0}
      pinned
      editMode={editMode}
      onClick={onOpen}
      onTogglePin={onUnpin}
      className={className}
    />
  );
}

/**
 * D11 / D20 / T10: sezione «Fissati · N».
 * 2 colonne su telefono (cap visivo 4 in 2×2), 4 colonne su desktop.
 * Modalità «Modifica» mostra la `×` su ogni tile per togliere il pin.
 */
export function PinnedAppsGrid({ pinnedIds, onTogglePin }: PinnedAppsGridProps) {
  const navigate = useNavigate();
  const badges = useUnreadBadges();
  const [editMode, setEditMode] = useState(false);

  const pinnedApps = useMemo(() => {
    const byId = new Map(frontendApps.map((app) => [app.id, app]));
    const resolved: FrontendAppManifest[] = [];
    for (const id of pinnedIds) {
      const app = byId.get(id);
      if (app) resolved.push(app);
    }
    return resolved;
  }, [pinnedIds]);

  useEffect(() => {
    if (pinnedApps.length === 0 && editMode) {
      setEditMode(false);
    }
  }, [pinnedApps.length, editMode]);

  return (
    <section aria-label={t("home.pinnedTitle", { count: pinnedApps.length })}>
      <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-data uppercase tracking-wider text-muted">
          {t("home.pinnedTitle", { count: pinnedApps.length })}
        </h2>
        {pinnedApps.length > 0 ? (
          <button
            type="button"
            onClick={() => setEditMode((prev) => !prev)}
            className="inline-flex min-h-11 cursor-pointer items-center rounded-control px-2 text-meta font-medium text-accent-ink transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-accent-soft"
          >
            {editMode ? t("home.done") : t("home.edit")}
          </button>
        ) : null}
      </div>

      {pinnedApps.length === 0 ? (
        <div className="rounded-card border border-dashed border-strong px-4 py-6 text-center text-meta text-secondary">
          {t("home.pinnedEmpty")}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
          {pinnedApps.map((app, index) => (
            <PinnedAppTileItem
              key={app.id}
              app={app}
              unread={badges.byAppId[app.id] ?? 0}
              editMode={editMode}
              onOpen={() => navigate(app.basePath)}
              onUnpin={() => onTogglePin(app.id, false)}
              className={cn(index >= 4 && "hidden lg:flex")}
            />
          ))}
        </div>
      )}
    </section>
  );
}
