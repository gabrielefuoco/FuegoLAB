import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { FilmPanel } from "./FilmPanel";
import { filmManifest } from "./manifest";
import { FILM_STRINGS } from "./strings";

/**
 * Cornice dell'app YACA (`film`): riusa `AppWorkspace` del Core con il pannello
 * condiviso (onboarding Stremio, stato collegamento e profili-persona).
 */
export default function FilmApp() {
  return (
    <AppWorkspace
      manifest={filmManifest}
      hitlRenderers={{}}
      panel={{
        label: FILM_STRINGS.panelLabel,
        content: <FilmPanel />,
      }}
    />
  );
}
