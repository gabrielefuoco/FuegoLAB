import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSandboxReadTool } from "../readTool";
import {
  ARTEFATTI_SKILL_DIRNAME,
  SHARED_WORKSPACES_DIRNAME,
  seedArtefattiSkill,
  sharedSkillsDir,
} from "../../workspace/artefattiSkill";
import { ensureWorkspace, workspacesRootDir } from "../../workspace/paths";
import { loadAgentSkills, seedSkillFiles } from "../../workspace/skills";

/**
 * Il `read` dell'agente e le skill (ticket 207): la skill condivisa `artefatti` vive in
 * `<DATA>/workspaces/_shared/skills`, **fuori** dal workspace dell'istanza, ma il prompt
 * del modello la nomina eccome (path assoluto e `skills/<nome>/SKILL.md`). Il tool deve
 * poterla leggere — altrimenti la divulgazione progressiva è una promessa vuota — e
 * insieme non deve aprire niente di ciò che sta attorno.
 */

const dirs: string[] = [];

function tempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-read-skills-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface ToolResult {
  content: Array<{ type?: string; text?: string }>;
}

async function read(
  tool: ReturnType<typeof createSandboxReadTool>[number],
  requestedPath: string,
): Promise<string> {
  const execute = tool.execute as unknown as (
    id: string,
    input: { path: string },
    signal?: unknown,
    onUpdate?: unknown,
    ctx?: unknown,
  ) => Promise<ToolResult>;
  const result = await execute(
    "tc-read",
    { path: requestedPath },
    undefined,
    undefined,
    {} as never,
  );
  return result.content.find((block) => typeof block.text === "string")?.text ?? "";
}

function setup() {
  const dataDir = tempDataDir();
  seedArtefattiSkill(dataDir);
  const workspaceDir = ensureWorkspace("inst-studio-a", dataDir);
  seedSkillFiles(workspaceDir, "studio", {
    "SKILL.md":
      "---\nname: studio\ndescription: La skill dell'Insegnante.\n---\n\n# La mia skill\n\nCORPO PRIVATO DELL'INSEGNANTE\n",
  });
  const [tool] = createSandboxReadTool({
    sandboxDir: path.join(dataDir, "sandbox"),
    userId: "user-a",
    workspaceDir,
  });
  return { dataDir, workspaceDir, tool: tool! };
}

describe("read: la skill condivisa e quella dell'Insegnante si leggono (ticket 207)", () => {
  test("l'agente legge la skill condivisa col path che il prompt gli dà (assoluto)", async () => {
    const { dataDir, workspaceDir, tool } = setup();
    const loaded = loadAgentSkills({
      workspaceDir,
      sandboxDir: path.join(dataDir, "sandbox"),
      agentDir: path.join(dataDir, "pi-home"),
    });
    // Il blocco di prompt nomina il file con il suo path assoluto: è quello che il
    // modello passerà a `read`.
    const shared = loaded.skills.find((entry) => entry.name === ARTEFATTI_SKILL_DIRNAME)!;
    expect(shared).toBeDefined();
    expect(loaded.prompt).toContain(shared.filePath);

    const text = await read(tool, shared.filePath);
    expect(text).toContain("Il giro è sempre lo stesso");
    expect(text).toContain("save_artifact");
  });

  test("`skills/<nome>/SKILL.md` vale sia per la skill privata sia per la condivisa", async () => {
    const { tool } = setup();

    const privata = await read(tool, "skills/studio/SKILL.md");
    expect(privata).toContain("CORPO PRIVATO DELL'INSEGNANTE");

    // La condivisa non sta in `<workspace>/skills`, ma in `../_shared/skills`: il
    // relativo che il prompt dell'Insegnante nomina si risolve comunque.
    const condivisa = await read(tool, "skills/artefatti/SKILL.md");
    expect(condivisa).toContain("Il giro è sempre lo stesso");

    const reference = await read(tool, "skills/artefatti/references/proprieta.md");
    expect(reference.length).toBeGreaterThan(0);
  });

  test("solo le cartelle delle skill: il resto di `_shared` e i file altrui restano fuori", async () => {
    const { dataDir, tool } = setup();
    const segretoShared = path.join(
      workspacesRootDir(dataDir),
      SHARED_WORKSPACES_DIRNAME,
      "segreto.txt",
    );
    fs.writeFileSync(segretoShared, "NON SI LEGGE", "utf8");
    const segretoPrivato = path.join(dataDir, "pi-home", "auth.json");
    fs.mkdirSync(path.dirname(segretoPrivato), { recursive: true });
    fs.writeFileSync(segretoPrivato, '{"key":"SUPER_SECRET"}', "utf8");

    await expect(read(tool, segretoShared)).rejects.toThrow(/non consentito/);
    await expect(read(tool, segretoPrivato)).rejects.toThrow(/non consentito/);
    // Anche risalendo per nome relativo.
    await expect(read(tool, "skills/../../segreto.txt")).rejects.toThrow(/non consentito/);

    // La skill condivisa resta leggibile; la cartella condivisa esiste davvero.
    expect(fs.existsSync(sharedSkillsDir(dataDir))).toBe(true);
    expect(await read(tool, "skills/artefatti/SKILL.md")).toContain("artefatti");
  });

  test("descrizione del tool: dichiara allegati, workspace e skill (relativi o assoluti)", () => {
    const { tool } = setup();
    expect(tool.description).not.toContain("Puoi leggere solo i file allegati");
    expect(tool.description).toContain("allegati");
    expect(tool.description).toContain("persone/...");
    expect(tool.description).toContain("out/...");
    expect(tool.description).toContain("skills/<nome>/SKILL.md");
    expect(tool.description).toContain("relativi o assoluti");
  });

  test("prefisso sbagliato di una skill: recupera dalla radice corretta con nota", async () => {
    const { dataDir, workspaceDir, tool } = setup();
    const expected = path.join(sharedSkillsDir(dataDir), ARTEFATTI_SKILL_DIRNAME, "SKILL.md");

    // Errore tipico: skill condivisa cercata dentro il workspace dell'istanza.
    const wrongInWorkspace = path.join(workspaceDir, "skills", ARTEFATTI_SKILL_DIRNAME, "SKILL.md");
    const recovered1 = await read(tool, wrongInWorkspace);
    expect(recovered1).toContain(wrongInWorkspace);
    expect(recovered1).toContain(expected);
    expect(recovered1).toContain("Il giro è sempre lo stesso");

    // Errore tipico con prefisso assoluto del container/altra istanza.
    const wrongAbsolute = "/app/data/workspaces/inst-film-xyz/skills/artefatti/SKILL.md";
    const recovered2 = await read(tool, wrongAbsolute);
    expect(recovered2).toContain(wrongAbsolute);
    expect(recovered2).toContain(expected);
    expect(recovered2).toContain("save_artifact");
  });

  test("skill inesistente: l'errore elenca i path reali delle skill disponibili", async () => {
    const { dataDir, workspaceDir, tool } = setup();
    const studioSkill = path.join(workspaceDir, "skills", "studio", "SKILL.md");
    const artefattiSkill = path.join(
      sharedSkillsDir(dataDir),
      ARTEFATTI_SKILL_DIRNAME,
      "SKILL.md",
    );

    await expect(read(tool, "skills/inesistente/SKILL.md")).rejects.toThrow(
      new RegExp(studioSkill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    await expect(
      read(tool, path.join(workspaceDir, "skills", "inesistente", "SKILL.md")),
    ).rejects.toThrow(new RegExp(artefattiSkill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });
});
