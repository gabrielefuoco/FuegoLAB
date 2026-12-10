// PROTOTIPO — usa e getta. Direzione C ("Strumento"): Launcher a pannello di controllo.

import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BookOpen, CornerDownLeft, Dumbbell, LogOut, Moon, Palette, Sun } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { PROTO_APPS, PROTO_BOOKS } from "../fixtures";

export interface VariantLauncherProps {
  theme: "light" | "dark";
}

const ACCENTS = [
  { id: "green", label: t("launcher.accentGreen") },
  { id: "purple", label: t("launcher.accentPurple") },
  { id: "red", label: t("launcher.accentRed") },
  { id: "yellow", label: t("launcher.accentYellow") },
  { id: "blue", label: t("launcher.accentBlue") },
] as const;

export function VariantLauncher({ theme }: VariantLauncherProps) {
  const [params, setParams] = useSearchParams();
  const [accent, setAccent] = useState<(typeof ACCENTS)[number]["id"]>("green");
  const [showAccentBar, setShowAccentBar] = useState(false);

  const readBooks = PROTO_BOOKS.filter((b) => b.status === "read");
  const ratedBooks = readBooks.filter((b) => b.rating !== null);
  const avgRating =
    ratedBooks.length > 0
      ? (ratedBooks.reduce((acc, b) => acc + (b.rating ?? 0), 0) / ratedBooks.length).toFixed(2)
      : "—";

  const toggleTheme = () => {
    const next = new URLSearchParams(params);
    next.set("theme", theme === "dark" ? "light" : "dark");
    setParams(next, { replace: true });
  };

  const openBooks = () => {
    const next = new URLSearchParams(params);
    next.set("surface", "books");
    setParams(next, { replace: true });
  };

  const agents = [
    {
      code: "AG-01",
      app: t("books.appName"),
      name: t("books.librarianName"),
      desc: t("books.librarianDesc"),
    },
    {
      code: "AG-02",
      app: t("fitness.appName"),
      name: t("fitness.coachName"),
      desc: t("fitness.coachDesc"),
    },
    {
      code: "AG-03",
      app: t("fitness.appName"),
      name: t("fitness.dietitianName"),
      desc: t("fitness.dietitianDesc"),
    },
  ];

  return (
    <div
      data-theme={theme}
      data-accent={accent}
      className="proto-c flex min-h-[calc(100dvh-6rem)] flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Top command bar */}
      <header className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-strong)] bg-[var(--bg-surface)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-[1px] bg-[var(--accent)]" />
          <span className="text-xs font-semibold tracking-tight text-[var(--text-primary)]">
            {t("common.appName")}
          </span>
          <span className="proto-c-mono text-[10px] text-[var(--text-muted)]">
            / {theme === "dark" ? t("launcher.themeDark").toUpperCase() : t("launcher.themeLight").toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? t("launcher.switchToLight") : t("launcher.switchToDark")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setShowAccentBar((v) => !v)}
            aria-label={t("launcher.appearanceAria")}
            aria-expanded={showAccentBar}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--accent)] hover:border-[var(--border-strong)]"
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={t("launcher.logout")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Optional compact accent strip */}
      {showAccentBar && (
        <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3">
          <span className="proto-c-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            {t("launcher.accentLabel")}
          </span>
          <div className="flex items-center gap-1.5">
            {ACCENTS.map((item) => (
              <button
                key={item.id}
                type="button"
                data-accent={item.id}
                aria-label={item.label}
                aria-pressed={accent === item.id}
                onClick={() => setAccent(item.id)}
                className={[
                  "h-4 w-4 rounded-[2px]",
                  accent === item.id ? "ring-1 ring-[var(--text-primary)] ring-offset-1 ring-offset-[var(--bg-elevated)]" : "",
                ].join(" ")}
                style={{ backgroundColor: "var(--accent)" }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Telemetry KPI strip */}
      <section className="grid grid-cols-2 border-b border-[var(--border-strong)] bg-[var(--bg-surface)] sm:grid-cols-4">
        <div className="flex items-baseline justify-between border-b border-r border-[var(--border-subtle)] px-3 py-1.5 sm:border-b-0">
          <span className="text-[11px] text-[var(--text-muted)]">{t("launcher.yourApps")}</span>
          <span className="proto-c-mono text-xs font-semibold text-[var(--text-primary)]">
            {String(PROTO_APPS.length).padStart(2, "0")}
          </span>
        </div>
        <div className="flex items-baseline justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 sm:border-b-0 sm:border-r">
          <span className="text-[11px] text-[var(--text-muted)]">{t("books.tabRead")}</span>
          <span className="proto-c-mono text-xs font-semibold text-[var(--text-primary)]">
            {String(readBooks.length).padStart(2, "0")}
          </span>
        </div>
        <div className="flex items-baseline justify-between border-r border-[var(--border-subtle)] px-3 py-1.5">
          <span className="text-[11px] text-[var(--text-muted)]">{t("books.tabToRead")}</span>
          <span className="proto-c-mono text-xs font-semibold text-[var(--text-primary)]">
            {String(PROTO_BOOKS.length - readBooks.length).padStart(2, "0")}
          </span>
        </div>
        <div className="flex items-baseline justify-between px-3 py-1.5">
          <span className="text-[11px] text-[var(--text-muted)]">Ø {t("books.ratingLabel")}</span>
          <span className="proto-c-mono text-xs font-semibold text-[var(--accent)]">
            {avgRating}{t("books.ratingOutOfTen")}
          </span>
        </div>
      </section>

      {/* Main tabular workspace */}
      <main className="mx-auto w-full max-w-4xl flex-1 px-3 py-4">
        {/* App index table */}
        <div className="border border-[var(--border-strong)] bg-[var(--bg-surface)]">
          <div className="flex h-7 items-center justify-between border-b border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5">
            <span className="proto-c-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              {t("launcher.yourApps")}
            </span>
            <span className="proto-c-mono text-[10px] text-[var(--text-muted)]">
              [{String(PROTO_APPS.length).padStart(2, "0")}]
            </span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            {PROTO_APPS.map((app, index) => {
              const isBooks = app.id === "books";
              const Icon = isBooks ? BookOpen : Dumbbell;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={isBooks ? openBooks : undefined}
                  className="group flex h-10 w-full items-center gap-2.5 px-2.5 text-left hover:bg-[var(--bg-surface)]"
                >
                  <span className="proto-c-mono w-5 shrink-0 text-[11px] text-[var(--text-muted)]">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Icon className="h-3 w-3" />
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-[var(--text-primary)]">
                    {isBooks ? t("books.appName") : t("fitness.appName")}
                  </span>
                  <span className="hidden min-w-0 flex-1 truncate text-xs text-[var(--text-muted)] sm:inline">
                    {isBooks ? t("books.appTagline") : t("fitness.appTagline")}
                  </span>
                  <span className="proto-c-mono ml-auto shrink-0 text-[11px] text-[var(--text-secondary)]">
                    {app.count}
                  </span>
                  <CornerDownLeft className="h-3 w-3 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)]" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Agent roster table */}
        <div className="mt-4 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
          <div className="flex h-7 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5">
            <span className="proto-c-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t("chat.chooseAgentTitle")}
            </span>
            <span className="proto-c-mono text-[10px] text-[var(--text-muted)]">
              {t("chat.tabActive")} · {String(agents.length).padStart(2, "0")}
            </span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)]">
            {agents.map((ag) => (
              <div key={ag.code} className="flex h-8 items-center gap-2.5 px-2.5 text-xs">
                <span className="proto-c-mono w-10 shrink-0 text-[10px] text-[var(--text-muted)]">
                  {ag.code}
                </span>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                <span className="w-24 shrink-0 truncate font-medium text-[var(--text-primary)]">
                  {ag.name}
                </span>
                <span className="proto-c-mono w-14 shrink-0 text-[10px] uppercase text-[var(--text-muted)]">
                  {ag.app}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-secondary)]">
                  {ag.desc}
                </span>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
