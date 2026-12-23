import { createContext, useContext } from "react";

/** I due agenti del Fitness: il destinatario di una bozza di messaggio. */
export type FitnessAgentId = "gym-coach" | "dietitian";

export interface FitnessDraftContextValue {
  /** Lascia una frase pronta nel composer della chat dell'agente indicato. */
  openChatDraft: (text: string, agentId: FitnessAgentId) => void;
}

/**
 * I pannelli degli agenti sono componenti dichiarati nel manifest (`panel.component`) e il
 * guscio li monta senza props: per aprire la chat con una bozza passano da qui, come fa
 * Media con `MediaDraftContext`. Il provider è `FitnessApp`.
 */
export const FitnessDraftContext =
  createContext<FitnessDraftContextValue | null>(null);

/** `openChatDraft` del Fitness. Senza provider (test, montaggi isolati) non fa nulla. */
export function useFitnessDraft(): (text: string, agentId: FitnessAgentId) => void {
  const ctx = useContext(FitnessDraftContext);
  return (text, agentId) => {
    ctx?.openChatDraft(text, agentId);
  };
}
