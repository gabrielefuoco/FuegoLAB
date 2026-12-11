import type { ReactNode } from "react";
import { ArrowLeft, FolderOpen, Sparkles, BookOpen, History, Moon, Plus, Sun } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { t } from "@/core/i18n/strings.it";
import { useTheme } from "@/core/theme/ThemeProvider";
import { cn } from "@/core/ui/cn";

export interface AppHeaderPanelControl {
  /** Etichetta del segmento che rappresenta la vista secondaria, es. «Libreria». */
  label: string;
  /** Conteggio mostrato nel segmento, es. il numero di libri. */
  count?: number;
  /** Il pannello è aperto? */
  open: boolean;
  /** `false` = il controllo non ha senso (nessuna vista secondaria, o layout senza pannello). */
  enabled: boolean;
  onToggle: () => void;
}

export interface AppHeaderProps {
  title: string;
  subtitle?: string;
  /** Pillola accanto al titolo: nome dell'agente attivo. */
  agentBadge?: string;
  /** `true` mostra la pillola «← FuegoLAB». Default `true`. */
  backToLauncher?: boolean;
  panel?: AppHeaderPanelControl;
  /** Etichetta del segmento primario. Default «Chat». */
  primaryLabel?: string;
  onHistory?: () => void;
  onNewChat?: () => void;
  /** Apre il foglio dei file del workspace dell'agente. */
  onFiles?: () => void;
  /** Apre le istruzioni (skill) dell'agente. */
  onSkills?: () => void;
  /** Slot extra a destra, prima delle icone standard. */
  actions?: ReactNode;
}

function PillButton({
  label,
  onClick,
  children,
  title,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
    >
      {children}
    </button>
  );
}

/**
 * La barra unica del workspace (design A2.2). Una riga: torna al Launcher, titolo con
 * badge dell'agente, controllo del pannello come segmented a pillola, azioni.
 *
 * Il segmented `Chat | Libreria (n)` è `panel.enabled`: quando la vista non ha una parte
 * secondaria (o il layout non la prevede) il controllo non compare, invece di mostrare un
 * bottone che non fa niente.
 */
export function AppHeader({
  title,
  subtitle,
  agentBadge,
  backToLauncher = true,
  panel,
  primaryLabel,
  onHistory,
  onNewChat,
  onFiles,
  onSkills,
  actions,
}: AppHeaderProps) {
  const navigate = useNavigate();
  const { resolvedTheme, setThemeMode } = useTheme();

  const chatLabel = primaryLabel ?? t("books.tabChat");

  return (
    <header className="relative z-10 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 sm:px-5 lg:px-7 lg:py-3">
      <div className="flex items-center gap-2.5">
        {backToLauncher ? (
          <button
            type="button"
            onClick={() => navigate("/")}
            aria-label={t("launcher.backToLauncher")}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("common.appName")}</span>
          </button>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h1 className="truncate text-2xl font-extralight leading-none tracking-tight text-[var(--text-primary)]">
              {title}
            </h1>
            {agentBadge ? (
              <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                {agentBadge}
              </span>
            ) : null}
          </div>
          {subtitle ? (
            <p className="mt-1 hidden truncate text-xs text-[var(--text-muted)] sm:block">{subtitle}</p>
          ) : null}
        </div>

        {panel?.enabled ? (
          <div
            role="tablist"
            aria-label={panel.label}
            className="hidden shrink-0 items-center gap-0.5 rounded-full bg-[var(--bg-elevated)] p-1 md:flex"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!panel.open}
              onClick={() => panel.open && panel.onToggle()}
              className={cn(
                "rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors",
                panel.open
                  ? "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  : "bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--shadow-soft)]",
              )}
            >
              <span className="hidden sm:inline">{chatLabel}</span>
              <span aria-hidden className="sm:hidden">
                {chatLabel.slice(0, 1)}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel.open}
              aria-expanded={panel.open}
              onClick={panel.onToggle}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors",
                panel.open
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--shadow-soft)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]",
              )}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{panel.label}</span>
              {typeof panel.count === "number" ? (
                <span className="tabular-nums opacity-80">{panel.count}</span>
              ) : null}
            </button>
          </div>
        ) : null}

        <div className="flex shrink-0 items-center gap-1.5">
          {actions}
          {onSkills ? (
            <PillButton label={t("skills.openPanel")} onClick={onSkills}>
              <Sparkles className="h-4 w-4" />
            </PillButton>
          ) : null}
          {onFiles ? (
            <PillButton label={t("files.openPanel")} onClick={onFiles}>
              <FolderOpen className="h-4 w-4" />
            </PillButton>
          ) : null}
          {onHistory ? (
            <PillButton label={t("chat.historyAria")} onClick={onHistory}>
              <History className="h-4 w-4" />
            </PillButton>
          ) : null}
          <PillButton
            label={resolvedTheme === "dark" ? "Tema chiaro" : "Tema scuro"}
            onClick={() => setThemeMode(resolvedTheme === "dark" ? "light" : "dark")}
          >
            {resolvedTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </PillButton>
          {onNewChat ? (
            <PillButton label={t("chat.newChatAria")} onClick={onNewChat}>
              <Plus className="h-4 w-4" />
            </PillButton>
          ) : null}
        </div>
      </div>
    </header>
  );
}
