import fs from "node:fs";
import path from "node:path";

/**
 * Le skill del plugin Fitness (mappa 12, ticket 237): il metodo di ciascun agente, spedito
 * col plugin (`skillSeeds` in `index.ts`) e seminato in `<workspace>/skills/<nome>/` prima
 * del turno. Il loader ne mette nel prompt solo nome e descrizione; corpo e `references/`
 * si leggono col tool `read`.
 *
 * - `palestra` — il metodo del Coach: progressione (e1RM/RPE), autoregolazione, deload,
 *   stalli, ACWR, come si struttura una scheda a blocchi;
 * - `nutrizione` — il metodo del Nutrizionista: mediterranea, stagionalità, porzioni
 *   tonde, sgarri, esclusioni, composizione degli slot, stima del BF.
 *
 * I moduli (`propose_form`) sono la skill del **Core** `moduli` (ticket 228): qui si cita.
 */
export const PALESTRA_SKILL_DIRNAME = "palestra";
export const NUTRIZIONE_SKILL_DIRNAME = "nutrizione";

export const PALESTRA_SKILL_FILE_PATHS = [
  "SKILL.md",
  "references/progressione.md",
  "references/schede.md",
] as const;

export const NUTRIZIONE_SKILL_FILE_PATHS = [
  "SKILL.md",
  "references/piano.md",
  "references/ricette.md",
] as const;

const SKILL_ROOT = path.join(import.meta.dir, "skill");

function readSkillFiles(
  dirName: string,
  relativePaths: readonly string[],
): Record<string, string> {
  const files: Record<string, string> = {};
  const root = path.join(SKILL_ROOT, dirName);
  for (const relative of relativePaths) {
    try {
      files[relative] = fs.readFileSync(
        path.join(root, ...relative.split("/")),
        "utf8",
      );
    } catch {
      // file mancante: la skill si semina a meno, l'agente non fallisce per questo
    }
  }
  return files;
}

export function palestraSkillFiles(): Record<string, string> {
  return readSkillFiles(PALESTRA_SKILL_DIRNAME, PALESTRA_SKILL_FILE_PATHS);
}

export function nutrizioneSkillFiles(): Record<string, string> {
  return readSkillFiles(NUTRIZIONE_SKILL_DIRNAME, NUTRIZIONE_SKILL_FILE_PATHS);
}
