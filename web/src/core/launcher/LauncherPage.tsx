import { ChevronRight, Clock, LogOut, Settings, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AccentColor } from "@fuegolab/shared/apps";
import { frontendApps } from "@/apps/registry";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
import { useTheme } from "@/core/theme/ThemeProvider";
import type { ThemeMode } from "@/core/theme/themeMode";
import { Button, cn, IconButton, SegmentedControl, useFocusTrap } from "@/core/ui";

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
  // Stesso hook dei modali della cornice: Escape chiude e il focus torna al bottone.
  const impostazioniRef = useFocusTrap<HTMLDivElement>(showAppearance, () =>
    setShowAppearance(false),
  );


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
          {/* Routine (ticket 153): l'ingresso è qui, non dentro un'app: una routine
              appartiene a un agente, non a un pannello. */}
          <IconButton
            variant="surface"
            onClick={() => navigate("/routines")}
            aria-label={t("routines.openAria")}
            title={t("routines.title")}
          >
            <Clock className="h-4 w-4 text-accent" />
          </IconButton>
          {/* Tema, accento e uscita vivono in un popup solo: sono **impostazioni**, non tre
              azioni di pari livello accanto alle routine. */}
          <IconButton
            variant="surface"
            onClick={() => setShowAppearance(true)}
            aria-label={t("shell.settings")}
            title={t("shell.settings")}
          >
            <Settings className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      {/* Impostazioni: popup centrato come quello della cornice, così «dove si cambia il tema»
          è una risposta sola in tutto il prodotto. */}
      {showAppearance && (
        <div
          className="fixed inset-0 z-[var(--z-overlay)] flex items-center justify-center bg-backdrop p-4"
          onClick={() => setShowAppearance(false)}
          role="dialog"
          aria-modal="true"
          aria-label={t("shell.settings")}
        >
          <div
            ref={impostazioniRef}
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-panel bg-surface p-5 shadow-[var(--panel-shadow)] focus:outline-none"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-display font-medium text-primary">{t("shell.settings")}</h2>
                <p className="text-meta text-muted">{user?.email}</p>
              </div>
              <IconButton
                size="sm"
                variant="ghost"
                onClick={() => setShowAppearance(false)}
                aria-label={t("common.close")}
              >
                <X className="h-4 w-4" />
              </IconButton>
            </div>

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
        </div>
      )}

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
                  className="group flex items-center justify-between rounded-card bg-surface px-4 py-4 text-left shadow-soft transition-transform hover:shadow-lift active:scale-[0.99] lg:px-5 lg:py-5"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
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
    </div>
  );
}
