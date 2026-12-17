import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { studioManifest } from "./manifest";

/**
 * Nessun pannello laterale (ticket 205): si lavora in chat, con le fonti nel workspace e
 * le lezioni nella superficie Artefatti del Core. La cornice è quella di sempre.
 */
export default function StudioApp() {
  return <AppWorkspace manifest={studioManifest} hitlRenderers={{}} />;
}
