import { t } from "@/core/i18n/strings.it";
import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { FilmPanel } from "./FilmPanel";
import { filmHitlRenderers } from "./hitl/filmHitlRenderers";
import { filmManifest } from "./manifest";

/**
 * Cornice dell'app YACA (`film`): riusa `AppWorkspace` del Core con il pannello
 * condiviso (onboarding Stremio, stato collegamento e profili-persona).
 */
export default function FilmApp() {
  return (
    <AppWorkspace
      manifest={filmManifest}
      hitlRenderers={filmHitlRenderers}
      panel={{
        label: t("film.panelLabel"),
        content: <FilmPanel />,
      }}
    />
  );
}
