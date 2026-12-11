import { ChevronRight, LogOut, Moon, Palette, Sun } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AccentColor } from "@fuegolab/shared/apps";
import { frontendApps } from "@/apps/registry";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
import { useTheme } from "@/core/theme/ThemeProvider";
import type { ThemeMode } from "@/core/theme/themeMode";
import { cn, IconButton, SegmentedControl } from "@/core/ui";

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
  const { accent, setAccent, themeMode, setThemeMode, resolvedTheme } =
    useTheme();
  const [showAppearance, setShowAppearance] = useState(false);

  const toggleQuickTheme = () => {
    setThemeMode(resolvedTheme === "dark" ? "light" : "dark");
  };

  return (
    <div className="flex h-full min-h-[100svh] flex-col overflow-hidden bg-canvas text-primary">
      <header className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wider text-muted">
            {t("common.appName")}
          </p>
          <h1 className="truncate text-base font-medium text-primary">
            {user?.name}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <IconButton
            variant="surface"
            onClick={toggleQuickTheme}
            aria-label={
              resolvedTheme === "dark"
                ? t("launcher.switchToLight")
                : t("launcher.switchToDark")
            }
            title={
              resolvedTheme === "dark"
                ? t("launcher.switchToLight")
                : t("launcher.switchToDark")
            }
          >
            {resolvedTheme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </IconButton>
          <IconButton
            variant="surface"
            onClick={() => setShowAppearance((v) => !v)}
            aria-label={t("launcher.appearanceAria")}
            aria-expanded={showAppearance}
          >
            <Palette className="h-4 w-4 text-accent" />
          </IconButton>
          <IconButton
            variant="surface"
            onClick={() => void logout()}
            aria-label={t("launcher.logout")}
          >
            <LogOut className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      {showAppearance && (
        <div className="mx-auto mb-2 flex w-full max-w-4xl shrink-0 flex-col gap-3 rounded-[var(--radius-card)] bg-[var(--bg-surface)] px-4 py-3 shadow-[var(--shadow-soft)] sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-secondary">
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

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-secondary">
              {t("launcher.accentLabel")}
            </span>
            <div className="flex items-center gap-2.5">
              {ACCENT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-accent={opt.id}
                  aria-label={opt.label}
                  aria-pressed={accent === opt.id}
                  onClick={() => setAccent(opt.id)}
                  className={cn(
                    "h-6 w-6 rounded-full transition-transform",
                    accent === opt.id &&
                      "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-surface",
                  )}
                  style={{ backgroundColor: "var(--accent)" }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto px-5 py-6">
        <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted">
          {t("launcher.yourApps")}
        </p>

        {frontendApps.length === 0 ? (
          <div className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] py-10 text-center text-sm text-secondary shadow-[var(--shadow-soft)]">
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
                  className="group flex items-center justify-between rounded-[var(--radius-card)] bg-[var(--bg-surface)] px-4 py-4 text-left shadow-[var(--shadow-soft)] transition-transform hover:shadow-[var(--shadow-lift)] active:scale-[0.99] lg:px-5 lg:py-5"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-medium text-primary">
                        {app.name}
                      </div>
                      <div className="truncate text-xs text-secondary">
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
    </div>
  );
}
