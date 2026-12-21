import { lazy } from "react";
import { StickyNote } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { notesCapabilities } from "../capabilities";

/** Manifest web del plugin di prova (gate "quarta app", ticket 133). */
export const notesManifest: FrontendAppManifest = definePlugin({
  id: "notes",
  name: "Note",
  tagline: "Appunti rapidi e bozze",
  basePath: "/notes",
  icon: StickyNote,
  category: "strumenti",
  layout: "focus",
  hasPanel: false,
  frame: "core",
  capabilities: notesCapabilities,
  agents: [
    {
      id: "scribe",
      name: "Scriba",
      description: "Tiene in ordine le note dell'utente",
    },
  ],
  RootComponent: lazy(() => import("./NotesApp")),
});

export default notesManifest;
