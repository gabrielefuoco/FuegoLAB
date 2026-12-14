import { PanelLeftClose, PanelLeftOpen, Settings, House } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { IconButton, Tooltip, cn } from "@/core/ui";
import { agentInitial } from "./shell";
import { BrandMark } from "./BrandMark";
import type { AgentLike } from "./shell";

export interface AgentRailProps {
  /** Gli agenti del manifest: uno per bottone, nell'ordine dichiarato. */
  agents: readonly AgentLike[];
  activeAgentId: string | null;
  onSelect: (agentId: string) => void;
  onLauncher: () => void;
  onSettings: () => void;
  /**
   * Apre/chiude la cronologia. **Il bottone è il marchio**: da chiusa passarci sopra lo
   * cambia nell'icona «apri», e cliccarlo riapre — nessun secondo bottone accanto.
   */
  onToggleHistory?: () => void;
  /** `true` = il pannello da 240 px è visibile accanto al rail. */
  historyOpen?: boolean;
}

/**
 * Il rail degli agenti: 56 px, la colonna che prima restava alla sidebar collassata.
 *
 * Dentro ci sta solo ciò che **non** cambia quando si cambia agente — il ritorno al
 * Launcher, chi sono gli agenti, le impostazioni. Nome, ruolo, ricerca e cronologia
 * cambiano con l'agente e restano nella colonna da 240 px.
 *
 * Costruito con `IconButton` e non con un avatar disegnato qui: 36 px visibili, 44 di
 * area (`tap-target-square`). A 56 px dal bordo della finestra è il minimo che si possa
 * ancora cliccare. **Nessuna animazione**: niente che si muova mentre la chat streama.
 */
export function AgentRail({
  agents,
  activeAgentId,
  onSelect,
  onLauncher,
  onSettings,
  onToggleHistory,
  historyOpen = true,
}: AgentRailProps) {
  return (
    <nav
      aria-label={t("shell.agentsAria")}
      // `z-40`: sopra la colonna della cronologia (`z-20`), o i popup finiscono **sotto** la
      // colonna accanto — si vede solo un pezzo di chip al bordo.
      className="relative z-40 flex w-14 shrink-0 flex-col items-center gap-1 bg-sidebar py-2 shadow-sidebar"
    >
      {onToggleHistory ? (
        <Tooltip label={historyOpen ? t("shell.collapseAria") : t("shell.expandAria")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onToggleHistory}
            aria-label={historyOpen ? t("shell.collapseAria") : t("shell.expandAria")}
            className="group/brand relative hover:bg-elevated"
          >
            <BrandMark className="h-7 w-7 transition-opacity duration-150 group-hover/brand:opacity-0 group-focus-visible/brand:opacity-0" />
            {historyOpen ? (
              <PanelLeftClose
                aria-hidden="true"
                className="absolute h-4 w-4 opacity-0 transition-opacity duration-150 group-hover/brand:opacity-100 group-focus-visible/brand:opacity-100"
              />
            ) : (
              <PanelLeftOpen
                aria-hidden="true"
                className="absolute h-4 w-4 opacity-0 transition-opacity duration-150 group-hover/brand:opacity-100 group-focus-visible/brand:opacity-100"
              />
            )}
          </IconButton>
        </Tooltip>
      ) : (
        <Tooltip label={t("launcher.backToLauncher")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onLauncher}
            aria-label={t("launcher.backToLauncher")}
            className="hover:bg-elevated"
          >
            <BrandMark className="h-7 w-7" />
          </IconButton>
        </Tooltip>
      )}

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
                onClick={() => onSelect(agent.id)}
                aria-pressed={attivo}
                aria-label={t("shell.selectAgent", { name: agent.name ?? agent.id })}
                className={cn("text-meta font-semibold uppercase", !attivo && "hover:bg-elevated")}
              >
                {/* L'iniziale: due agenti si distinguono con una lettera, senza avatar da
                    inventare (e senza un'immagine che a 36 px non si legge). */}
                <span aria-hidden="true">{agentInitial(agent)}</span>
              </IconButton>
            </Tooltip>
          );
        })}
      </div>

      {/* In fondo, sotto gli agenti: il ritorno al Launcher (il marchio qui apre la cronologia)
          e le impostazioni. */}
      <div className="flex flex-col items-center gap-1">
        <Tooltip label={t("launcher.backToLauncher")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onLauncher}
            aria-label={t("launcher.backToLauncher")}
            className="hover:bg-elevated"
          >
            <House className="h-4 w-4" />
          </IconButton>
        </Tooltip>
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
