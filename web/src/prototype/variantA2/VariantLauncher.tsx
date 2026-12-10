// PROTOTIPO — Direzione A2 («Carta morbida»). Usa e getta.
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
import "./soft-paper.css";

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
      data-a2-theme={theme}
      data-a2-accent={selectedAccent}
      className="a2-root min-h-[100dvh]"
    >
      {/* Header arioso centrato max 1100 px */}
      <header className="mx-auto flex w-full max-w-[1100px] items-center justify-between px-5 pt-7 pb-4 sm:px-8 lg:pt-10">
        <span className="text-[11px] font-medium uppercase tracking-[0.2em] text-muted">
          {t("common.appName")}
        </span>

        <div className="flex items-center gap-2">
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
            className="a2-control p-2 text-muted transition-colors hover:bg-surface hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong"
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
              "a2-control p-2 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong",
              appearanceOpen
                ? "bg-accent-soft text-accent"
                : "text-muted hover:bg-surface hover:text-accent",
            ].join(" ")}
          >
            <Palette className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label={t("launcher.logout")}
            onClick={() => setSelectedNotice(null)}
            className="a2-control p-2 text-muted transition-colors hover:bg-surface hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Pannello aspetto in foglio di carta morbida */}
      {appearanceOpen && (
        <div className="mx-auto w-full max-w-[1100px] px-5 pt-2 sm:px-8">
          <div className="a2-sheet flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="mr-1 text-muted">{t("launcher.themeLabel")}</span>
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
                    "a2-pill px-3 py-1 text-xs font-medium transition-colors",
                    theme === opt.value
                      ? "bg-accent text-accent-fg"
                      : "bg-surface text-secondary hover:text-primary",
                  ].join(" ")}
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
                  data-a2-accent={opt.id}
                  aria-label={opt.label}
                  aria-pressed={selectedAccent === opt.id}
                  onClick={() => setSelectedAccent(opt.id)}
                  className={[
                    "a2-pill h-4 w-4 transition-transform",
                    selectedAccent === opt.id
                      ? "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-canvas"
                      : "opacity-75 hover:opacity-100",
                  ].join(" ")}
                  style={{ backgroundColor: "var(--accent)" }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Contenuto centrato max 1100 px: 1 col mobile (<768px), 2-3 col tablet/desktop */}
      <main className="mx-auto w-full max-w-[1100px] px-5 pt-10 pb-24 sm:px-8 md:pt-14">
        <div className="max-w-xl">
          <h1 className="text-4xl font-extralight tracking-tight text-primary sm:text-5xl">
            {t("launcher.yourApps")}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-secondary">
            {t("books.appTagline")} · {t("fitness.appTagline")}
          </p>
        </div>

        {PROTO_APPS.length === 0 ? (
          <p className="mt-12 text-base text-secondary">
            {t("launcher.noApps")}
          </p>
        ) : (
          <div className="mt-10 grid grid-cols-1 gap-5 md:mt-12 md:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(320px,1fr))] lg:gap-6">
            {PROTO_APPS.map((app) => {
              const isBooks = app.id === "books";
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => handleOpenApp(app.id)}
                  className="a2-sheet group flex w-full flex-col justify-between gap-6 p-6 text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-7"
                >
                  <div className="flex items-start justify-between gap-4">
                    <span className="a2-control inline-flex h-11 w-11 items-center justify-center bg-accent-soft text-accent">
                      {isBooks ? (
                        <BookOpen className="h-5 w-5" />
                      ) : (
                        <Dumbbell className="h-5 w-5" />
                      )}
                    </span>

                    <span className="a2-pill bg-surface px-3 py-1 text-xs font-medium text-secondary tabular-nums">
                      {app.count}
                    </span>
                  </div>

                  <div className="flex items-end justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-2xl font-normal tracking-tight text-primary group-hover:text-accent sm:text-[28px]">
                        {app.name}
                      </div>
                      <p className="mt-1.5 text-sm leading-relaxed text-secondary sm:text-base">
                        {app.tagline}
                      </p>
                    </div>

                    <span className="a2-pill inline-flex h-9 w-9 shrink-0 items-center justify-center bg-surface text-muted transition-colors group-hover:bg-accent group-hover:text-accent-fg">
                      <ArrowRight className="h-4 w-4" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {selectedNotice === "fitness" && (
          <div className="a2-card mt-6 inline-flex items-center gap-2 px-4 py-2.5 text-xs text-secondary">
            <span>
              {t("fitness.appName")} · {t("fitness.appTagline")}
            </span>
          </div>
        )}
      </main>
    </div>
  );
}
