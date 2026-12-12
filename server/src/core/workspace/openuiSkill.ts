import fs from "node:fs";
import path from "node:path";
import { OPENUI_SKILL_FILES } from "@fuegolab/shared/openui";

/**
 * Scrive la skill OpenUI nel workspace dell'agente, perché il Pi SDK la scopra.
 *
 * La disclosure progressiva è del SDK: `loadSkills` legge
 * `<workspace>/skills/<nome>/SKILL.md` e mette nel system prompt **solo nome e
 * descrizione**; il corpo e le reference si leggono col tool `read`, quando servono.
 * Per questo la skill deve stare su disco e non nel prompt.
 *
 * Regole:
 * - **idempotente**: scrive solo i file il cui contenuto è cambiato, quindi un
 *   aggiornamento del pacchetto aggiorna la skill al turno successivo, senza toccare
 *   i file dell'utente (note, script, output);
 * - **solo per agenti con workspace**: senza `read` la skill non sarebbe leggibile, ed è
 *   la stessa condizione che la validazione impone alla capability `ui`;
 * - **non solleva**: se il filesystem è in sola lettura, l'agente resta senza skill e il
 *   turno non fallisce per questo.
 */
export const OPENUI_SKILL_DIRNAME = "openui";

export interface SeedResult {
  /** File scritti o aggiornati in questo giro. */
  written: number;
  /** File già allineati. */
  unchanged: number;
  /** Presente solo se qualcosa è andato storto: la skill non è stata scritta. */
  error?: string;
}

export function seedOpenUiSkill(workspaceDir: string | undefined): SeedResult {
  if (!workspaceDir) return { written: 0, unchanged: 0 };

  const root = path.join(workspaceDir, "skills", OPENUI_SKILL_DIRNAME);
  let written = 0;
  let unchanged = 0;

  try {
    for (const [relative, content] of Object.entries(OPENUI_SKILL_FILES)) {
      // Nessun percorso arbitrario: le chiavi vengono dal generatore, ma il controllo
      // evita che un artefatto malformato scriva fuori dalla cartella della skill.
      if (relative.includes("..") || path.isAbsolute(relative)) continue;

      const file = path.join(root, relative);
      if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) {
        unchanged += 1;
        continue;
      }
      // `mkdirSync(recursive)` solleva EEXIST su Bun/Windows quando il path contiene ".."
      // (bug riprodotto: la skill smetteva di aggiornarsi e restava quella vecchia).
      const dir = path.dirname(file);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, content);
      written += 1;
    }
  } catch (error) {
    return {
      written,
      unchanged,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  return { written, unchanged };
}
