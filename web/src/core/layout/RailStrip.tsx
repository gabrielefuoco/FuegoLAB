import { PanelLeftClose, PanelLeftOpen, Plus, Settings } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { IconButton, Tooltip, cn } from "@/core/ui";
import { agentInitial } from "./shell";
import type { AgentLike } from "./shell";
import { BrandMark } from "./BrandMark";

export interface RailStripProps {
  /** Gli agenti del manifest; vuoto o uno solo = nessun bottone agente. */
  agents?: readonly AgentLike[];
  activeAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  onLauncher: () => void;
  onSettings: () => void;
  onNewChat: () => void;
  /** Apre/chiude la cronologia. Comando suo, con la sua icona, in tutte e due le forme. */
  onToggleHistory: () => void;
  /** `true` = la colonna della cronologia è visibile accanto. */
  historyOpen: boolean;
  /** `aria-label` del `<nav>`: cambia con la forma (rail agenti / cronologia). */
  ariaLabel: string;
  className?: string;
}

/**
 * La striscia da 56 px: **una sola** per il rail degli agenti e per la colonna chiusa di
 * un'app a un agente.
 *
 * Prima erano due componenti con lo stesso compito e inventari diversi: il rail aveva il
 * marchio, il toggle e gli agenti **senza** «nuova chat»; la striscia chiusa aveva il marchio, il
 * toggle, «nuova chat» e le impostazioni **senza** agenti; e il passo verticale differiva di 4 px
 * (`pt-1` sul gruppo agenti). La regola che le unifica è quella già scritta in DESIGN: *ciò che
 * non dipende dall'agente sta nella striscia; ciò che dipende dall'agente sta nella colonna* —
 * e «nuova chat» non cambia significato cambiando agente, quindi sta in tutte e due.
 *
 * Ordine, uguale in ogni forma: marchio (→ Launcher) · toggle cronologia · nuova chat ·
 * [agenti] · spazio · impostazioni. Ogni bottone è un `IconButton md` (36×36) con il suo popup:
 * stesso glifo, stessa scatola, stesso nome.
 */
export function RailStrip({
  agents = [],
  activeAgentId = null,
  onSelectAgent,
  onLauncher,
  onSettings,
  onNewChat,
  onToggleHistory,
  historyOpen,
  ariaLabel,
  className,
}: RailStripProps) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        // `z-floating`: sopra la colonna della cronologia (`z-chrome`), o i popup finiscono
        // **sotto** la colonna accanto — si vede solo un pezzo di chip al bordo.
        "relative z-[var(--z-floating)] flex w-14 shrink-0 flex-col items-center gap-1 bg-surface py-3",
        className,
      )}
    >
      <Tooltip label={t("launcher.backToLauncher")}>
        <IconButton
          size="md"
          variant="ghost"
          onClick={onLauncher}
          aria-label={t("launcher.backToLauncher")}
          className="hover:bg-elevated"
        >
          <BrandMark className="h-9 w-9" />
        </IconButton>
      </Tooltip>

      <Tooltip label={historyOpen ? t("shell.collapseAria") : t("shell.expandAria")}>
        <IconButton
          size="md"
          variant="ghost"
          onClick={onToggleHistory}
          aria-label={historyOpen ? t("shell.collapseAria") : t("shell.expandAria")}
          className="hover:bg-elevated"
        >
          {historyOpen ? (
            <PanelLeftClose className="h-4 w-4" />
          ) : (
            <PanelLeftOpen className="h-4 w-4" />
          )}
        </IconButton>
      </Tooltip>

      <Tooltip label={t("shell.newChat")}>
        <IconButton
          size="md"
          variant="soft"
          onClick={onNewChat}
          aria-label={t("shell.newChat")}
        >
          <Plus className="h-4 w-4" />
        </IconButton>
      </Tooltip>

      {/*
       * Niente `overflow` qui: un contenitore scorrevole taglia **anche** in orizzontale, e i
       * popup delle icone uscivano mozzati. Gli agenti di un manifest sono pochi per disegno
       * (uno per dominio): se un giorno fossero troppi, il problema è il manifest, non il rail.
       */}
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1">
        {agents.map((agent) => {
          const attivo = agent.id === activeAgentId;
          const etichetta = [agent.name ?? agent.id, agent.badgeLabel]
            .filter((parte, indice, tutte) => Boolean(parte) && tutte.indexOf(parte) === indice)
            .join(" · ");
          return (
            <Tooltip key={agent.id} label={etichetta}>
              <IconButton
                size="md"
                variant={attivo ? "accent" : "ghost"}
                onClick={() => onSelectAgent?.(agent.id)}
                aria-pressed={attivo}
                aria-label={t("shell.selectAgent", { name: agent.name ?? agent.id })}
                className={cn("text-meta font-semibold uppercase", !attivo && "hover:bg-elevated")}
              >
                {/*
                 * L'icona del dominio, se il plugin la dichiara (manubrio, foglia…): una «C» e
                 * una «N» in due cerchi dicono chi è solo passandoci sopra. Senza icona resta
                 * l'iniziale — un avatar da inventare a 36 px non si legge.
                 */}
                {agent.icon ? (
                  <agent.icon className="h-4 w-4" />
                ) : (
                  <span aria-hidden="true">{agentInitial(agent)}</span>
                )}
              </IconButton>
            </Tooltip>
          );
        })}
      </div>

      <div className="flex flex-col items-center gap-1">
        <Tooltip label={t("shell.settings")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onSettings}
            aria-label={t("shell.settings")}
            className="hover:bg-elevated"
          >
            <Settings className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      </div>
    </nav>
  );
}
