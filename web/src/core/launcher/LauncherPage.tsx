import { Bell, ChevronRight, LogOut, Palette, Search, Settings, X } from "lucide-react";
import { useEffect, useState } from "react";
import { openCommandPalette } from "@/core/command/bus";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
import { AppearancePanel, BrandMark } from "@/core/layout";
import { UnreadBadge, useUnreadBadges } from "@/core/notifications";
import { Button, cn, IconButton, ListRow, Tooltip } from "@/core/ui";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/core/ui/shadcn/dialog";
import { AppsDirectory } from "./AppsDirectory";
import { HomeBanner } from "./HomeBanner";
import { NotificationsPopup } from "./NotificationsPopup";
import { PinnedAppsGrid } from "./PinnedAppsGrid";
import { RecentChats } from "./RecentChats";
import { usePinAppMutation, usePinnedApps } from "./usePinnedApps";

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/i.test(navigator.platform ?? "");

function firstName(fullName: string | undefined): string | null {
  const trimmed = fullName?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function formatTodayKicker(now = new Date()): string {
  const weekday = now
    .toLocaleDateString("it-IT", { weekday: "short" })
    .replace(/\.$/, "");
  const day = String(now.getDate()).padStart(2, "0");
  const month = now
    .toLocaleDateString("it-IT", { month: "short" })
    .replace(/\.$/, "");
  const year = now.getFullYear();
  return `${weekday} ${day} ${month} ${year}`.toUpperCase();
}

function unreadAria(total: number): string {
  if (total === 1) return t("notifications.openAriaUnreadOne");
  if (total > 1) return t("notifications.openAriaUnread", { count: total });
  return t("notifications.openAria");
}

/**
 * D11 / D20 / T10: Home (Launcher) v2.
 *
 * - Header 52 px con marchio a sinistra e icone nude (`IconButton variant="bare"`) a destra.
 * - Saluto con kicker data `text-data` + `h1` `text-display`.
 * - Banner «Ultimo completato» (notifica `artifact` non letta).
 * - Fissati 2×2 su telefono, 4 colonne su desktop, con modalità Modifica.
 * - Chat recenti (4 + Tutte in linea fino a 10) affiancate alla directory App su desktop.
 * - Ingranaggio → profilo + «Aspetto» (apre `AppearancePanel` T05) + Esci.
 */
export function LauncherPage() {
  const { user, logout } = useAuth();
  const [showSettings, setShowSettings] = useState(false);
  const [showAppearancePanel, setShowAppearancePanel] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const badges = useUnreadBadges();
  const pinnedQuery = usePinnedApps();
  const pinMutation = usePinAppMutation();

  const pinnedIds = pinnedQuery.data ?? [];

  useEffect(() => {
    document.title = t("common.appName");
  }, []);

  const name = firstName(user?.name);
  const greeting = name
    ? t("launcher.greeting", { name })
    : t("launcher.home");
  const accountSummary =
    user?.name && user?.email
      ? `${user.name} · ${user.email}`
      : (user?.email ?? user?.name ?? "");

  const handleTogglePin = (appId: string, pinned: boolean) => {
    pinMutation.mutate({ appId, pinned });
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-primary">
      <header className="shrink-0">
        <div className="mx-auto flex h-13 w-full max-w-5xl items-center justify-between gap-2 px-4 sm:px-6 lg:max-w-6xl xl:max-w-7xl">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="h-8 w-8 shrink-0" />
            <span className="truncate text-title font-medium text-primary">
              {t("common.appName")}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <Tooltip label={t("command.title")} side="bottom">
              <IconButton
                variant="bare"
                size="lg"
                onClick={() => openCommandPalette()}
                aria-label={t("command.title")}
                className="sm:w-auto sm:gap-2 sm:px-2.5"
              >
                <Search className="h-5 w-5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span className="hidden text-meta sm:inline">
                  {t("launcher.searchAction")}
                </span>
                <kbd className="hidden rounded-control bg-elevated px-1.5 py-0.5 text-data text-muted md:inline-block">
                  {IS_MAC ? "⌘K" : "Ctrl+K"}
                </kbd>
              </IconButton>
            </Tooltip>

            <Tooltip label={t("notifications.title")} side="bottom">
              <IconButton
                variant="bare"
                size="lg"
                className="relative"
                onClick={() => setShowNotifications(true)}
                aria-label={unreadAria(badges.total)}
              >
                <Bell
                  className={cn(
                    "h-5 w-5",
                    badges.total > 0 ? "text-accent-ink" : "text-secondary",
                  )}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <UnreadBadge
                  count={badges.total}
                  className="absolute right-1.5 top-1.5"
                />
              </IconButton>
            </Tooltip>

            <Dialog open={showSettings} onOpenChange={setShowSettings}>
              <Tooltip label={t("shell.settings")} side="bottom">
                <DialogTrigger asChild>
                  <IconButton
                    variant="bare"
                    size="lg"
                    aria-label={t("shell.settings")}
                  >
                    <Settings className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
                  </IconButton>
                </DialogTrigger>
              </Tooltip>
              <DialogContent size="md" aria-label={t("shell.settings")}>
                <DialogHeader>
                  <div className="min-w-0">
                    <DialogTitle>{t("shell.settings")}</DialogTitle>
                    {accountSummary ? (
                      <DialogDescription className="truncate">
                        {accountSummary}
                      </DialogDescription>
                    ) : null}
                  </div>
                  <DialogClose asChild>
                    <IconButton
                      size="sm"
                      variant="bare"
                      aria-label={t("common.close")}
                    >
                      <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    </IconButton>
                  </DialogClose>
                </DialogHeader>

                <div className="space-y-4">
                  <div className="overflow-hidden rounded-card bg-canvas [&>*:last-child]:border-b-0">
                    <ListRow
                      leading={<Palette className="h-4 w-4 text-muted" strokeWidth={1.5} />}
                      title={t("shell.appearanceTitle")}
                      subtitle={t("shell.appearanceHint")}
                      trailing={
                        <ChevronRight
                          className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:translate-x-0.5"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      }
                      onClick={() => {
                        setShowSettings(false);
                        setShowAppearancePanel(true);
                      }}
                    />
                  </div>

                  <div className="border-t border-subtle pt-4">
                    <Button
                      fullWidth
                      variant="secondary"
                      onClick={() => void logout()}
                      leadingIcon={<LogOut className="h-4 w-4" strokeWidth={1.5} />}
                    >
                      {t("launcher.logout")}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      </header>

      {/*
       * L'unico scroller della Home è questo `main` (la shell è `h-dvh overflow-hidden`): con
       * `min-h-0` non cresce oltre il viewport, quindi il documento non scorre mai e non compare
       * la scrollbar di finestra. Su desktop l'altezza residua va alle due colonne in fondo,
       * che scorrono ognuna in sé.
       */}
      <main className="scroll-slim mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col overflow-y-auto px-4 pb-10 pt-3 sm:px-6 sm:pb-12 sm:pt-5 lg:max-w-6xl lg:overflow-hidden lg:pb-6 xl:max-w-7xl">
        <div className="flex flex-col gap-7 lg:min-h-0 lg:flex-1">
          <div>
            <p className="text-data uppercase tracking-wider text-muted">
              {formatTodayKicker()}
            </p>
            <h1 className="mt-1 truncate text-display font-medium text-primary">
              {greeting}
            </h1>
          </div>

          <HomeBanner />

          <PinnedAppsGrid
            pinnedIds={pinnedIds}
            onTogglePin={handleTogglePin}
          />

          <div className="grid grid-cols-1 gap-8 lg:min-h-0 lg:flex-1 lg:grid-cols-2 lg:gap-x-10">
            <div className="scroll-slim lg:min-h-0 lg:overflow-y-auto lg:pr-1">
              <RecentChats />
            </div>
            <div className="scroll-slim lg:min-h-0 lg:overflow-y-auto lg:pr-1">
              <AppsDirectory
                pinnedIds={pinnedIds}
                onTogglePin={handleTogglePin}
              />
            </div>
          </div>
        </div>
      </main>

      <NotificationsPopup
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
      />

      <AppearancePanel
        open={showAppearancePanel}
        onClose={() => setShowAppearancePanel(false)}
      />
    </div>
  );
}
