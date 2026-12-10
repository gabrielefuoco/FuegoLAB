import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { filesManifest } from "./manifest";

/**
 * Nessun pannello laterale: qui si lavora in chat, con i file nel workspace.
 * Il pannello si aggiunge quando servirà mostrare l'elenco dei file.
 */
export default function FilesApp() {
  return <AppWorkspace manifest={filesManifest} hitlRenderers={{}} />;
}
