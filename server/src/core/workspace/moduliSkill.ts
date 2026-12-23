import fs from "node:fs";
import path from "node:path";
import { SHARED_WORKSPACES_DIRNAME } from "./artefattiSkill";
import { workspacesRootDir } from "./paths";
import { seedSkillFiles, type SkillSeedResult } from "./skills";

/**
 * La skill **condivisa** dei moduli (mappa 12, ticket 228): come si chiede un dato con un
 * modulo (`propose_form` + un `Form` OpenUI), la convenzione sugli id dei campi e gli
 * esempi validati. Sta in `<DATA>/workspaces/_shared/skills/moduli/`, come `artefatti`:
 * la legge ogni workspace d'istanza, si semina una volta per server ed è idempotente.
 */
export const MODULI_SKILL_DIRNAME = "moduli";

const SKILL_ROOT = path.join(import.meta.dir, "moduli");

/** I contenuti della skill, `path relativo -> markdown`. File mancante = skill a meno. */
export function moduliSkillFiles(
  rootDir: string = SKILL_ROOT,
): Record<string, string> {
  const files: Record<string, string> = {};
  try {
    files["SKILL.md"] = fs.readFileSync(path.join(rootDir, "SKILL.md"), "utf8");
  } catch {
    // file mancante: si salta
  }
  return files;
}

/** Semina la skill `moduli` nella cartella condivisa. Idempotente, non solleva. */
export function seedModuliSkill(
  dataDir?: string,
  rootDir: string = SKILL_ROOT,
): SkillSeedResult {
  const sharedWorkspace = path.join(
    workspacesRootDir(dataDir),
    SHARED_WORKSPACES_DIRNAME,
  );
  return seedSkillFiles(sharedWorkspace, MODULI_SKILL_DIRNAME, moduliSkillFiles(rootDir));
}
