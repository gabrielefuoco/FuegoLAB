import fs from "node:fs";
import path from "node:path";
import {
  formatSkillsForPrompt,
  loadSkills,
  type Skill,
} from "@earendil-works/pi-coding-agent";

/**
 * Le skill di un agente: procedure che il modello **scopre** (nome + descrizione) e legge
 * solo quando servono. La disclosure progressiva è del SDK; qui decidiamo solo da dove
 * leggere e come comporre il prompt.
 *
 * Cartella: `<workspace>/skills/<nome>/SKILL.md`, più eventuali skill condivise in
 * `<workspace>/../_shared/skills` (se esistono).
 */
export const SKILLS_SUBDIR = "skills";

export interface AgentSkills {
  skills: Skill[];
  /** Blocco da accodare al system prompt: vuoto se non ci sono skill. */
  prompt: string;
  warnings: string[];
}

export interface SkillSeedResult {
  /** File scritti o aggiornati in questo giro. */
  written: number;
  /** File già allineati. */
  unchanged: number;
  /** Presente solo se qualcosa è andato storto: la skill non è stata scritta. */
  error?: string;
}

const SKILL_DIRNAME = /^[a-z0-9][a-z0-9-]*$/i;

/**
 * Semina nel workspace una skill **spedita dal plugin** (ticket 185): `<workspace>/skills/<dirName>/...`.
 *
 * È lo stesso patto della skill OpenUI: la disclosure progressiva è del Pi SDK, che dal
 * `SKILL.md` mette nel prompt solo nome e descrizione; il corpo e le `references/` si leggono
 * col tool `read` quando servono. Per questo i file stanno su disco.
 *
 * Idempotente: scrive solo i file il cui contenuto è cambiato (un aggiornamento del plugin
 * aggiorna la skill al turno successivo). Non solleva: un filesystem in sola lettura lascia
 * l'agente senza skill, non fa fallire il turno.
 */
export function seedSkillFiles(
  workspaceDir: string | undefined,
  dirName: string,
  files: Record<string, string>,
): SkillSeedResult {
  if (!workspaceDir) return { written: 0, unchanged: 0 };
  if (!SKILL_DIRNAME.test(dirName)) {
    return { written: 0, unchanged: 0, error: `nome skill non valido: "${dirName}"` };
  }

  let written = 0;
  let unchanged = 0;
  try {
    const root = path.join(workspaceDir, SKILLS_SUBDIR, dirName);
    for (const [relative, content] of Object.entries(files)) {
      const clean = relative.replace(/\\/g, "/");
      // Nessun percorso arbitrario: solo file relativi dentro la cartella della skill.
      if (
        !clean ||
        clean.startsWith("/") ||
        clean.includes("..") ||
        path.isAbsolute(clean)
      ) {
        continue;
      }
      const file = path.join(root, ...clean.split("/"));
      if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) {
        unchanged += 1;
        continue;
      }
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

export function skillsDirsFor(workspaceDir: string): string[] {
  const dirs = [path.join(workspaceDir, SKILLS_SUBDIR)];
  const shared = path.join(path.dirname(workspaceDir), "_shared", SKILLS_SUBDIR);
  if (fs.existsSync(shared)) dirs.push(shared);
  return dirs;
}

/**
 * Carica le skill dell'agente e prepara il blocco di prompt. Non lancia mai: una skill
 * rotta diventa un avviso, non un turno fallito.
 */
export function loadAgentSkills(params: {
  workspaceDir?: string;
  sandboxDir: string;
  agentDir: string;
}): AgentSkills {
  if (!params.workspaceDir) {
    return { skills: [], prompt: "", warnings: [] };
  }

  const skillPaths = skillsDirsFor(params.workspaceDir).filter((dir) =>
    fs.existsSync(dir),
  );
  if (skillPaths.length === 0) {
    return { skills: [], prompt: "", warnings: [] };
  }

  try {
    const result = loadSkills({
      cwd: params.sandboxDir,
      agentDir: params.agentDir,
      skillPaths,
      includeDefaults: false,
    });

    const warnings = result.diagnostics
      .filter((d) => d.type === "warning" || d.type === "error" || d.type === "collision")
      .map((d) => `${d.message}${d.path ? ` (${d.path})` : ""}`);

    return {
      skills: result.skills,
      prompt: formatSkillsForPrompt(result.skills, "read"),
      warnings,
    };
  } catch (error) {
    return {
      skills: [],
      prompt: "",
      warnings: [
        `Skill non caricate: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
}

/**
 * `/skill:nome [richiesta]` → id della skill e richiesta. Il corpo si legge da disco e si
 * mette davanti alla richiesta: così il modello la applica anche se non l'aveva scelta.
 */
export function parseSkillCommand(
  text: string,
): { name: string; request: string } | null {
  const match = /^\/(?:skill:)?([a-z0-9][a-z0-9-]*)\s*([\s\S]*)$/i.exec(
    text.trim(),
  );
  if (!match) return null;
  return { name: match[1], request: match[2].trim() };
}

export function skillBody(skill: Skill): string {
  try {
    const content = fs.readFileSync(skill.filePath, "utf8");
    // Il frontmatter non serve al modello: lo toglie già il SDK quando lo carica.
    return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
  } catch {
    return "";
  }
}

export function findSkill(skills: Skill[], name: string): Skill | undefined {
  return skills.find((skill) => skill.name.toLowerCase() === name.toLowerCase());
}
