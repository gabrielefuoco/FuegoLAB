import { t } from "@/core/i18n/strings.it";
import { RailStrip } from "./RailStrip";
import type { AgentLike } from "./shell";

export interface AgentRailProps {
  /** Gli agenti del manifest: uno per bottone, nell'ordine dichiarato. */
  agents: readonly AgentLike[];
  activeAgentId: string | null;
  onSelect: (agentId: string) => void;
  onLauncher: () => void;
  onSettings: () => void;
  /** Apre/chiude la cronologia. Comando **suo**, con la sua icona. */
  onToggleHistory: () => void;
  /** `true` = la colonna da 240 px è visibile accanto al rail. */
  historyOpen: boolean;
  onNewChat: () => void;
}

/**
 * Il rail degli agenti: la striscia da 56 px con l'elenco degli agenti in più.
 *
 * È un `RailStrip` con gli agenti: una sola striscia per il rail multi-agente e per la colonna
 * chiusa di un'app a un agente solo (vedi `RailStrip`).
 */
export function AgentRail({
  agents,
  activeAgentId,
  onSelect,
  onLauncher,
  onSettings,
  onNewChat,
  onToggleHistory,
  historyOpen,
}: AgentRailProps) {
  return (
    <RailStrip
      ariaLabel={t("shell.agentsAria")}
      agents={agents}
      activeAgentId={activeAgentId}
      onSelectAgent={onSelect}
      onLauncher={onLauncher}
      onSettings={onSettings}
      onNewChat={onNewChat}
      onToggleHistory={onToggleHistory}
      historyOpen={historyOpen}
    />
  );
}
