import type { ReactNode } from "react";
import {
  ArrowLeft,
  FolderOpen,
  Sparkles,
  BookOpen,
  History,
  Moon,
  Pin,
  Plus,
  Sun,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { t } from "@/core/i18n/strings.it";
import { useTheme } from "@/core/theme/ThemeProvider";
import { Chip, cn, IconButton, SegmentedControl } from "@/core/ui";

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
  /** Apre gli artefatti dell app (i widget fissati). */
  onArtifacts?: () => void;
  artifactsCount?: number;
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
    /* 36px visibili sul puntatore, 44px col dito: ci pensa `tap-target` di `IconButton`.
       Prima era un trucco locale (`after:-inset-1`), riscritto qui e in nessun altro posto. */
    <IconButton
      size="md"
      variant="surface"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
    >
      {children}
    </IconButton>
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
  onArtifacts,
  artifactsCount,
  onFiles,
  onSkills,
  actions,
}: AppHeaderProps) {
  const navigate = useNavigate();
  const { resolvedTheme, setThemeMode } = useTheme();

  const chatLabel = primaryLabel ?? t("books.tabChat");

  return (
    <header className="relative z-10 shrink-0 border-b border-subtle bg-surface px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 md:px-6 md:pb-3">
      <div className="flex items-center gap-2.5">
        {backToLauncher ? (
          <button
            type="button"
            onClick={() => navigate("/")}
            aria-label={t("launcher.backToLauncher")}
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-elevated px-3 text-meta font-medium text-secondary transition-colors hover:text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("common.appName")}</span>
          </button>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h1 className="truncate text-display font-medium text-primary">
              {title}
            </h1>
            {agentBadge ? (
              /* Su schermo stretto il badge esce e si porta dietro il titolo: l'agente si legge
                 comunque nel selettore e nella cronologia. Il titolo dell'app, no.
                 Il `hidden` sta sul contenitore e non sul Chip: il Chip ha `inline-flex` fra le
                 sue classi e vince lui, per ordine nel foglio — la trappola dei toni, di nuovo. */
              <span className="hidden shrink-0 sm:block">
                <Chip size="sm" tone="accent">
                  {agentBadge}
                </Chip>
              </span>
            ) : null}
          </div>
          {subtitle ? (
            <p className="mt-1 hidden truncate text-meta text-muted sm:block">
              {subtitle}
            </p>
          ) : null}
        </div>

        {panel?.enabled ? (
          /* Un solo controllo segmentato in tutto il prodotto: lo stesso componente del
             Launcher, non una seconda implementazione di div+button. */
          <div className="hidden shrink-0 md:block">
            <SegmentedControl
              ariaLabel={panel.label}
              semantics="tabs"
              value={panel.open ? "panel" : "chat"}
              onChange={(next) => {
                if (next === "chat" ? panel.open : !panel.open)
                  panel.onToggle();
              }}
              options={[
                { value: "chat", label: chatLabel },
                {
                  value: "panel",
                  label: panel.label,
                  ...(typeof panel.count === "number"
                    ? { count: panel.count }
                    : {}),
                  icon: BookOpen,
                },
              ]}
            />
          </div>
        ) : null}

        <div className="flex shrink-0 items-center gap-2">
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
          {onArtifacts ? (
            <PillButton
              label={
                artifactsCount ? `Artefatti (${artifactsCount})` : "Artefatti"
              }
              onClick={onArtifacts}
            >
              <span className="relative inline-flex">
                <Pin className="h-4 w-4" />
                {artifactsCount ? (
                  <span className="absolute -right-1.5 -top-1 h-1.5 w-1.5 rounded-pill bg-accent" />
                ) : null}
              </span>
            </PillButton>
          ) : null}
          {onHistory ? (
            <PillButton label={t("chat.historyAria")} onClick={onHistory}>
              <History className="h-4 w-4" />
            </PillButton>
          ) : null}
          <PillButton
            label={
              resolvedTheme === "dark"
                ? t("launcher.switchToLight")
                : t("launcher.switchToDark")
            }
            onClick={() =>
              setThemeMode(resolvedTheme === "dark" ? "light" : "dark")
            }
          >
            {resolvedTheme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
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
