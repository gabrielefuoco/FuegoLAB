import { lazy } from "react";
import { FilePen } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@personal-os/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";

export const filesManifest: FrontendAppManifest = definePlugin({
  id: "files",
  name: t("files.appName"),
  tagline: t("files.appTagline"),
  basePath: "/files",
  icon: FilePen,
  accent: "blue",
  layout: "focus",
  hasPanel: false,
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
    },
  ],
  RootComponent: lazy(() => import("./FilesApp")),
});
