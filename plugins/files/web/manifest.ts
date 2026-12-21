import { lazy } from "react";
import { FilePen } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { filesCapabilities } from "../capabilities";

/** Il pannello dell'agente `file-editor` (ticket 208): i file del workspace dell'istanza. */
const FilesPanel = lazy(() =>
  import("./FilesPanel").then((module) => ({ default: module.FilesPanel })),
);

export const filesManifest: FrontendAppManifest = definePlugin({
  id: "files",
  name: t("files.appName"),
  tagline: t("files.appTagline"),
  basePath: "/files",
  icon: FilePen,
  category: "strumenti",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  agents: [
    {
      id: "file-editor",
      workspace: true,
      // Ha la shell: ogni formato è trattabile (convertito, estratto, ispezionato).
      attachments: "any",
      name: t("files.editorName"),
      badgeLabel: t("files.editorBadge"),
      description: t("files.editorDesc"),
      // La pillola Chat/Pannello e `/files/a/file-editor/file`: i file dell'istanza attiva.
      panel: { label: t("files.panelLabel"), component: FilesPanel },
    },
  ],
  capabilities: filesCapabilities,
  RootComponent: lazy(() => import("./FilesApp")),
});
