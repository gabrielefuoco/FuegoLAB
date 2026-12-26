import fs from "node:fs";
import path from "node:path";

/**
 * Le 6 skill seminate dal plugin `film` (v10/02 + v11/01).
 *
 * Scelta progettuale:
 * - Il system prompt (`YACA_SYSTEM_PROMPT`) resta un nucleo minimale con identità,
 *   regole non negoziabili e widget OpenUI.
 * - Tutto il sapere operativo (flussi, limiti, trappole, esempi) vive in queste skill
 *   read-only seminate in `<workspace>/skills/<nome>/` prima del loader: il modello
 *   vede nome e descrizione nel prompt e legge il corpo con `read skills/<nome>/SKILL.md`.
 * - I flag precisi e gli schemi dei 58 comandi restano generati a runtime da `yaca help`.
 */

export const CURATELA_SKILL_DIRNAME = "curatela";
export const CATALOGHI_SKILL_DIRNAME = "cataloghi";
export const LIBRERIA_STREMIO_SKILL_DIRNAME = "libreria-stremio";
export const PROFILI_VOTI_SKILL_DIRNAME = "profili-voti";
export const DOCUMENTI_ROUTINE_SKILL_DIRNAME = "documenti-routine";
export const COLD_START_SKILL_DIRNAME = "cold-start";

export const YACA_SKILL_DIRNAMES = [
  CURATELA_SKILL_DIRNAME,
  CATALOGHI_SKILL_DIRNAME,
  LIBRERIA_STREMIO_SKILL_DIRNAME,
  PROFILI_VOTI_SKILL_DIRNAME,
  DOCUMENTI_ROUTINE_SKILL_DIRNAME,
  COLD_START_SKILL_DIRNAME,
] as const;

export const YACA_SKILL_FILE_PATHS: Record<(typeof YACA_SKILL_DIRNAMES)[number], readonly string[]> = {
  [CURATELA_SKILL_DIRNAME]: ["SKILL.md", "references/operazioni-cura.md"],
  [CATALOGHI_SKILL_DIRNAME]: ["SKILL.md"],
  [LIBRERIA_STREMIO_SKILL_DIRNAME]: ["SKILL.md"],
  [PROFILI_VOTI_SKILL_DIRNAME]: ["SKILL.md", "references/scala-segnali.md"],
  [DOCUMENTI_ROUTINE_SKILL_DIRNAME]: ["SKILL.md"],
  [COLD_START_SKILL_DIRNAME]: ["SKILL.md"],
};

const SKILLS_ROOT = import.meta.dir;

function readSkillFiles(
  dirName: string,
  relativePaths: readonly string[],
): Record<string, string> {
  const files: Record<string, string> = {};
  const root = path.join(SKILLS_ROOT, dirName);
  for (const relative of relativePaths) {
    try {
      files[relative] = fs.readFileSync(
        path.join(root, ...relative.split("/")),
        "utf8",
      );
    } catch {
      // File mancante: si salta così il turno dell'agente non fallisce; i test lo rilevano.
    }
  }
  return files;
}

export function curatelaSkillFiles(): Record<string, string> {
  return readSkillFiles(CURATELA_SKILL_DIRNAME, YACA_SKILL_FILE_PATHS[CURATELA_SKILL_DIRNAME]);
}

export function cataloghiSkillFiles(): Record<string, string> {
  return readSkillFiles(CATALOGHI_SKILL_DIRNAME, YACA_SKILL_FILE_PATHS[CATALOGHI_SKILL_DIRNAME]);
}

export function libreriaStremioSkillFiles(): Record<string, string> {
  return readSkillFiles(
    LIBRERIA_STREMIO_SKILL_DIRNAME,
    YACA_SKILL_FILE_PATHS[LIBRERIA_STREMIO_SKILL_DIRNAME],
  );
}

export function profiliVotiSkillFiles(): Record<string, string> {
  return readSkillFiles(
    PROFILI_VOTI_SKILL_DIRNAME,
    YACA_SKILL_FILE_PATHS[PROFILI_VOTI_SKILL_DIRNAME],
  );
}

export function documentiRoutineSkillFiles(): Record<string, string> {
  return readSkillFiles(
    DOCUMENTI_ROUTINE_SKILL_DIRNAME,
    YACA_SKILL_FILE_PATHS[DOCUMENTI_ROUTINE_SKILL_DIRNAME],
  );
}

export function coldStartSkillFiles(): Record<string, string> {
  return readSkillFiles(
    COLD_START_SKILL_DIRNAME,
    YACA_SKILL_FILE_PATHS[COLD_START_SKILL_DIRNAME],
  );
}

export function createYacaSkillSeeds(): Record<string, Record<string, string>> {
  return {
    [CURATELA_SKILL_DIRNAME]: curatelaSkillFiles(),
    [CATALOGHI_SKILL_DIRNAME]: cataloghiSkillFiles(),
    [LIBRERIA_STREMIO_SKILL_DIRNAME]: libreriaStremioSkillFiles(),
    [PROFILI_VOTI_SKILL_DIRNAME]: profiliVotiSkillFiles(),
    [DOCUMENTI_ROUTINE_SKILL_DIRNAME]: documentiRoutineSkillFiles(),
    [COLD_START_SKILL_DIRNAME]: coldStartSkillFiles(),
  };
}
