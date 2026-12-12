import fs from "node:fs";
import path from "node:path";
import { OPENUI_SKILL_FILES, OPENUI_SKILL_PRESETS } from "@fuegolab/shared/openui";
import type { UiPreset } from "@fuegolab/shared/plugin";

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
/**
 * Il nome è `widget` e non `openui`: esiste anche una skill `openui` a livello utente
 * (`~/.agents/skills/openui`), che parla della libreria e del Gateway. Due skill con lo stesso
 * nome nello stesso prompt confondono il modello — misurato: leggeva l'una credendo l'altra.
 */
export const OPENUI_SKILL_DIRNAME = "widget";

export interface SeedResult {
  /** File scritti o aggiornati in questo giro. */
  written: number;
  /** File già allineati. */
  unchanged: number;
  /** Presente solo se qualcosa è andato storto: la skill non è stata scritta. */
  error?: string;
}

export function seedOpenUiSkill(
  workspaceDir: string | undefined,
  options: { preset?: UiPreset } = {},
): SeedResult {
  if (!workspaceDir) return { written: 0, unchanged: 0 };

  const preset = options.preset ?? "full";
  const piano = OPENUI_SKILL_PRESETS[preset];
  const root = path.join(workspaceDir, "skills", OPENUI_SKILL_DIRNAME);
  let written = 0;
  let unchanged = 0;

  // Solo i file del preset: le firme che l agente non deve vedere **non esistono** nel suo
  // workspace, così non può leggerle nemmeno per sbaglio. La skill però si chiama sempre
  // `SKILL.md`, che è il nome cercato da `loadSkills`.
  const daScrivere: [string, string][] = [
    ["SKILL.md", OPENUI_SKILL_FILES[piano.skill] ?? ""],
    ...piano.references.map(
      (ref: string) => [`references/${ref}`, OPENUI_SKILL_FILES[`references/${ref}`] ?? ""] as [string, string],
    ),
  ];

  try {
    const legacy = path.join(workspaceDir, "skills", "openui");
    if (fs.existsSync(legacy)) fs.rmSync(legacy, { recursive: true, force: true });

    // Cambiare preset (full → minimal) deve togliere i file di troppo, non lasciarli lì.
    const refsDir = path.join(root, "references");
    if (fs.existsSync(refsDir)) {
      const ammessi = new Set<string>(piano.references);
      for (const nome of fs.readdirSync(refsDir)) {
        if (nome.endsWith(".md") && !ammessi.has(nome)) {
          fs.rmSync(path.join(refsDir, nome), { force: true });
        }
      }
    }

    for (const [relative, content] of daScrivere) {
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
