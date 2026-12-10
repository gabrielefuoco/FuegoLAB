// PROTOTIPO — Direzione A1 («Tono su tono», derivata da A). Usa e getta.
import { useState, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  Dumbbell,
  LogOut,
  Moon,
  Palette,
  Sun,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { PROTO_APPS } from "../fixtures";
import "./variantA1.css";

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
      data-theme={theme}
      data-accent={selectedAccent}
      className="proto-a1 min-h-[calc(100dvh-6rem)] bg-[var(--a1-canvas)] text-[var(--a1-text-primary)]"
    >
      {/* Header arioso tono su tono: bottoni in pillole morbide senza bordi né ombre */}
      <header className="mx-auto flex w-full max-w-[1100px] items-center justify-between px-5 pt-7 pb-3 sm:px-8">
        <span className="rounded-full bg-[var(--a1-surface)] px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-[var(--a1-text-muted)]">
          {t("common.appName")}
        </span>

        <div className="flex items-center gap-2 rounded-full bg-[var(--a1-surface)] p-1.5">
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
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--a1-text-secondary)] transition-colors hover:bg-[var(--a1-elevated)] hover:text-[var(--a1-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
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
            className={[
              "flex h-8 w-8 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              appearanceOpen
                ? "bg-[var(--a1-accent-soft)] text-[var(--accent)]"
                : "text-[var(--a1-text-secondary)] hover:bg-[var(--a1-elevated)] hover:text-[var(--accent)]",
            ].join(" ")}
          >
            <Palette className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label={t("launcher.logout")}
            onClick={() => setSelectedNotice(null)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--a1-text-secondary)] transition-colors hover:bg-[var(--a1-elevated)] hover:text-[var(--a1-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Pannello aspetto tonale senza bordi */}
      {appearanceOpen && (
        <div className="mx-auto mt-2 w-full max-w-[1100px] px-5 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[18px] bg-[var(--a1-surface)] px-5 py-4">
            <div className="flex items-center gap-3 text-xs">
              <span className="text-[var(--a1-text-muted)]">
                {t("launcher.themeLabel")}
              </span>
              <div className="inline-flex rounded-full bg-[var(--a1-recessed)] p-1">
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
                    className={[
                      "rounded-full px-3.5 py-1 text-xs transition-colors",
                      theme === opt.value
                        ? "bg-[var(--a1-elevated)] font-medium text-[var(--a1-text-primary)]"
                        : "text-[var(--a1-text-muted)] hover:text-[var(--a1-text-primary)]",
                    ].join(" ")}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs text-[var(--a1-text-muted)]">
                {t("launcher.accentLabel")}
              </span>
              <div className="flex items-center gap-2.5 rounded-full bg-[var(--a1-recessed)] px-3 py-1.5">
                {ACCENT_PREVIEW.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-accent={opt.id}
                    aria-label={opt.label}
                    aria-pressed={selectedAccent === opt.id}
                    onClick={() => setSelectedAccent(opt.id)}
                    className={[
                      "h-4 w-4 rounded-full transition-transform",
                      selectedAccent === opt.id
                        ? "scale-110 ring-2 ring-[var(--a1-text-primary)] ring-offset-2 ring-offset-[var(--a1-recessed)]"
                        : "opacity-75 hover:opacity-100",
                    ].join(" ")}
                    style={{ backgroundColor: "var(--accent)" }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Griglia responsiva: 1 colonna su mobile (<768px), 2 colonne su tablet/desktop centrata max 1100px */}
      <main className="mx-auto w-full max-w-[1100px] px-5 pt-10 pb-20 sm:px-8 sm:pt-14">
        <h1 className="text-4xl font-extralight tracking-tight text-[var(--a1-text-primary)] sm:text-5xl">
          {t("launcher.yourApps")}
        </h1>

        {PROTO_APPS.length === 0 ? (
          <p className="mt-10 rounded-[18px] bg-[var(--a1-surface)] p-6 text-base text-[var(--a1-text-secondary)]">
            {t("launcher.noApps")}
          </p>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-4 md:mt-10 md:grid-cols-2 md:gap-6">
            {PROTO_APPS.map((app) => {
              const Icon = app.id === "books" ? BookOpen : Dumbbell;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => handleOpenApp(app.id)}
                  className="group flex flex-col justify-between gap-8 rounded-[20px] bg-[var(--a1-surface)] p-7 text-left transition-colors hover:bg-[var(--a1-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:p-8"
                >
                  <div className="flex w-full items-start justify-between gap-4">
                    <span className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--a1-accent-soft)] text-[var(--accent)]">
                      <Icon className="h-5 w-5" />
                    </span>

                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--a1-recessed)] text-[var(--a1-text-secondary)] transition-colors group-hover:bg-[var(--accent)] group-hover:text-[var(--accent-fg)]">
                      <ArrowRight className="h-4 w-4" />
                    </span>
                  </div>

                  <div>
                    <div className="text-2xl font-normal tracking-tight text-[var(--a1-text-primary)] sm:text-3xl">
                      {app.name}
                    </div>
                    <p className="mt-2 text-base leading-relaxed text-[var(--a1-text-secondary)]">
                      {app.tagline}
                    </p>
                    <div className="mt-5">
                      <span className="inline-block rounded-full bg-[var(--a1-recessed)] px-3.5 py-1 text-xs font-medium text-[var(--a1-text-muted)]">
                        {app.count}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {selectedNotice === "fitness" && (
          <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-[var(--a1-surface)] px-4 py-2 text-xs text-[var(--a1-text-secondary)]">
            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
            <span>
              {t("fitness.appName")} · {t("fitness.appTagline")}
            </span>
          </div>
        )}
      </main>
    </div>
  );
}
