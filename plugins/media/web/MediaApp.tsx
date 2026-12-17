import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { mediaHitlRenderers } from "./hitl/mediaHitlRenderers";
import { mediaManifest } from "./manifest";
import { SessionPanel } from "./SessionPanel";

/**
 * La cornice del plugin Media. I pannelli dei due agenti (ticket 200) sono dichiarati nel
 * manifest: `musica` → raccolte e coda delle proposte, `video` → canali e video. Il
 * pannello condiviso qui sotto resta l'eccezione per il `curator` (segnaposto): la
 * sessione YouTube Music, che ora vive anche nella scheda **Sessione** del pannello Musica.
 */
export default function MediaApp() {
  return (
    <AppWorkspace
      manifest={mediaManifest}
      hitlRenderers={mediaHitlRenderers}
      panel={{
        label: "Sessione",
        content: <SessionPanel />,
      }}
    />
  );
}
