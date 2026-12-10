// PROTOTIPO — Mix M («Capsule su carta morbida»). Usa e getta.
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
import "./tokens.css";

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
      data-m-theme={theme}
      data-m-accent={selectedAccent}
      className="m-root min-h-[100dvh]"
    >
      {/* Header arioso centrato max 1100 px: pillole A3 su carta A2 */}
      <header className="mx-auto flex w-full max-w-[1100px] items-center justify-between px-5 pt-7 pb-4 sm:px-8 lg:px-10 lg:pt-9">
        <span
          className="rounded-full bg-[var(--m-paper)] px-4 py-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-[var(--m-text-secondary)]"
          style={{ boxShadow: "var(--m-shadow-soft)" }}
        >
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
            className="m-focus flex h-10 w-10 items-center justify-center rounded-full bg-[var(--m-paper)] text-[var(--m-text-secondary)] transition-colors hover:bg-[var(--m-tint-sand)] hover:text-[var(--m-text-primary)]"
            style={{ boxShadow: "var(--m-shadow-soft)" }}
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
              "m-focus flex h-10 w-10 items-center justify-center rounded-full transition-colors",
              appearanceOpen
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "bg-[var(--m-paper)] text-[var(--m-text-secondary)] hover:bg-[var(--m-tint-lavender)] hover:text-[var(--m-text-primary)]",
            ].join(" ")}
            style={{ boxShadow: "var(--m-shadow-soft)" }}
          >
            <Palette className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label={t("launcher.logout")}
            onClick={() => setSelectedNotice(null)}
            className="m-focus flex h-10 w-10 items-center justify-center rounded-full bg-[var(--m-paper)] text-[var(--m-text-secondary)] transition-colors hover:bg-[var(--m-tint-peach)] hover:text-[var(--m-text-primary)]"
            style={{ boxShadow: "var(--m-shadow-soft)" }}
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Pannello aspetto in capsula di carta morbida */}
      {appearanceOpen && (
        <div className="mx-auto w-full max-w-[1100px] px-5 pt-2 sm:px-8 lg:px-10">
          <div className="m-capsule flex flex-wrap items-center justify-between gap-4 border border-[var(--m-hairline)] bg-[var(--m-paper)] px-5 py-3.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="mr-1 text-[var(--m-text-secondary)]">
                {t("launcher.themeLabel")}
              </span>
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
                    "m-focus rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                    theme === opt.value
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "bg-[var(--m-tint-sand)] text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
                  ].join(" ")}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-xs text-[var(--m-text-secondary)]">
                {t("launcher.accentLabel")}
              </span>
              {ACCENT_PREVIEW.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-m-accent={opt.id}
                  aria-label={opt.label}
                  aria-pressed={selectedAccent === opt.id}
                  onClick={() => setSelectedAccent(opt.id)}
                  className={[
                    "m-focus h-5 w-5 rounded-full transition-transform",
                    selectedAccent === opt.id
                      ? "scale-110 ring-2 ring-[var(--m-text-primary)] ring-offset-2 ring-offset-[var(--m-paper)]"
                      : "opacity-85 hover:opacity-100",
                  ].join(" ")}
                  style={{ backgroundColor: "var(--accent)" }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Griglia: 1 colonna su telefono (<768px), 2–3 colonne su desktop */}
      <main className="mx-auto w-full max-w-[1100px] px-5 pt-10 pb-24 sm:px-8 sm:pt-14 lg:px-10 lg:pt-16">
        <div className="max-w-xl">
          <h1 className="text-4xl font-extralight tracking-tight text-[var(--m-text-primary)] sm:text-5xl">
            {t("launcher.yourApps")}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[var(--m-text-secondary)]">
            {t("books.appTagline")} · {t("fitness.appTagline")}
          </p>
        </div>

        {PROTO_APPS.length === 0 ? (
          <p className="m-capsule mt-10 bg-[var(--m-paper)] px-6 py-5 text-base text-[var(--m-text-secondary)]">
            {t("launcher.noApps")}
          </p>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:mt-10 lg:grid-cols-[repeat(auto-fit,minmax(320px,1fr))] lg:gap-5">
            {PROTO_APPS.map((app, index) => {
              const isBooks = app.id === "books";
              const iconBg =
                index % 2 === 0
                  ? "bg-[var(--m-tint-sage)]"
                  : "bg-[var(--m-tint-lavender)]";

              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => handleOpenApp(app.id)}
                  className="m-tile m-focus group flex w-full items-center justify-between gap-5 p-6 text-left transition-transform hover:-translate-y-0.5 sm:p-8"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-3">
                      <span
                        className={`${iconBg} flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]/30`}
                      >
                        {isBooks ? (
                          <BookOpen className="h-5 w-5" />
                        ) : (
                          <Dumbbell className="h-5 w-5" />
                        )}
                      </span>
                      <span className="rounded-full bg-[var(--m-tint-sand)] px-3.5 py-1 text-xs font-medium tabular-nums text-[var(--m-text-secondary)]">
                        {app.count}
                      </span>
                    </div>

                    <div className="mt-5 text-2xl font-normal tracking-tight text-[var(--m-text-primary)] sm:text-[28px]">
                      {app.name}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--m-text-secondary)] sm:text-base">
                      {app.tagline}
                    </p>
                  </div>

                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] transition-transform group-hover:scale-105">
                    <ArrowRight className="h-5 w-5" />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {selectedNotice === "fitness" && (
          <div
            className="mt-5 inline-flex items-center gap-2 rounded-full bg-[var(--m-paper)] px-5 py-2.5 text-xs font-medium text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]/35"
            style={{ boxShadow: "var(--m-shadow-soft)" }}
          >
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
