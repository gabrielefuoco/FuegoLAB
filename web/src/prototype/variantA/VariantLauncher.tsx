// PROTOTIPO — Direzione A («Chiaro e arioso»). Usa e getta.
import { useState, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowRight, LogOut, Moon, Palette, Sun } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { PROTO_APPS } from "../fixtures";

export interface VariantProps {
  theme: "light" | "dark";
}

const ACCENT_PREVIEW = [
  { id: "green", label: t("launcher.accentGreen") },
  { id: "purple", label: t("launcher.accentPurple") },
  { id: "red", label: t("launcher.accentRed") },
  { id: "yellow", label: t("launcher.accentYellow") },
  { id: "blue", label: t("launcher.accentBlue") },
] as const;

export function VariantLauncher({ theme }: VariantProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [selectedAccent, setSelectedAccent] = useState<string>("green");
  const [selectedNotice, setSelectedNotice] = useState<string | null>(null);

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  const handleOpenApp = (appId: string) => {
    if (appId === "books") {
      updateParam("surface", "books");
      return;
    }
    setSelectedNotice(appId);
  };

  return (
    <div
      data-accent={selectedAccent}
      className="min-h-[100dvh] bg-canvas text-primary"
    >
      {/* Barra superiore minima: nessuna scatola, nessun bordo */}
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-6 pt-8 pb-4 sm:px-10">
        <span className="text-[11px] font-medium uppercase tracking-[0.2em] text-muted">
          {t("common.appName")}
        </span>

        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() =>
              updateParam("theme", theme === "dark" ? "light" : "dark")
            }
            aria-label={
              theme === "dark"
                ? t("launcher.switchToLight")
                : t("launcher.switchToDark")
            }
            className="p-1 text-muted hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setAppearanceOpen((v) => !v)}
            aria-label={t("launcher.appearanceAria")}
            aria-expanded={appearanceOpen}
            className="p-1 text-muted hover:text-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong"
          >
            <Palette className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label={t("launcher.logout")}
            onClick={() => setSelectedNotice(null)}
            className="p-1 text-muted hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Pannello aspetto leggero senza contenitori chiusi */}
      {appearanceOpen && (
        <div className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-4 border-b border-subtle/60 px-6 py-4 sm:px-10">
          <div className="flex items-center gap-4 text-xs">
            <span className="text-muted">{t("launcher.themeLabel")}</span>
            {(
              [
                { value: "light", label: t("launcher.themeLight") },
                { value: "dark", label: t("launcher.themeDark") },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateParam("theme", opt.value)}
                className={
                  theme === opt.value
                    ? "border-b border-accent pb-0.5 font-medium text-primary"
                    : "pb-0.5 text-muted hover:text-primary"
                }
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-muted">
              {t("launcher.accentLabel")}
            </span>
            {ACCENT_PREVIEW.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-accent={opt.id}
                aria-label={opt.label}
                aria-pressed={selectedAccent === opt.id}
                onClick={() => setSelectedAccent(opt.id)}
                className={[
                  "h-4 w-4 rounded-full",
                  selectedAccent === opt.id
                    ? "ring-2 ring-primary ring-offset-2 ring-offset-canvas"
                    : "opacity-75 hover:opacity-100",
                ].join(" ")}
                style={{ backgroundColor: "var(--accent)" }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Colonna singola ariosa: gerarchia tipografica, niente griglia di card */}
      <main className="mx-auto w-full max-w-2xl px-6 pt-12 pb-24 sm:px-10 sm:pt-20">
        <h1 className="text-4xl font-extralight tracking-tight text-primary sm:text-5xl">
          {t("launcher.yourApps")}
        </h1>

        {PROTO_APPS.length === 0 ? (
          <p className="mt-12 text-base text-secondary">
            {t("launcher.noApps")}
          </p>
        ) : (
          <div className="mt-12 divide-y divide-subtle/60 sm:mt-16">
            {PROTO_APPS.map((app) => (
              <button
                key={app.id}
                type="button"
                onClick={() => handleOpenApp(app.id)}
                className="group flex w-full items-baseline justify-between gap-6 py-9 text-left focus-visible:outline-none sm:py-11"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-2xl font-normal tracking-tight text-primary group-hover:text-accent sm:text-3xl">
                    {app.name}
                  </div>
                  <p className="mt-2 text-base font-normal leading-relaxed text-secondary">
                    {app.tagline}
                  </p>
                  <p className="mt-2 text-xs tracking-wide text-muted">
                    {app.count}
                  </p>
                </div>

                <ArrowRight className="h-5 w-5 shrink-0 text-muted group-hover:text-accent" />
              </button>
            ))}
          </div>
        )}

        {selectedNotice === "fitness" && (
          <p className="mt-8 text-xs text-muted">
            {t("fitness.appName")} · {t("fitness.appTagline")}
          </p>
        )}
      </main>
    </div>
  );
}
