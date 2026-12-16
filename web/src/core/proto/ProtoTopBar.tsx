import type { ComponentType } from "react";
import { FolderOpen, MessageSquare } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Chip, IconButton, SegmentedControl, Tooltip } from "@/core/ui";
import type { ShellSurface } from "@/core/layout/shell";

export interface ProtoTopBarProps {
  appName: string;
  tagline?: string;
  /** Nome dell'agente: la pillola accanto al titolo dell'app. */
  agentName?: string;
  /** Conteggio del pannello (es. i libri) e degli artefatti, se ci sono. */
  panelLabel?: string;
  panelCount?: number;
  artifactsCount?: number;
  /** Icona della vista secondaria: è quella dell'app, non un simbolo nuovo. */
  panelIcon?: ComponentType<{ className?: string }>;
  surface: ShellSurface;
  onSurface: (surface: ShellSurface) => void;
  /** Su telefono la cronologia si apre da qui: la sidebar è una vista piena. */
  onOpenSidebar: () => void;
  /** La pillola esiste solo da 768 px in su: sotto ci pensa la barra in basso. */
  showSurfaceSwitch: boolean;
}

/**
 * La top bar del **prototipo**. La cornice vera non ce l'ha più: identità nella colonna di
 * sinistra, superfici in una pillola flottante in alto a destra (DESIGN.md).
 *
 * La top bar storica: **identità e superficie**, niente altro.
 *
 * I sette controlli che stavano qui (skill, file, artefatti, cronologia, tema, nuova chat)
 * sono emigrati dove appartengono: la cronologia nella sidebar, file e skill nella pagina
 * «File», artefatti nella sua scheda, nuova chat in cima alla sidebar, tema e accento nel
 * Launcher (DESIGN.md, «La cornice nuova»).
 */
export function ProtoTopBar({
  appName,
  tagline,
  agentName,
  panelLabel,
  panelCount,
  artifactsCount,
  panelIcon,
  surface,
  onSurface,
  onOpenSidebar,
  showSurfaceSwitch,
}: ProtoTopBarProps) {
  const PanelIcon = panelIcon;

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 bg-surface px-3 shadow-[0_1px_0_0_var(--border-subtle)] md:px-5">
      <Tooltip label={t("shell.sidebarTitle")} side="bottom">
        <IconButton
          size="md"
          variant="ghost"
          className="md:hidden"
          onClick={onOpenSidebar}
          aria-label={t("shell.expandAria")}
        >
          <MessageSquare className="h-4 w-4" />
        </IconButton>
      </Tooltip>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <h1 className="truncate text-display font-medium text-primary">{appName}</h1>
          {agentName ? (
            /* Visibile anche a 390 px: la top bar nuova ha solo identità e superficie, quindi
               lo spazio c'è (prima era nascosto perché c'erano sette icone da far stare). */
            <span className="shrink-0">
              <Chip size="sm" tone="accent">
                {agentName}
              </Chip>
            </span>
          ) : null}
        </div>
        {tagline ? (
          <p className="hidden truncate text-meta text-muted sm:block">{tagline}</p>
        ) : null}
      </div>

      {showSurfaceSwitch ? (
        <div className="hidden shrink-0 md:block">
          <SegmentedControl
            ariaLabel={t("shell.surfaceAria")}
            semantics="tabs"
            /* La superficie attiva porta il nome, le altre il segno: con tre etichette la
               pillola rubava 260px all'identità dell'app per dire dove si è già. */
            collapseInactive
            value={surface}
            onChange={(next) => onSurface(next as ShellSurface)}
            options={[
              { value: "chat", label: t("common.tabChat"), icon: MessageSquare },
              ...(panelLabel
                ? [
                    {
                      value: "panel" as const,
                      label: panelLabel,
                      ...(typeof panelCount === "number" ? { count: panelCount } : {}),
                      ...(PanelIcon ? { icon: PanelIcon } : {}),
                    },
                  ]
                : []),
              {
                value: "file" as const,
                label: t("shell.tabFile"),
                icon: FolderOpen,
                ...(artifactsCount && artifactsCount > 0 ? { count: artifactsCount } : {}),
              },
            ]}
          />
        </div>
      ) : null}
    </header>
  );
}
