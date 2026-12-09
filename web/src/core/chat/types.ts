import type { AgentMeta, AppId } from "@personal-os/shared/apps";
import type { PendingAction } from "@personal-os/shared/hitl";
import type { HitlRendererEntry } from "@/core/hitl/types";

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
}
