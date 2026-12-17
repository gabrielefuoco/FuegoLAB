import fs from "node:fs";
import path from "node:path";
import { workspacesRootDir } from "./paths";
import { seedSkillFiles, SKILLS_SUBDIR, type SkillSeedResult } from "./skills";

/**
 * La skill **condivisa** degli artefatti (ticket 204): la convenzione su cartelle per
 * obiettivo, prefisso d'ordine nel nome, frontmatter con le cinque proprietà standard e
 * `save_artifact`, scritta una volta sola e letta dall'agente quando serve.
 *
 * Vive in `<DATA>/workspaces/_shared/skills/artefatti/`: è la cartella condivisa che
 * `skillsDirsFor` aggiunge a **ogni** workspace d'istanza
 * (`<DATA>/workspaces/<instanceId>` → `../_shared/skills`). Il Pi SDK ne mette nel
 * system prompt solo nome e descrizione; corpo e `references/` si leggono col tool `read`.
 *
 * **Semina una volta per server**, idempotente: la chiama `createCore` all'avvio. Come la
 * skill `widget`, un aggiornamento del pacchetto aggiorna i file della skill al riavvio;
 * i file dell'utente (in `inbox/`, `notes/`, e le altre cartelle) non si toccano. La
 * cartella condivisa sta fuori dalle istanze: se si pulisce `workspaces/`, il riavvio la
 * riscrive.
 */
export const ARTEFATTI_SKILL_DIRNAME = "artefatti";

/** Nome della cartella che contiene i workspace condivisi (`workspaces/_shared`). */
export const SHARED_WORKSPACES_DIRNAME = "_shared";

/** I file della skill, relativi alla sua cartella: `SKILL.md` più le reference. */
export const ARTEFATTI_SKILL_FILE_PATHS = [
  "SKILL.md",
  "references/proprieta.md",
  "references/esempi.md",
] as const;

const SKILL_ROOT = path.join(import.meta.dir, "artefatti");

/**
 * I contenuti della skill, `path relativo -> markdown`. Se un file manca o non si legge
 * resta fuori (la skill si semina a meno: un turno non fallisce per questo).
 */
export function artefattiSkillFiles(
  rootDir: string = SKILL_ROOT,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const relative of ARTEFATTI_SKILL_FILE_PATHS) {
    const file = path.join(rootDir, ...relative.split("/"));
    try {
      files[relative] = fs.readFileSync(file, "utf8");
    } catch {
      // file mancante: si salta
    }
  }
  return files;
}

/** `<DATA>/workspaces/_shared/skills` — la cartella delle skill comuni a tutte le istanze. */
export function sharedSkillsDir(dataDir?: string): string {
  return path.join(
    workspacesRootDir(dataDir),
    SHARED_WORKSPACES_DIRNAME,
    SKILLS_SUBDIR,
  );
}

/**
 * Semina la skill `artefatti` nella cartella condivisa. Idempotente: scrive solo i file
 * il cui contenuto è cambiato. Non solleva: un filesystem in sola lettura lascia gli
 * agenti senza la skill condivisa, non fa fallire l'avvio del server.
 */
export function seedArtefattiSkill(
  dataDir?: string,
  rootDir: string = SKILL_ROOT,
): SkillSeedResult {
  const sharedWorkspace = path.join(
    workspacesRootDir(dataDir),
    SHARED_WORKSPACES_DIRNAME,
  );
  return seedSkillFiles(sharedWorkspace, ARTEFATTI_SKILL_DIRNAME, artefattiSkillFiles(rootDir));
}
