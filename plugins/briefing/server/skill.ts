import fs from "node:fs";
import path from "node:path";

/**
 * La skill del Curatore (ticket 185): distillazione di `~/.agents/skills/rss-feed` a
 * divulgazione progressiva. I file stanno su disco nel plugin (`skill/`) e vengono spediti
 * al Core come `skillSeeds`, che li semina in `<workspace>/skills/briefing/` prima del
 * loader: il prompt ne vede solo nome e descrizione, il corpo e le reference si leggono
 * col tool `read` quando servono.
 */
export const BRIEFING_SKILL_DIRNAME = "briefing";

/** I file della skill, relativi alla sua cartella: `SKILL.md` più le reference. */
export const BRIEFING_SKILL_FILE_PATHS = [
  "SKILL.md",
  "references/fonti.md",
  "references/redazione.md",
  "references/approfondimenti.md",
] as const;

const SKILL_ROOT = path.join(import.meta.dir, "skill");

/**
 * I contenuti della skill, `path relativo -> markdown`. Se un file manca o non si legge,
 * resta fuori (la skill si semina a meno: l'agente non fallisce per questo) e il problema
 * lo vede il test / il warning del loader.
 */
export function briefingSkillFiles(
  rootDir: string = SKILL_ROOT,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const relative of BRIEFING_SKILL_FILE_PATHS) {
    const file = path.join(rootDir, ...relative.split("/"));
    try {
      files[relative] = fs.readFileSync(file, "utf8");
    } catch {
      // file mancante: si salta
    }
  }
  return files;
}
