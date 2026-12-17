import fs from "node:fs";
import path from "node:path";

/**
 * La skill dell'Insegnante (ticket 205), distillata da `code-teacher/AGENT.md` a
 * divulgazione progressiva. I file stanno su disco nel plugin (`skill/`) e vengono
 * spediti al Core come `skillSeeds`, che li semina in `<workspace>/skills/studio/` prima
 * del loader: il prompt ne vede solo nome e descrizione, il corpo e le reference si
 * leggono col tool `read` quando servono.
 *
 * La convenzione su cartelle, nomi, frontmatter e `save_artifact` non si copia qui: è la
 * skill condivisa `artefatti` (ticket 204), che la skill nomina soltanto.
 */
export const STUDIO_SKILL_DIRNAME = "studio";

/** I file della skill, relativi alla sua cartella: `SKILL.md` più le reference. */
export const STUDIO_SKILL_FILE_PATHS = [
  "SKILL.md",
  "references/fonti.md",
  "references/lezione.md",
  "references/esempi.md",
] as const;

const SKILL_ROOT = path.join(import.meta.dir, "skill");

/**
 * I contenuti della skill, `path relativo -> markdown`. Se un file manca o non si legge,
 * resta fuori (la skill si semina a meno: l'agente non fallisce per questo).
 */
export function studioSkillFiles(
  rootDir: string = SKILL_ROOT,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const relative of STUDIO_SKILL_FILE_PATHS) {
    const file = path.join(rootDir, ...relative.split("/"));
    try {
      files[relative] = fs.readFileSync(file, "utf8");
    } catch {
      // file mancante: si salta
    }
  }
  return files;
}
