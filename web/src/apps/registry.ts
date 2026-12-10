import booksManifest from "@personal-os/plugin-books/web";
import fitnessManifest from "@personal-os/plugin-fitness/web";
import filesManifest from "@personal-os/plugin-files/web";
import type { FrontendAppManifest } from "@/core/registry/types";
import { validatePluginSet } from "@personal-os/shared/plugin-validation";

/**
 * Plugin installati. Aggiungerne uno = `bun add @personal-os/plugin-x` e una riga qui.
 * Da questo elenco si costruiscono launcher, route e tema.
 */
export const frontendApps: FrontendAppManifest[] = [
  booksManifest,
  fitnessManifest,
  filesManifest,
];

// Conformità fra plugin: id e percorsi non possono collidere. In sviluppo blocca
// subito (errore esplicito); in produzione segnala e prosegue con i plugin validi.
const problems = validatePluginSet(frontendApps);
if (problems.length > 0) {
  const message = `Plugin non conformi:\n- ${problems.join("\n- ")}`;
  if (import.meta.env.DEV) throw new Error(message);
  console.error(message);
}
