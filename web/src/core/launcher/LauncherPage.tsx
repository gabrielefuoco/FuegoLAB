import { Bell, ChevronRight, LogOut, Search, Settings, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AccentColor } from "@fuegolab/shared/apps";
import { frontendApps } from "@/apps/registry";
import { openCommandPalette } from "@/core/command/bus";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
import { BrandMark } from "@/core/layout";
import { UnreadBadge, useUnreadBadges } from "@/core/notifications";
import { useTheme } from "@/core/theme/ThemeProvider";
import type { ThemeMode } from "@/core/theme/themeMode";
import { Button, cn, IconButton, SegmentedControl, Tooltip } from "@/core/ui";
import { NotificationsPopup } from "./NotificationsPopup";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/core/ui/shadcn/dialog";

const ACCENT_OPTIONS: { id: AccentColor; label: string }[] = [
  { id: "fuego", label: t("launcher.accentFuego") },
  { id: "green", label: t("launcher.accentGreen") },
  { id: "purple", label: t("launcher.accentPurple") },
  { id: "red", label: t("launcher.accentRed") },
  { id: "yellow", label: t("launcher.accentYellow") },
  { id: "blue", label: t("launcher.accentBlue") },
];

const THEME_OPTIONS: readonly { value: ThemeMode; label: string }[] = [
  { value: "system", label: t("launcher.themeSystem") },
  { value: "light", label: t("launcher.themeLight") },
  { value: "dark", label: t("launcher.themeDark") },
];

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/i.test(navigator.platform ?? "");

function firstName(fullName: string | undefined): string | null {
  const trimmed = fullName?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function unreadAria(total: number): string {
  if (total === 1) return t("notifications.openAriaUnreadOne");
  if (total > 1) return t("notifications.openAriaUnread", { count: total });
  return t("notifications.openAria");
}

function unreadCountText(count: number): string {
  return count === 1
    ? t("notifications.unreadCountOne")
    : t("notifications.unreadCount", { count });
}

export function LauncherPage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { accent, setAccent, themeMode, setThemeMode } = useTheme();
  const [showAppearance, setShowAppearance] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const badges = useUnreadBadges();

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

  return (
    <div className="flex h-full min-h-[100svh] flex-col overflow-hidden bg-canvas text-primary">
      <header className="shrink-0">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark className="h-8 w-8 shrink-0" />
            <span className="truncate text-title font-medium text-primary">
              {t("common.appName")}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* La palette dei comandi da touch e da tastiera: su mobile resta un'icona,
                su schermi più larghi espone etichetta e scorciatoia. */}
            <Tooltip label={t("command.title")} side="bottom">
              <button
                type="button"
                onClick={() => openCommandPalette()}
                aria-label={t("command.title")}
                className="tap-target tap-target-square inline-flex h-9 w-9 shrink-0 items-center justify-center gap-2 rounded-pill bg-surface text-secondary shadow-soft ring-1 ring-subtle transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary hover:ring-strong active:scale-[0.98] sm:w-auto sm:px-3"
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden text-meta sm:inline">
                  {t("launcher.searchAction")}
                </span>
                <kbd className="hidden rounded-control bg-elevated px-1.5 py-0.5 text-micro text-muted md:inline-block">
                  {IS_MAC ? "⌘K" : "Ctrl+K"}
                </kbd>
              </button>
            </Tooltip>

            <Tooltip label={t("notifications.title")} side="bottom">
              <IconButton
                variant="surface"
                className="relative bg-surface shadow-soft ring-1 ring-subtle hover:ring-strong"
                onClick={() => setShowNotifications(true)}
                aria-label={unreadAria(badges.total)}
              >
                <Bell
                  className={cn(
                    "h-4 w-4",
                    badges.total > 0 ? "text-accent" : "text-secondary",
                  )}
                />
                <UnreadBadge
                  count={badges.total}
                  className="absolute -right-0.5 -top-0.5"
                />
              </IconButton>
            </Tooltip>

            <Dialog open={showAppearance} onOpenChange={setShowAppearance}>
              <Tooltip label={t("shell.settings")} side="bottom">
                <DialogTrigger asChild>
                  <IconButton
                    variant="surface"
                    className="bg-surface shadow-soft ring-1 ring-subtle hover:ring-strong"
                    aria-label={t("shell.settings")}
                  >
                    <Settings className="h-4 w-4" />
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
                      variant="ghost"
                      aria-label={t("common.close")}
                    >
                      <X className="h-4 w-4" />
                    </IconButton>
                  </DialogClose>
                </DialogHeader>

                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-meta text-secondary">
                      {t("launcher.themeLabel")}
                    </span>
                    <SegmentedControl
                      size="sm"
                      className="bg-canvas"
                      ariaLabel={t("launcher.themeLabel")}
                      value={themeMode}
                      onChange={setThemeMode}
                      options={THEME_OPTIONS}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-meta text-secondary">
                      {t("launcher.accentLabel")}
                    </span>
                    <div className="flex items-center gap-3">
                      {ACCENT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-accent={opt.id}
                          aria-label={opt.label}
                          aria-pressed={accent === opt.id}
                          onClick={() => setAccent(opt.id)}
                          className={cn(
                            "tap-target-square tap-target-block relative h-6 w-6 rounded-control transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                            accent === opt.id &&
                              "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-surface",
                          )}
                          style={{ backgroundColor: "var(--accent)" }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-subtle pt-4">
                    <Button
                      fullWidth
                      variant="secondary"
                      onClick={() => void logout()}
                      leadingIcon={<LogOut className="h-4 w-4" />}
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

      <main className="scroll-slim mx-auto w-full max-w-5xl flex-1 overflow-y-auto px-4 pb-8 pt-4 sm:px-6 sm:pb-12 sm:pt-6">
        <div className="mb-6">
          <h1 className="truncate text-display font-medium text-primary">
            {greeting}
          </h1>
          <p className="mt-1 text-meta text-secondary">
            {t("launcher.subtitle")}
          </p>
        </div>

        <section aria-label={t("launcher.yourApps")}>
          {frontendApps.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-card bg-surface px-6 py-10 text-center shadow-soft ring-1 ring-subtle">
              <BrandMark className="h-9 w-9 opacity-80" />
              <div className="space-y-1">
                <p className="text-title font-medium text-primary">
                  {t("launcher.noApps")}
                </p>
                <p className="text-meta text-secondary">
                  {t("launcher.noAppsHint")}
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4">
              {frontendApps.map((app) => {
                const Icon = app.icon;
                const appUnread = badges.byAppId[app.id] ?? 0;
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => navigate(app.basePath)}
                    className={cn(
                      "tap-target group flex w-full flex-col justify-between gap-3 rounded-card bg-surface p-4 text-left shadow-soft ring-1 transition-[box-shadow,transform,ring-color,background-color] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:shadow-lift hover:ring-strong active:scale-[0.99] sm:min-h-[144px] sm:p-5",
                      appUnread > 0 ? "ring-accent/40" : "ring-subtle",
                    )}
                  >
                    <div className="flex w-full items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-1 items-center gap-3 sm:block">
                        <div
                          className={cn(
                            "flex h-10 w-10 shrink-0 items-center justify-center rounded-pill transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                            appUnread > 0
                              ? "bg-accent-soft text-accent"
                              : "bg-elevated text-primary group-hover:bg-accent-soft group-hover:text-accent",
                          )}
                        >
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 sm:mt-4">
                          <div className="truncate text-title font-medium text-primary">
                            {app.name}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2 self-center sm:self-start">
                        {appUnread > 0 ? (
                          <>
                            <UnreadBadge count={appUnread} className="ring-0" />
                            <span className="sr-only">
                              {unreadCountText(appUnread)}
                            </span>
                          </>
                        ) : null}
                        <ChevronRight
                          className="h-4 w-4 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:text-accent"
                          aria-hidden="true"
                        />
                      </div>
                    </div>

                    <p className="text-meta text-secondary sm:leading-relaxed">
                      {app.tagline}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <NotificationsPopup
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
      />
    </div>
  );
}
