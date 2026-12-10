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
