import type { AgentMeta, AppId } from "@fuegolab/shared/apps";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { HitlRendererEntry } from "@/core/hitl/types";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";

export interface ChatHeaderControls {
  openHistory: () => void;
  newChat: () => void;
  title: string | null;
  contextLabel: string | null;
}

export interface ChatWorkspaceProps {
  appId: AppId;
  agents: AgentMeta[];
  hitlRenderers: Record<string, HitlRendererEntry<any>>;
  pendingDraft?: {
    text: string;
    agentId?: string;
    forceNewChat?: boolean;
    nonce: number;
  };
  onActionsCommitted?: (committed: PendingAction[]) => void;
  showLauncherButton?: boolean;
  /** Nasconde la barra interna: il workspace la sostituisce con la sua. */
  headerless?: boolean;
  /**
   * Sorgenti dati delle `Query(...)` dei widget: si costruiscono in
   * `core/widgets/toolProvider.ts` a partire da `capabilities.ui.queries` del plugin.
   * Assente = i widget non leggono dati a runtime.
   */
  toolProvider?: WidgetToolProvider;
  /** Ponte per i comandi che vivono nella barra unica. */
  controlsRef?: { current: ChatHeaderControls | null };
}
