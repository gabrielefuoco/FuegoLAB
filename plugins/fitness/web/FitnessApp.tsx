import { useCallback, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  invalidateApp,
  invalidateDomain,
  useCurrentUserId,
} from "@/core/data";
import { AppWorkspace, type WorkspacePanelState } from "@/core/layout/AppWorkspace";
import { useFitnessKeys } from "./fitnessApi";
import { useActiveFitnessInstance } from "./useActiveFitnessInstance";
import {
  FitnessDraftContext,
  type FitnessAgentId,
  type FitnessDraftContextValue,
} from "./fitnessDraftContext";
import { fitnessHitlRenderers } from "./hitl/fitnessHitlRenderers";
import { fitnessManifest } from "./manifest";

/**
 * Fitness sulla cornice comune (mappa 12, ticket 230): il pannello è **dell'agente attivo**
 * — `Palestra` per il Coach, `Nutrizione` per il Nutrizionista — dichiarato nel manifest e
 * montato dal guscio. Qui resta solo ciò che è di tutti e due: l'invalidazione dopo una
 * conferma HITL e il canale per lasciare una frase pronta nella chat dell'agente giusto.
 */
export default function FitnessApp() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const { instanceId } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);
  const panelState = useRef<WorkspacePanelState | null>(null);
  const [draft, setDraft] = useState<{
    text: string;
    agentId: FitnessAgentId;
    nonce: number;
  } | null>(null);

  /**
   * Dopo una conferma HITL c'è **una** chiamata: l'invalidazione condivisa (libri,
   * artefatti, chat) più il dominio del fitness, che è nostro.
   */
  const handleActionsCommitted = useCallback(() => {
    void invalidateApp(queryClient, { userId, appId: fitnessManifest.id });
    void invalidateDomain(queryClient, keys.root);
  }, [queryClient, userId, keys.root]);

  const openChatDraft = useCallback(
    (text: string, agentId: FitnessAgentId) => {
      setDraft({ text, agentId, nonce: Date.now() });
      // Su schermi stretti il pannello copre la chat: chiuderlo porta subito al composer.
      if (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        !window.matchMedia("(min-width: 1024px)").matches
      ) {
        panelState.current?.close();
      }
    },
    [],
  );

  const draftCtx = useMemo<FitnessDraftContextValue>(
    () => ({ openChatDraft }),
    [openChatDraft],
  );

  return (
    <FitnessDraftContext.Provider value={draftCtx}>
      <AppWorkspace
        manifest={fitnessManifest}
        hitlRenderers={fitnessHitlRenderers}
        panelStateRef={panelState}
        pendingDraft={draft ? { ...draft, forceNewChat: true } : undefined}
        onActionsCommitted={handleActionsCommitted}
      />
    </FitnessDraftContext.Provider>
  );
}
