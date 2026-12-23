import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sharedSkillsDir } from "../artefattiSkill";
import { MODULI_SKILL_DIRNAME, moduliSkillFiles, seedModuliSkill } from "../moduliSkill";
import { ensureWorkspace } from "../paths";
import { loadAgentSkills, skillsDirsFor } from "../skills";

const dirs: string[] = [];

function tempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-moduli-skill-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("skill condivisa moduli (ticket 228)", () => {
  test("si semina in <DATA>/workspaces/_shared/skills/moduli, con frontmatter ed esempi", () => {
    const dataDir = tempDataDir();
    const result = seedModuliSkill(dataDir);

    expect(result.error).toBeUndefined();
    expect(result.written).toBe(1);
    expect(Object.keys(moduliSkillFiles())).toEqual(["SKILL.md"]);

    const file = path.join(sharedSkillsDir(dataDir), MODULI_SKILL_DIRNAME, "SKILL.md");
    const content = fs.readFileSync(file, "utf8");
    // Il frontmatter è ciò che il Pi SDK legge: nome unico e descrizione che dice quando serve.
    expect(content.startsWith("---\nname: moduli\ndescription:")).toBe(true);
    expect(content).toContain("propose_form");
    expect(content).toContain("Form(");
    expect(content).toContain("FormControl(");
    // Gli esempi validati (profilo, check-in, scelta).
    expect(content).toContain("Questionario profilo");
    expect(content).toContain("Check-in del corpo");
    expect(content).toContain("Scelta da un elenco");
  });

  test("è idempotente", () => {
    const dataDir = tempDataDir();
    seedModuliSkill(dataDir);
    expect(seedModuliSkill(dataDir)).toEqual({ written: 0, unchanged: 1 });
  });

  test("è letta da un workspace d'istanza: nome e descrizione nel prompt, corpo su disco", () => {
    const dataDir = tempDataDir();
    seedModuliSkill(dataDir);
    const workspaceDir = ensureWorkspace("inst-fitness-a", dataDir);

    expect(skillsDirsFor(workspaceDir)).toContain(sharedSkillsDir(dataDir));
    const loaded = loadAgentSkills({
      workspaceDir,
      sandboxDir: path.join(dataDir, "sandbox"),
      agentDir: path.join(dataDir, "pi-home"),
    });

    expect(loaded.warnings).toEqual([]);
    const skill = loaded.skills.find((entry) => entry.name === "moduli");
    expect(skill).toBeDefined();
    expect(skill?.description).toContain("modulo");
    expect(loaded.prompt).toContain("moduli");
    // Disclosure progressiva: il corpo si legge col tool `read` dal file su disco.
    expect(loaded.prompt).not.toContain("Esempi validati");
    expect(fs.readFileSync(skill!.filePath, "utf8")).toContain("Esempi validati");
  });
});
