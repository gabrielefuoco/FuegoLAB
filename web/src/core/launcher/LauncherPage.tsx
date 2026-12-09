import { ChevronRight, LogOut, Palette } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AccentColor } from "@personal-os/shared/apps";
import { frontendApps } from "@/apps/registry";
import { useAuth } from "@/core/auth/AuthContext";
import { useTheme } from "@/core/theme/ThemeProvider";
import { cn, IconButton } from "@/core/ui";

const ACCENT_OPTIONS: { id: AccentColor; swatch: string; label: string }[] = [
  { id: "green", swatch: "#22c55e", label: "Verde" },
  { id: "purple", swatch: "#a855f7", label: "Viola" },
  { id: "red", swatch: "#ef4444", label: "Rosso" },
  { id: "yellow", swatch: "#eab308", label: "Giallo" },
  { id: "blue", swatch: "#3b82f6", label: "Blu" },
];

export function LauncherPage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { accent, setAccent } = useTheme();
  const [showPalette, setShowPalette] = useState(false);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-canvas text-primary">
      <header className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wider text-muted">
            Personal OS
          </p>
          <h1 className="truncate text-base font-medium text-primary">
            {user?.name}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <IconButton
            variant="surface"
            onClick={() => setShowPalette((v) => !v)}
            aria-label="Cambia colore accento"
            aria-expanded={showPalette}
          >
            <Palette className="h-4 w-4 text-accent" />
          </IconButton>
          <IconButton
            variant="surface"
            onClick={() => void logout()}
            aria-label="Esci"
          >
            <LogOut className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      {showPalette && (
        <div className="flex shrink-0 items-center justify-between border-b border-subtle bg-surface px-5 py-3">
          <span className="text-xs text-secondary">Accento</span>
          <div className="flex items-center gap-2.5">
            {ACCENT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-label={opt.label}
                aria-pressed={accent === opt.id}
                onClick={() => setAccent(opt.id)}
                className={cn(
                  "h-6 w-6 rounded-full transition-transform",
                  accent === opt.id &&
                    "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-surface",
                )}
                style={{ backgroundColor: opt.swatch }}
              />
            ))}
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-5 py-6">
        <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted">
          Le tue app
        </p>

        {frontendApps.length === 0 ? (
          <div className="border-t border-b border-subtle py-8 text-center text-sm text-secondary">
            Nessuna app registrata.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {frontendApps.map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => navigate(app.basePath)}
                  className="group flex items-center justify-between border-b border-subtle bg-surface px-4 py-3.5 text-left transition-colors hover:bg-elevated"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-primary">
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
