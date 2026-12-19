import { createContext, useContext } from "react";
import { requestArtifactDraft } from "@/core/artifacts/chatDraft";

export interface MediaDraftContextValue {
  openDraft: (text: string) => void;
}

export const MediaDraftContext = createContext<MediaDraftContextValue | null>(
  null,
);

/**
 * Invia una bozza di prompt al composer della chat dell'agente attivo senza inviarla
 * direttamente: l'utente la completa o la conferma, e l'agente prepara la card HITL.
 * Se il contesto di `MediaApp` è montato, su schermi stretti chiude anche il pannello.
 */
export function useMediaDraft(): (text: string) => void {
  const ctx = useContext(MediaDraftContext);
  return (text: string) => {
    if (ctx) {
      ctx.openDraft(text);
      return;
    }
    requestArtifactDraft(text, false);
  };
}
