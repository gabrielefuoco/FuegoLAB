import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { briefingManifest } from "./manifest";

/**
 * Segnaposto del plugin Briefing (ticket 184): la cornice del core con la chat del
 * Curatore. Il pannello Fonti è il ticket 187; i briefing si leggono nella superficie
 * Artefatti del core.
 */
export default function BriefingApp() {
  return <AppWorkspace manifest={briefingManifest} hitlRenderers={{}} />;
}
