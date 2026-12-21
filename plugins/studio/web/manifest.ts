import { lazy } from "react";
import { GraduationCap } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { useInstancesQuery } from "@/core/instances/queries";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { studioCapabilities } from "../capabilities";

/**
 * Riga di stato in Home (D11, T16): numero di materie (istanze Studio) in cache.
 * Caricamento, errore o zero materie → `null`.
 */
function useStudioStatus(): string | null {
  const instancesQuery = useInstancesQuery("studio");
  if (instancesQuery.isLoading || instancesQuery.isError) return null;
  const count = instancesQuery.data?.length ?? 0;
  if (count === 0) return null;
  return count === 1
    ? t("artifactsReader.studioStatusSubjectOne")
    : t("artifactsReader.studioStatusSubjects", { count });
}

/**
 * Manifest web del plugin Studio (ticket 205).
 *
 * Un'app minimale: l'agente **Insegnante** e la sua skill. Nessun pannello
 * (`hasPanel: false`), nessuna vista di dominio: le lezioni sono artefatti e si leggono
 * nella superficie del Core; fonti e indice stanno nel workspace dell'istanza.
 * L'istanza di default è «Studio» (il «+» nel rail crea le altre materie).
 */
export const studioManifest: FrontendAppManifest = definePlugin({
  id: "studio",
  name: t("studio.appName"),
  tagline: t("studio.appTagline"),
  basePath: "/studio",
  icon: GraduationCap,
  category: "conoscenza",
  status: useStudioStatus,
  layout: "focus",
  hasPanel: false,
  frame: "core",
  defaultInstanceName: "Studio",
  agents: [
    {
      id: "insegnante",
      icon: GraduationCap,
      workspace: true,
      name: t("studio.insegnanteName"),
      description: t("studio.insegnanteDesc"),
      starters: [
        t("studio.starter1"),
        t("studio.starter2"),
        t("studio.starter3"),
      ],
    },
  ],
  capabilities: studioCapabilities,
  RootComponent: lazy(() => import("./StudioApp")),
});
