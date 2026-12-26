import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createSandboxReadTool } from "@core/attachments/readTool";
import { ensureWorkspace } from "@core/workspace/paths";
import { loadAgentSkills, seedSkillFiles } from "@core/workspace/skills";
import { createFilmBackendApp } from "../index";
import { YACA_SYSTEM_PROMPT } from "../prompt";
import {
  YACA_SKILL_DIRNAMES,
  YACA_SKILL_FILE_PATHS,
  createYacaSkillSeeds,
} from "../skills";
import { YACA_COMMANDS, createYacaCommands } from "../tools";
import { createYacaClient } from "../yacaClient";
import type { ToolContext } from "@core/registry/types";

/**
 * Test dedicati alle skill seminate (film-v10/02 + film-v11/01):
 * - le 6 skill seminate via `skillSeeds` hanno frontmatter valido, file completi e path unici;
 * - `seedSkillFiles` è idempotente;
 * - `loadAgentSkills` carica le 6 skill con divulgazione progressiva (solo nome + descrizione nel prompt);
 * - il tool `read` del Core risolve `skills/<nome>/SKILL.md`;
 * - tutti i 58 comandi di `YACA_COMMANDS` compaiono in `yaca help` e in almeno una skill o reference;
 * - `YACA_SYSTEM_PROMPT` è minimale (< 4000 caratteri), conserva gli invarianti chiave, include
 *   il trigger `cold-start` e non contiene le vecchie sezioni operative spostate nelle skill.
 */

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function parseFrontmatter(markdown: string): { name?: string; description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match) return {};
  const result: { name?: string; description?: string } = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = /^([a-z]+):\s*(.+)$/.exec(line.trim());
    if (!kv) continue;
    const key = kv[1];
    const raw = kv[2]!.trim().replace(/^"(.*)"$/, "$1");
    if (key === "name") result.name = raw;
    if (key === "description") result.description = raw;
  }
  return result;
}

function makeFakeCtx(): ToolContext {
  return {
    userId: "user-skills-test",
    instanceId: "inst-film-skills",
    chatInstanceId: "inst-film-skills",
    authorId: "user-skills-test",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-skills-test",
    turnId: "turn-skills-test",
    emitHitlProposed: () => {},
  };
}

describe("film v10/02 + v11/01 — skill seminate dell'agente YACA", () => {
  test("createFilmBackendApp registra skillSeeds con le 6 chiavi e prompt corto", () => {
    const app = createFilmBackendApp({ db: undefined as never });
    const yacaAgent = app.agents.yaca as {
      systemPrompt: string;
      toolbox?: { skills?: string };
      skillSeeds?: Record<string, Record<string, string>>;
    };

    expect(yacaAgent).toBeDefined();
    expect(yacaAgent.toolbox?.skills).toBe("readonly");
    expect(yacaAgent.systemPrompt).toBe(YACA_SYSTEM_PROMPT);
    expect(yacaAgent.systemPrompt.length).toBeLessThan(4000);
    expect(yacaAgent.skillSeeds).toBeDefined();
    expect(Object.keys(yacaAgent.skillSeeds!).sort()).toEqual(
      [...YACA_SKILL_DIRNAMES].sort(),
    );

    for (const dirName of YACA_SKILL_DIRNAMES) {
      const files = yacaAgent.skillSeeds![dirName]!;
      expect(Object.keys(files).sort()).toEqual(
        [...YACA_SKILL_FILE_PATHS[dirName]].sort(),
      );
      for (const [relPath, content] of Object.entries(files)) {
        expect(content.trim().length, `${dirName}/${relPath} vuoto`).toBeGreaterThan(100);
      }
    }
  });

  test("ogni skill ha frontmatter valido (name + description non vuota) e directory uniche", () => {
    const seeds = createYacaSkillSeeds();
    const seenNames = new Set<string>();

    expect(new Set(YACA_SKILL_DIRNAMES).size).toBe(6);
    for (const dirName of YACA_SKILL_DIRNAMES) {
      const skillMd = seeds[dirName]?.["SKILL.md"];
      expect(skillMd, `${dirName}/SKILL.md mancante`).toBeDefined();
      const fm = parseFrontmatter(skillMd!);
      expect(fm.name).toBe(dirName);
      expect(seenNames.has(fm.name!)).toBe(false);
      seenNames.add(fm.name!);
      expect(fm.description).toBeTruthy();
      expect(fm.description!.length).toBeGreaterThan(30);
    }
  });

  test("seedSkillFiles è idempotente, loadAgentSkills scopre le 6 skill e read risolve skills/<nome>/SKILL.md", async () => {
    const dataDir = makeTempDir("pos-film-skills-data-");
    const workspaceDir = ensureWorkspace("inst-film-skills", dataDir);
    const seeds = createYacaSkillSeeds();

    // Primo giro: scrive tutti i file.
    for (const [dirName, files] of Object.entries(seeds)) {
      const first = seedSkillFiles(workspaceDir, dirName, files);
      expect(first.error).toBeUndefined();
      expect(first.written).toBe(Object.keys(files).length);
      expect(first.unchanged).toBe(0);
    }

    // Secondo giro: idempotente, zero riscritture.
    for (const [dirName, files] of Object.entries(seeds)) {
      const second = seedSkillFiles(workspaceDir, dirName, files);
      expect(second.error).toBeUndefined();
      expect(second.written).toBe(0);
      expect(second.unchanged).toBe(Object.keys(files).length);
    }

    // Loader del Core: scopre tutte e 6 le skill senza warning e con divulgazione progressiva.
    const loaded = loadAgentSkills({
      workspaceDir,
      sandboxDir: path.join(dataDir, "sandbox"),
      agentDir: path.join(dataDir, "pi-home"),
    });
    expect(loaded.warnings).toEqual([]);
    expect(loaded.skills.map((s) => s.name).sort()).toEqual(
      [...YACA_SKILL_DIRNAMES].sort(),
    );
    for (const dirName of YACA_SKILL_DIRNAMES) {
      expect(loaded.prompt).toContain(dirName);
    }
    // Il corpo operativo non deve finire nel blocco descrittivo di discovery.
    expect(loaded.prompt).not.toContain("409 addon_collezione_sospetta");
    expect(loaded.prompt).not.toContain("righeModificateDalDelta");

    // `read` del Core risolve tutti i path relativi `skills/<nome>/SKILL.md`.
    const [readTool] = createSandboxReadTool({
      sandboxDir: path.join(dataDir, "sandbox"),
      userId: "user-skills-test",
      workspaceDir,
    });
    const execute = readTool!.execute as unknown as (
      id: string,
      input: { path: string },
      signal?: unknown,
      onUpdate?: unknown,
      ctx?: unknown,
    ) => Promise<{ content: Array<{ type?: string; text?: string }> }>;

    for (const dirName of YACA_SKILL_DIRNAMES) {
      const res = await execute(
        `tc-read-${dirName}`,
        { path: `skills/${dirName}/SKILL.md` },
        undefined,
        undefined,
        {} as never,
      );
      const text = res.content.find((b) => typeof b.text === "string")?.text ?? "";
      expect(text).toContain(`name: ${dirName}`);
      expect(text.length).toBeGreaterThan(200);
    }
  });

  test("tutti i 58 comandi di YACA_COMMANDS compaiono in `yaca help` e in almeno una skill o reference", async () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok-test",
    });
    const commands = createYacaCommands(makeFakeCtx(), { yaca });
    expect(commands.length).toBe(58);
    expect(YACA_COMMANDS.length).toBe(58);

    const { createYacaCliTool } = await import("../yacaCli");
    const cliTool = createYacaCliTool(commands);
    const helpRaw = await cliTool.execute(
      "tc-help",
      { command: "help" },
      undefined,
      undefined,
      {} as never,
    );
    const helpText = (helpRaw.content[0] as { type: "text"; text: string }).text;

    const allSkillText = Object.values(createYacaSkillSeeds())
      .flatMap((files) => Object.values(files))
      .join("\n\n");

    const missingInHelp: string[] = [];
    const missingInSkills: string[] = [];
    for (const cmdName of YACA_COMMANDS) {
      if (!helpText.includes(`${cmdName}:`)) missingInHelp.push(cmdName);
      if (!allSkillText.includes(cmdName)) missingInSkills.push(cmdName);
    }

    expect(missingInHelp).toEqual([]);
    expect(missingInSkills).toEqual([]);
  });
});

describe("film v10/02 + v11/01 — prompt minimale YACA_SYSTEM_PROMPT", () => {
  test("resta sotto i 4000 caratteri, include il trigger cold-start e mantiene gli invarianti chiave", () => {
    expect(YACA_SYSTEM_PROMPT.length).toBeLessThan(4000);
    expect(YACA_SYSTEM_PROMPT.length).toBeLessThanOrEqual(3600);

    // Identità e ambito
    expect(YACA_SYSTEM_PROMPT).toMatch(/Sei YACA/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/profilo attivo/i);
    expect(YACA_SYSTEM_PROMPT).toContain("profileId");

    // Azioni dirette vs iniziative spontanee + HITL unica
    expect(YACA_SYSTEM_PROMPT).toMatch(/richiesta esplicita/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/iniziative spontanee/i);
    expect(YACA_SYSTEM_PROMPT).toContain("proponi_voti");
    expect(YACA_SYSTEM_PROMPT).toContain("film.voti");
    expect(YACA_SYSTEM_PROMPT).toMatch(/non bloccare/i);

    // Medium esplicito
    expect(YACA_SYSTEM_PROMPT).toMatch(/medium esplicito/i);
    expect(YACA_SYSTEM_PROMPT).toContain("movie:<id>");
    expect(YACA_SYSTEM_PROMPT).toContain("tv:<id>");
    expect(YACA_SYSTEM_PROMPT).toContain("medium_ambiguo");

    // Anti-invenzione, prosa naturale, errori e sicurezza
    expect(YACA_SYSTEM_PROMPT).toMatch(/Non inventare mai/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/nomi interni dei comandi/i);
    expect(YACA_SYSTEM_PROMPT).toContain('status: "error"');
    expect(YACA_SYSTEM_PROMPT).toMatch(/password|token/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/terminale/i);

    // Documenti progressive disclosure e skill
    expect(YACA_SYSTEM_PROMPT).toContain("stato.documenti");
    expect(YACA_SYSTEM_PROMPT).toContain("persone/<slug>/");
    expect(YACA_SYSTEM_PROMPT).toContain("skills/artefatti/SKILL.md");
    expect(YACA_SYSTEM_PROMPT).toContain("save_artifact");
    expect(YACA_SYSTEM_PROMPT).toContain("read skills/<nome>/SKILL.md");
    expect(YACA_SYSTEM_PROMPT).toContain("stato.coldStart");
    expect(YACA_SYSTEM_PROMPT).toContain("profiloVuoto");
    expect(YACA_SYSTEM_PROMPT).toContain("documentiMancanti");
    expect(YACA_SYSTEM_PROMPT).toContain("skills/cold-start/SKILL.md");
    expect(YACA_SYSTEM_PROMPT).toContain("yaca help");
    for (const dirName of YACA_SKILL_DIRNAMES) {
      expect(YACA_SYSTEM_PROMPT).toContain(dirName);
    }

    // Blocco OpenUI generato da capabilities
    expect(YACA_SYSTEM_PROMPT).toContain('Query("scheda"');
    expect(YACA_SYSTEM_PROMPT).toContain('Query("riga"');
    expect(YACA_SYSTEM_PROMPT).toMatch(/\*\*due\*\* argomenti/i);
    expect(YACA_SYSTEM_PROMPT).toContain("Mutation");
    expect(YACA_SYSTEM_PROMPT).toMatch(/nessun bottone trailer/i);
  });

  test("non contiene più le vecchie sezioni operative spostate nelle skill", () => {
    expect(YACA_SYSTEM_PROMPT).not.toContain("Tool di lettura:");
    expect(YACA_SYSTEM_PROMPT).not.toContain("Procedura di cura e limiti:");
    expect(YACA_SYSTEM_PROMPT).not.toContain("Addon Stremio (YACA, gestione, snapshot e ripristino):");
    expect(YACA_SYSTEM_PROMPT).not.toContain("DOCUMENTI (memoria fra una chat e l'altra):");
    expect(YACA_SYSTEM_PROMPT).not.toContain("Cataloghi (Esplora) e libreria (watchlist):");
    expect(YACA_SYSTEM_PROMPT).not.toContain("409 addon_collezione_sospetta");
    expect(YACA_SYSTEM_PROMPT).not.toContain("righeModificateDalDelta");
    expect(YACA_SYSTEM_PROMPT).not.toContain("override_item_libreria");
    expect(YACA_SYSTEM_PROMPT).not.toContain("gestisci_addon_stremio");
    expect(YACA_SYSTEM_PROMPT).not.toContain("Datastore");
  });
});
