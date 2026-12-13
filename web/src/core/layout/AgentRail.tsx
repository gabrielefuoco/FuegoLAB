import { ArrowLeft, MessageSquare, Settings } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { IconButton, cn } from "@/core/ui";
import { agentInitial } from "./shell";
import type { AgentLike } from "./shell";

export interface AgentRailProps {
  /** Gli agenti del manifest: uno per bottone, nell'ordine dichiarato. */
  agents: readonly AgentLike[];
  activeAgentId: string | null;
  onSelect: (agentId: string) => void;
  onLauncher: () => void;
  onSettings: () => void;
  /**
   * Apre/chiude la cronologia. È l'unico controllo del collasso quando c'è il rail:
   * la testata della colonna da 240 px non ha più il `←` Launcher (sta nel rail), e
   * senza questo bottone il collasso sarebbe un vicolo cieco.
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
      className="flex w-14 shrink-0 flex-col items-center gap-1 bg-surface py-2 shadow-[1px_0_0_0_var(--border-subtle)]"
    >
      <IconButton
        size="md"
        variant="ghost"
        onClick={onLauncher}
        aria-label={t("launcher.backToLauncher")}
        title={t("launcher.backToLauncher")}
      >
        <ArrowLeft className="h-4 w-4" />
      </IconButton>

      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
        {agents.map((agent) => {
          const attivo = agent.id === activeAgentId;
          const etichetta = [agent.name ?? agent.id, agent.badgeLabel]
            .filter((parte, indice, tutte) => Boolean(parte) && tutte.indexOf(parte) === indice)
            .join(" · ");
          return (
            <IconButton
              key={agent.id}
              size="md"
              variant={attivo ? "accent" : "ghost"}
              onClick={() => onSelect(agent.id)}
              aria-pressed={attivo}
              aria-label={t("shell.selectAgent", { name: agent.name ?? agent.id })}
              title={etichetta}
              className={cn("text-meta font-semibold uppercase")}
            >
              {/* L'iniziale: due agenti si distinguono con una lettera, senza avatar da
                  inventare (e senza un'immagine che a 36 px non si legge). */}
              <span aria-hidden="true">{agentInitial(agent)}</span>
            </IconButton>
          );
        })}
      </div>

      <div className="flex flex-col items-center gap-1">
        {/* Solo da chiusa: aperta, il controllo del collasso è il chevron nella sua
            testata. Due bottoni per la stessa cosa sono il difetto che si vuole evitare. */}
        {onToggleHistory && !historyOpen ? (
          <IconButton
            size="md"
            variant="ghost"
            onClick={onToggleHistory}
            aria-label={t("shell.expandAria")}
            title={t("shell.sidebarTitle")}
          >
            <MessageSquare className="h-4 w-4" />
          </IconButton>
        ) : null}
        <IconButton
          size="md"
          variant="ghost"
          onClick={onSettings}
          aria-label={t("shell.settings")}
          title={t("shell.settings")}
        >
          <Settings className="h-4 w-4" />
        </IconButton>
      </div>
    </nav>
  );
}
