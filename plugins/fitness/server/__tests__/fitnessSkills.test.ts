import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createFitnessBackendApp } from "../index";
import {
  DIETITIAN_SYSTEM_PROMPT,
  GYM_COACH_SYSTEM_PROMPT,
} from "../prompts";
import {
  NUTRIZIONE_SKILL_DIRNAME,
  NUTRIZIONE_SKILL_FILE_PATHS,
  PALESTRA_SKILL_DIRNAME,
  PALESTRA_SKILL_FILE_PATHS,
  nutrizioneSkillFiles,
  palestraSkillFiles,
} from "../skill";
import { loadAgentSkills, seedSkillFiles } from "@core/workspace/skills";

/**
 * Skill e prompt del Fitness (mappa 12, ticket 237): il metodo di ciascun agente sta in una
 * skill seminata nel workspace (letta col tool `read` quando serve), il prompt è corto —
 * ruolo, perimetro, regole inviolabili — e rimanda alla skill.
 */

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-fitness-skill-"));
  dirs.push(dir);
  return dir;
}

describe("Fitness: skill degli agenti (ticket 237)", () => {
  test("il backend dichiara le skill dei due agenti (file presenti e non vuoti)", () => {
    const app = createFitnessBackendApp({ db: undefined as never });
    const coach = app.agents["gym-coach"] as { skillSeeds?: Record<string, Record<string, string>> };
    const diet = app.agents["dietitian"] as { skillSeeds?: Record<string, Record<string, string>> };

    const palestra = coach.skillSeeds?.[PALESTRA_SKILL_DIRNAME];
    expect(palestra).toBeDefined();
    expect(Object.keys(palestra!).sort()).toEqual([...PALESTRA_SKILL_FILE_PATHS].sort());
    for (const [name, content] of Object.entries(palestra!)) {
      expect(content.length, `${name} vuoto`).toBeGreaterThan(50);
    }

    const nutrizione = diet.skillSeeds?.[NUTRIZIONE_SKILL_DIRNAME];
    expect(nutrizione).toBeDefined();
    expect(Object.keys(nutrizione!).sort()).toEqual(
      [...NUTRIZIONE_SKILL_FILE_PATHS].sort(),
    );
    for (const [name, content] of Object.entries(nutrizione!)) {
      expect(content.length, `${name} vuoto`).toBeGreaterThan(50);
    }
  });

  test("palestra: frontmatter, progressione/RPE/deload/ACWR, schede e artefatti", () => {
    const files = palestraSkillFiles();
    const skill = files["SKILL.md"]!;
    expect(skill.startsWith("---\nname: palestra\ndescription:")).toBe(true);
    expect(skill).toContain("gym_propose_template");
    expect(skill).toContain("gym_propose_exercise_tuning");
    expect(skill).toContain("deload");
    expect(skill).toContain("ACWR");
    expect(skill).toContain("artefatti");
    expect(skill).toContain("Misura VBT (AirPods)");
    expect(skill).toContain("gym_vbt_list_captures");
    expect(skill).toContain("gym_vbt_get_analysis");
    expect(skill).toContain("gym_vbt_reanalyze");
    expect(skill).toContain("Misura");
    expect(files["references/progressione.md"]).toContain("e1RM");
    expect(files["references/progressione.md"]).toContain("RIR");
    expect(files["references/progressione.md"]).toContain("Stallo");
    expect(files["references/schede.md"]).toContain("targetSets");
    expect(files["references/schede.md"]).toContain("gym_propose_template");
  });

  test("nutrizione: frontmatter, mediterranea/stagionalità/porzioni tonde/sgarri, moduli e card", () => {
    const files = nutrizioneSkillFiles();
    const skill = files["SKILL.md"]!;
    expect(skill.startsWith("---\nname: nutrizione\ndescription:")).toBe(true);
    expect(skill).toContain("mediterranea");
    expect(skill).toContain("stagionalità");
    expect(skill).toContain("porzioni tonde");
    expect(skill).toContain("sgarri");
    expect(skill).toContain("propose_form");
    expect(skill).toContain("moduli");
    expect(skill).toContain("SOLO LOCALE");
    expect(files["references/piano.md"]).toContain("redistribuisce");
    expect(files["references/piano.md"]).toContain("Esclusioni");
    expect(files["references/ricette.md"]).toContain("diet_calculate_recipe");
    expect(files["references/ricette.md"]).toContain("tonde");
  });

  test("le skill si caricano nel workspace: nome e descrizione nel prompt, corpo su disco", () => {
    const workspaceDir = tempDir();
    for (const [dirName, files] of [
      [PALESTRA_SKILL_DIRNAME, palestraSkillFiles()],
      [NUTRIZIONE_SKILL_DIRNAME, nutrizioneSkillFiles()],
    ] as const) {
      const seeded = seedSkillFiles(workspaceDir, dirName, files);
      expect(seeded.error).toBeUndefined();
    }
    const loaded = loadAgentSkills({
      workspaceDir,
      sandboxDir: path.join(tempDir(), "sandbox"),
      agentDir: path.join(tempDir(), "pi-home"),
    });
    expect(loaded.warnings).toEqual([]);
    expect(loaded.skills.map((s) => s.name).sort()).toEqual(["nutrizione", "palestra"]);
    // Divulgazione progressiva: nel prompt solo nome e descrizione, non il corpo.
    expect(loaded.prompt).toContain("palestra");
    expect(loaded.prompt).toContain("nutrizione");
    expect(loaded.prompt).not.toContain("RIR = 10 − RPE");
    expect(loaded.prompt.length).toBeLessThan(1200);
  });

  test("prompt corti: ruolo, perimetro, regole inviolabili, rimando alla skill", () => {
    for (const prompt of [GYM_COACH_SYSTEM_PROMPT, DIETITIAN_SYSTEM_PROMPT]) {
      const lines = prompt.split("\n").filter((l) => l.trim().length > 0);
      expect(lines.length).toBeLessThanOrEqual(30);
      expect(prompt).toContain("PERIMETRO");
      expect(prompt).toContain("HITL");
      expect(prompt).toContain("motore");
      expect(prompt).toContain("METODO");
      expect(prompt).toContain("ARTEFATTI");
    }

    expect(GYM_COACH_SYSTEM_PROMPT).toContain("palestra");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_set_session_estimate");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("notify_user");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_list_templates");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("Esiti delle card HITL");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("non è stato salvato");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_vbt_list_captures");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_vbt_get_analysis");
    expect(GYM_COACH_SYSTEM_PROMPT).toContain("gym_vbt_reanalyze");

    expect(DIETITIAN_SYSTEM_PROMPT).toContain("nutrizione");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("propose_form");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("diet_propose_checkin");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("senza parametro date = oggi");
    expect(DIETITIAN_SYSTEM_PROMPT).toContain("SOLO LOCALE");
  });
});
