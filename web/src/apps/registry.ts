import type { FrontendAppManifest } from "@/core/registry/types";
import { validatePluginSet } from "@fuegolab/shared/plugin-validation";
import { discoveredFrontendApps } from "./generated";

/**
 * Plugin installati nel browser.
 *
 * L'elenco **non** si scrive qui: viene da `generated.ts`, prodotto da
 * `scripts/gen-plugin-registry.ts` leggendo `plugins/*` (ticket 133). Aggiungere un'app
 * significa creare `plugins/<id>/`, `bun run plugins:gen`, niente modifiche al core.
 * Da questo elenco si costruiscono launcher, route e tema.
 */
export const frontendApps: FrontendAppManifest[] = [...discoveredFrontendApps];

// Conformità fra plugin: id, percorsi, tabelle e rotte non possono collidere. In sviluppo
// blocca subito (errore esplicito); in produzione segnala e prosegue con i plugin validi.
const problems = validatePluginSet(frontendApps);
if (problems.length > 0) {
  const message = `Plugin non conformi:\n- ${problems.join("\n- ")}`;
  if (import.meta.env.DEV) throw new Error(message);
  console.error(message);
}
