import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AppCategory } from "@fuegolab/shared/plugin";
import { frontendApps } from "@/apps/registry";
import { t, type StringKey } from "@/core/i18n/strings.it";
import { useUnreadBadges } from "@/core/notifications";
import type { FrontendAppManifest } from "@/core/registry/types";
import { useAppStatus } from "@/core/registry/useAppStatus";
import { AppRow, UnderlineTabs, type UnderlineTabItem } from "@/core/ui";

type CategoryFilter = "all" | AppCategory;

const CATEGORY_ORDER: readonly AppCategory[] = [
  "quotidiano",
  "conoscenza",
  "vita",
  "strumenti",
];

const CATEGORY_LABEL_KEY: Record<AppCategory, StringKey> = {
  quotidiano: "home.categoryQuotidiano",
  conoscenza: "home.categoryConoscenza",
  vita: "home.categoryVita",
  strumenti: "home.categoryStrumenti",
};

export interface AppsDirectoryProps {
  pinnedIds: readonly string[];
  onTogglePin: (appId: string, pinned: boolean) => void;
}

function AppDirectoryRowItem({
  app,
  unread,
  pinned,
  onOpen,
  onTogglePin,
}: {
  app: FrontendAppManifest;
  unread: number;
  pinned: boolean;
  onOpen: () => void;
  onTogglePin: () => void;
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
    <AppRow
      name={app.name}
      status={liveStatus ?? unreadLabel}
      icon={<AppIcon className="h-5 w-5" />}
      pinned={pinned}
      onClick={onOpen}
      onTogglePin={onTogglePin}
    />
  );
}

/**
 * D11 / T10: directory «App · N» con `UnderlineTabs` categorie e righe piatte `AppRow`.
 * Pin sincronizzato con `PinnedAppsGrid` tramite lo stesso stato `usePinnedApps`.
 */
export function AppsDirectory({ pinnedIds, onTogglePin }: AppsDirectoryProps) {
  const navigate = useNavigate();
  const badges = useUnreadBadges();
  const [category, setCategory] = useState<CategoryFilter>("all");

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const tabItems = useMemo<UnderlineTabItem<CategoryFilter>[]>(() => {
    const counts: Record<AppCategory, number> = {
      quotidiano: 0,
      conoscenza: 0,
      vita: 0,
      strumenti: 0,
    };
    for (const app of frontendApps) {
      counts[app.category] = (counts[app.category] ?? 0) + 1;
    }
    return [
      { id: "all", label: t("home.categoryAll"), count: frontendApps.length },
      ...CATEGORY_ORDER.map((cat) => ({
        id: cat,
        label: t(CATEGORY_LABEL_KEY[cat]),
        count: counts[cat],
      })),
    ];
  }, []);

  const filteredApps = useMemo(() => {
    if (category === "all") return frontendApps;
    return frontendApps.filter((app) => app.category === category);
  }, [category]);

  return (
    <section aria-label={t("home.appsTitle", { count: filteredApps.length })}>
      <div className="mb-1 flex min-h-11 items-center">
        <h2 className="text-data uppercase tracking-wider text-muted">
          {t("home.appsTitle", { count: filteredApps.length })}
        </h2>
      </div>

      <UnderlineTabs
        items={tabItems}
        value={category}
        onChange={setCategory}
        ariaLabel={t("home.categoriesAria")}
        className="mb-1"
      />

      {frontendApps.length === 0 ? (
        <p className="py-6 text-meta text-secondary">
          {t("launcher.noApps")} {t("launcher.noAppsHint")}
        </p>
      ) : filteredApps.length === 0 ? (
        <p className="py-6 text-meta text-secondary">
          {t("home.categoryEmpty")}
        </p>
      ) : (
        <div>
          {filteredApps.map((app) => (
            <AppDirectoryRowItem
              key={app.id}
              app={app}
              unread={badges.byAppId[app.id] ?? 0}
              pinned={pinnedSet.has(app.id)}
              onOpen={() => navigate(app.basePath)}
              onTogglePin={() => onTogglePin(app.id, !pinnedSet.has(app.id))}
            />
          ))}
        </div>
      )}
    </section>
  );
}
