import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { filesManifest } from "./manifest";

/**
 * Il guscio dell'app File: chat e, nella pillola, il **pannello** dell'agente `file-editor`
 * (ticket 208) con i file del workspace dell'istanza attiva (`FilesPanel`, dichiarato nel
 * manifest).
 */
export default function FilesApp() {
  return <AppWorkspace manifest={filesManifest} hitlRenderers={{}} />;
}
