import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { mediaManifest } from "./manifest";
import { SessionPanel } from "./SessionPanel";

/**
 * v1 del plugin Media: la cornice del core con la chat e il pannello **Sessione**
 * (ticket 197: stato della sessione YouTube Music, solo titolare, comando per rinnovarla).
 * I pannelli dei due agenti (Musica/Video) arrivano con il ticket 200.
 */
export default function MediaApp() {
  return (
    <AppWorkspace
      manifest={mediaManifest}
      hitlRenderers={{}}
      panel={{
        label: "Sessione",
        content: <SessionPanel />,
      }}
    />
  );
}
