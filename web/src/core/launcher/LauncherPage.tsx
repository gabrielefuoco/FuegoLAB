import { Bell, ChevronRight, LogOut, Search, Settings, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AccentColor } from "@fuegolab/shared/apps";
import { frontendApps } from "@/apps/registry";
import { openCommandPalette } from "@/core/command/bus";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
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

  return (
    <div className="flex h-full min-h-[100svh] flex-col overflow-hidden bg-canvas text-primary">
      <header className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-4">
        <div className="min-w-0">
          <p className="text-meta uppercase tracking-wider text-muted">
            {t("common.appName")}
          </p>
          <h1 className="truncate text-title font-medium text-primary">
            {user?.name}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {/* La palette dei comandi da touch: `Ctrl+K` non esiste su un telefono. */}
          <Tooltip label={t("command.title")} side="bottom">
            <IconButton
              variant="surface"
              onClick={() => openCommandPalette()}
              aria-label={t("command.openButton")}
            >
              <Search className="h-4 w-4" />
            </IconButton>
          </Tooltip>
          {/* Notifiche (ticket 192 + 211): il pulsante col numero delle non lette apre il
              popup a schermo intero. Azioni in attesa e routine non stanno più nel launcher:
              le prime sono notifiche, le seconde vivono nelle impostazioni. */}
          <Tooltip label={t("notifications.title")} side="bottom">
            <IconButton
              variant="surface"
              className="relative"
              onClick={() => setShowNotifications(true)}
              aria-label={
                badges.total === 1
                  ? t("notifications.openAriaUnreadOne")
                  : badges.total > 1
                    ? t("notifications.openAriaUnread", { count: badges.total })
                    : t("notifications.openAria")
              }
            >
              <Bell className="h-4 w-4 text-accent" />
              <UnreadBadge
                count={badges.total}
                className="absolute -right-0.5 -top-0.5"
              />
            </IconButton>
          </Tooltip>
          {/* Tema, accento e uscita vivono in un popup solo: sono **impostazioni**, non tre
              azioni di pari livello accanto alle notifiche. */}
          <Dialog open={showAppearance} onOpenChange={setShowAppearance}>
            <Tooltip label={t("shell.settings")} side="bottom">
              <DialogTrigger asChild>
                <IconButton
                  variant="surface"
                  aria-label={t("shell.settings")}
                >
                  <Settings className="h-4 w-4" />
                </IconButton>
              </DialogTrigger>
            </Tooltip>
            <DialogContent size="md" aria-label={t("shell.settings")}>
              <DialogHeader>
                <div>
                  <DialogTitle>{t("shell.settings")}</DialogTitle>
                  <DialogDescription>{user?.email}</DialogDescription>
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
                <div className="flex items-center justify-between gap-3">
                  <span className="text-meta text-secondary">{t("launcher.themeLabel")}</span>
                  <SegmentedControl
                    size="sm"
                    className="bg-canvas"
                    ariaLabel={t("launcher.themeLabel")}
                    value={themeMode}
                    onChange={setThemeMode}
                    options={THEME_OPTIONS}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-meta text-secondary">{t("launcher.accentLabel")}</span>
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
                          "tap-target-square tap-target-block relative h-6 w-6 rounded-control transition-transform",
                          accent === opt.id &&
                            "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-surface",
                        )}
                        style={{ backgroundColor: "var(--accent)" }}
                      />
                    ))}
                  </div>
                </div>

                <Button
                  fullWidth
                  variant="secondary"
                  onClick={() => void logout()}
                  leadingIcon={<LogOut className="h-4 w-4" />}
                >
                  {t("launcher.logout")}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto px-5 py-6">
        <p className="mb-3 text-meta font-medium uppercase tracking-wider text-muted">
          {t("launcher.yourApps")}
        </p>

        {frontendApps.length === 0 ? (
          <div className="rounded-card bg-surface py-10 text-center text-body text-secondary shadow-soft">
            {t("launcher.noApps")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4">
            {frontendApps.map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => navigate(app.basePath)}
                  className="group flex items-center justify-between gap-3 rounded-card bg-surface px-4 py-4 text-left shadow-soft transition-transform hover:shadow-lift active:scale-[0.99] lg:px-5 lg:py-5"
                >
                  {/* `min-w-0 flex-1`: senza, il testo non si restringe, l'ellissi non parte
                      e la chevron viene spinta fuori dalla card (QA UI 2026-12-18). */}
                  <div className="flex min-w-0 flex-1 items-center gap-4">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-card bg-accent-soft text-accent">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-title text-primary">
                        {app.name}
                      </div>
                      <div className="truncate text-meta text-secondary">
                        {app.tagline}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </button>
              );
            })}
          </div>
        )}
      </main>

      <NotificationsPopup
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
      />
    </div>
  );
}
