import { useCallback, useRef, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import { AppWorkspace, type WorkspacePanelState } from "@/core/layout";
import { briefingManifest } from "./manifest";
import { SourcesPanel } from "./SourcesPanel";

/**
 * La radice del plugin Briefing (ticket 187): la cornice del core con la chat del Curatore
 * e il **pannello Fonti** (`SourcesPanel`).
 *
 * I briefing non hanno una vista loro: sono **artefatti** e si leggono nella superficie
 * Artefatti del core (ticket 183).
 *
 * «Genera adesso» non è una rotta nuova: mette il messaggio «Fammi il briefing di oggi» nel
 * canale delle bozze del guscio (`pendingDraft` con `send: true`) e chiude il pannello —
 * la chat si apre e il turno del Curatore parte come se la persona avesse premuto Invio.
 */
export default function BriefingApp() {
  const panelState = useRef<WorkspacePanelState | null>(null);
  const nonce = useRef(0);
  const [draft, setDraft] = useState<{
    text: string;
    agentId: string;
    send: true;
    nonce: number;
  } | null>(null);

  const handleGenerateNow = useCallback(() => {
    nonce.current += 1;
    setDraft({
      text: t("briefing.generatePrompt"),
      agentId: "curator",
      send: true,
      nonce: nonce.current,
    });
    // Chi ha chiesto il briefing vuole vederlo arrivare: si torna alla chat.
    panelState.current?.close();
  }, []);

  return (
    <AppWorkspace
      manifest={briefingManifest}
      panelStateRef={panelState}
      hitlRenderers={{}}
      pendingDraft={draft ?? undefined}
      panel={{
        label: t("briefing.panelLabel"),
        content: <SourcesPanel onGenerateNow={handleGenerateNow} />,
      }}
    />
  );
}
