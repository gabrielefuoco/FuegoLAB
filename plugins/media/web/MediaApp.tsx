import { useCallback, useMemo, useRef } from "react";
import { requestArtifactDraft } from "@/core/artifacts/chatDraft";
import { AppWorkspace, type WorkspacePanelState } from "@/core/layout/AppWorkspace";
import { mediaHitlRenderers } from "./hitl/mediaHitlRenderers";
import { mediaManifest } from "./manifest";
import { MediaDraftContext } from "./mediaDraftContext";
import { SessionPanel } from "./SessionPanel";

/**
 * La cornice del plugin Media. I pannelli dei due agenti (ticket 200) sono dichiarati nel
 * manifest: `musica` → account, catalogo, raccolte, coda e sessione; `video` → canali,
 * video e account. Il pannello condiviso qui sotto (la sessione YouTube Music) resta il
 * fallback quando nessun agente dichiara un pannello proprio.
 */
export default function MediaApp() {
  const panelState = useRef<WorkspacePanelState | null>(null);

  const openDraft = useCallback((text: string) => {
    requestArtifactDraft(text, false);
    // Su schermi stretti il pannello copre la chat: chiuderlo porta subito al composer.
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(min-width: 1024px)").matches
    ) {
      panelState.current?.close();
    }
  }, []);

  const draftCtx = useMemo(() => ({ openDraft }), [openDraft]);

  return (
    <MediaDraftContext.Provider value={draftCtx}>
      <AppWorkspace
        manifest={mediaManifest}
        panelStateRef={panelState}
        hitlRenderers={mediaHitlRenderers}
        panel={{
          label: "Sessione",
          content: <SessionPanel />,
        }}
      />
    </MediaDraftContext.Provider>
  );
}
