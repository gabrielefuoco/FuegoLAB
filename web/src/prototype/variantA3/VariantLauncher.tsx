// PROTOTIPO — Direzione A3 («Capsule»). Usa e getta.
import { useState, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowRight, BookOpen, Dumbbell, LogOut, Moon, Palette, Sun } from "lucide-react";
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
      data-a3-theme={theme}
      data-accent={selectedAccent}
      className="a3-root min-h-[100dvh] bg-canvas text-primary"
    >
      <header className="mx-auto flex w-full max-w-[1100px] items-center justify-between px-5 pt-7 pb-4 sm:px-8 lg:px-10">
        <span className="rounded-full bg-[var(--a3-sabbia)] px-4 py-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-secondary">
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
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--a3-sabbia)] text-secondary hover:bg-[var(--a3-salvia)] hover:text-primary focus-visible:outline-none"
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
              "flex h-10 w-10 items-center justify-center rounded-full focus-visible:outline-none",
              appearanceOpen
                ? "bg-[var(--a3-lavanda-badge)] text-primary"
                : "bg-[var(--a3-sabbia)] text-secondary hover:bg-[var(--a3-lavanda)] hover:text-primary",
            ].join(" ")}
          >
            <Palette className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label={t("launcher.logout")}
            onClick={() => setSelectedNotice(null)}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--a3-sabbia)] text-secondary hover:bg-[var(--a3-pesca)] hover:text-primary focus-visible:outline-none"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {appearanceOpen && (
        <div className="mx-auto w-full max-w-[1100px] px-5 pt-2 sm:px-8 lg:px-10">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[24px] bg-[var(--a3-sabbia)] px-5 py-3.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="mr-1 text-secondary">{t("launcher.themeLabel")}</span>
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
                    "rounded-full px-3.5 py-1.5 text-xs font-medium",
                    theme === opt.value
                      ? "bg-[var(--a3-salvia-badge)] text-primary"
                      : "bg-canvas/70 text-secondary hover:text-primary",
                  ].join(" ")}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-xs text-secondary">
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
                    "h-5 w-5 rounded-full",
                    selectedAccent === opt.id
                      ? "ring-2 ring-primary ring-offset-2 ring-offset-[var(--a3-sabbia)]"
                      : "opacity-80 hover:opacity-100",
                  ].join(" ")}
                  style={{ backgroundColor: "var(--accent)" }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Responsivo: 1 colonna su mobile (<768px), griglia a 2 colonne su tablet/desktop (max 1100px centrato) */}
      <main className="mx-auto w-full max-w-[1100px] px-5 pt-10 pb-24 sm:px-8 sm:pt-14 lg:px-10 lg:pt-16">
        <h1 className="text-4xl font-extralight tracking-tight text-primary sm:text-5xl">
          {t("launcher.yourApps")}
        </h1>

        {PROTO_APPS.length === 0 ? (
          <p className="mt-10 rounded-[24px] bg-[var(--a3-sabbia)] px-6 py-5 text-base text-secondary">
            {t("launcher.noApps")}
          </p>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:mt-10">
            {PROTO_APPS.map((app, index) => {
              const isFirst = index % 2 === 0;
              const tileBg = isFirst
                ? "bg-[var(--a3-salvia)]"
                : "bg-[var(--a3-lavanda)]";
              const badgeBg = isFirst
                ? "bg-[var(--a3-salvia-badge)]"
                : "bg-[var(--a3-lavanda-badge)]";

              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => handleOpenApp(app.id)}
                  className={`${tileBg} group flex w-full items-center justify-between gap-5 rounded-[28px] p-6 text-left focus-visible:outline-none sm:p-8`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-3">
                      <span
                        className={`${badgeBg} flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-primary`}
                      >
                        {app.id === "books" ? (
                          <BookOpen className="h-5 w-5" />
                        ) : (
                          <Dumbbell className="h-5 w-5" />
                        )}
                      </span>
                      <span
                        className={`${badgeBg} rounded-full px-3.5 py-1 text-xs font-medium text-primary`}
                      >
                        {app.count}
                      </span>
                    </div>

                    <div className="mt-5 text-2xl font-normal tracking-tight text-primary sm:text-3xl">
                      {app.name}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-secondary sm:text-base">
                      {app.tagline}
                    </p>
                  </div>

                  <span
                    className={`${badgeBg} flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-primary group-hover:bg-[var(--accent)] group-hover:text-[var(--accent-fg)]`}
                  >
                    <ArrowRight className="h-5 w-5" />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {selectedNotice === "fitness" && (
          <div className="mt-5 inline-flex items-center rounded-full bg-[var(--a3-pesca)] px-5 py-2.5 text-xs font-medium text-primary">
            {t("fitness.appName")} · {t("fitness.appTagline")}
          </div>
        )}
      </main>
    </div>
  );
}
