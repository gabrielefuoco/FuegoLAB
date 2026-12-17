import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import { studioCapabilities } from "../capabilities";
import { INSEGNANTE_SYSTEM_PROMPT } from "./prompt";
import { STUDIO_SKILL_DIRNAME, studioSkillFiles } from "./skill";

/**
 * Plugin Studio (ticket 205): l'app minimale — **un agente e la sua skill**.
 *
 * Zero tabelle, zero rotte, zero pannello: fonti e lezioni vivono nel workspace
 * dell'istanza e le lezioni sono **artefatti** del Core. L'Insegnante non ha tool di
 * dominio: usa quelli del Core (`read`, `write`, `bash`, `save_artifact`), più la skill
 * `studio` (seminata qui) e la skill condivisa `artefatti` (seminata dal Core).
 */
const insegnanteAgent: BackendAgentDefinition = {
  id: "insegnante",
  name: "Insegnante",
  systemPrompt: INSEGNANTE_SYSTEM_PROMPT,
  thinkingLevel: "low",
  // Ha il workspace e la shell: i PDF (`read` non li interpreta) si convertono con
  // `pdftotext`/`pypdf` via `bash`; le skill restano in sola lettura.
  toolbox: { workspace: true, sandbox: true, skills: "readonly" },
  // Scrive le lezioni in `studio/<materia>/` e lì l'indice `fonti.md`; `inbox/` resta
  // dell'utente (in sola lettura di default).
  policy: { writableDirs: ["notes", "scripts", "out", "studio"] },
  // La skill dell'Insegnante (`SKILL.md` + `references/`) la semina il Core nel workspace
  // prima del loader, come la skill del Curatore del Briefing.
  skillSeeds: { [STUDIO_SKILL_DIRNAME]: studioSkillFiles() },
  createTools: () => [],
};

export const studioBackendApp: RegisteredBackendApp = defineBackendApp({
  id: "studio",
  capabilities: studioCapabilities,
  agents: { insegnante: insegnanteAgent },
  hitlHandlers: {},
  // L'istanza di default nasce al primo uso col suo nome (ticket 180/205): «Studio».
  defaultInstanceName: "Studio",
  // Nessuna rotta da montare, nessuna tabella da migrare.
});

/** Factory usata dal core (ticket 134): il plugin non ha tabelle né stato da ricevere. */
export function createStudioBackendApp(): RegisteredBackendApp {
  return studioBackendApp;
}

export default studioBackendApp;
