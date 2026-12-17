import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { tripsManifest } from "./manifest";

/**
 * Vista del plugin Viaggi (ticket 177).
 *
 * Per ora è la cornice del core con la chat del Pianificatore: la timeline di giorni e
 * tappe, la mappa, i documenti e l'import CSV sono il ticket 179 (che qui dichiarerà il
 * pannello e accenderà `hasPanel`).
 */
export default function TripsApp() {
  return <AppWorkspace manifest={tripsManifest} hitlRenderers={{}} />;
}
