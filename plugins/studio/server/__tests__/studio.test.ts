import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCore } from "@core/core";
import { user as userTable } from "@core/db/schema";
import { parseEnv } from "@core/env";
import { registerPluginDefaultInstances } from "@core/instances/defaults";
import { ensureDefaultInstance } from "@core/instances/store";
import { resolveAgentToolPolicy } from "@core/pi/toolPolicy";
import { createTempTestDb } from "@core/testing/db";
import { seedArtefattiSkill } from "@core/workspace/artefattiSkill";
import { ensureWorkspace } from "@core/workspace/paths";
import { loadAgentSkills, seedSkillFiles } from "@core/workspace/skills";
import { studioBackendApp, createStudioBackendApp } from "../index";
import { INSEGNANTE_SYSTEM_PROMPT } from "../prompt";
import { STUDIO_SKILL_DIRNAME, STUDIO_SKILL_FILE_PATHS, studioSkillFiles } from "../skill";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("plugin Studio: l'agente Insegnante e la sua skill (ticket 205)", () => {
  test("è minimale: zero tabelle, zero rotte, zero pannello, istanza di default «Studio»", () => {
    const declaration = studioBackendApp;
    expect(declaration.id).toBe("studio");
    expect(declaration.capabilities).toMatchObject({
      tablePrefix: "studio_",
      routePrefix: "/studio",
    });
    // Nessuna tabella e nessuna migration: il prefisso è solo riservato.
    expect(declaration.tableNames).toEqual([]);
    expect(declaration.migrationsDir).toBeUndefined();
    expect(declaration.views).toBeUndefined();
    // Nessun handler proprio: c'è solo quello dei moduli del Core (ticket 228), che vale
    // per ogni app.
    expect(Object.keys(declaration.hitlHandlers)).toEqual(["core.form"]);
    expect(declaration.defaultRoutine).toBeUndefined();
    expect(declaration.defaultInstanceName).toBe("Studio");
    expect(Object.keys(declaration.agents)).toEqual(["insegnante"]);
    expect(createStudioBackendApp()).toBe(declaration);
  });

  test("l'Insegnante ha workspace e shell (per i PDF), niente tool di dominio, skill seminata", () => {
    const insegnante = studioBackendApp.agents.insegnante!;
    expect(insegnante.id).toBe("insegnante");
    expect(insegnante.name).toBe("Insegnante");
    expect(insegnante.toolbox).toEqual({
      workspace: true,
      sandbox: true,
      skills: "readonly",
    });
    // Nessun tool di dominio: usa `read`, `write`, `bash` e `save_artifact` del Core.
    expect(insegnante.createTools({} as never)).toEqual([]);
    expect(insegnante.skillSeeds?.[STUDIO_SKILL_DIRNAME]).toBeDefined();

    const policy = resolveAgentToolPolicy({
      agent: insegnante,
      coreToolNames: ["read", "write", "bash", "save_artifact"],
      pluginToolNames: [],
    });
    // Scrive in `studio/<materia>/`; `inbox/` resta dell'utente e `skills/` in sola lettura.
    expect(policy.writableDirs).toContain("studio");
    expect(policy.deniedWriteDirs).toContain("inbox");
    expect(policy.deniedWriteDirs).toContain("skills");
    expect(policy.sandboxBashEnabled).toBe(true);
    expect(policy.allowedToolNames).toEqual(
      expect.arrayContaining(["read", "write", "bash", "save_artifact"]),
    );
  });

  test("il prompt è breve e nomina le skill; la skill sta su disco con le sue reference", () => {
    expect(INSEGNANTE_SYSTEM_PROMPT.length).toBeLessThan(1500);
    expect(INSEGNANTE_SYSTEM_PROMPT).toContain("Insegnante");
    expect(INSEGNANTE_SYSTEM_PROMPT).toContain("inbox/");
    expect(INSEGNANTE_SYSTEM_PROMPT).toContain("studio/<materia>/");
    expect(INSEGNANTE_SYSTEM_PROMPT).toContain("skills/studio/SKILL.md");
    expect(INSEGNANTE_SYSTEM_PROMPT).toContain("skills/artefatti/SKILL.md");
    // La convenzione degli artefatti non si ripete qui: la nomina soltanto.
    expect(INSEGNANTE_SYSTEM_PROMPT).not.toContain("cartella per obiettivo");

    const files = studioSkillFiles();
    expect(Object.keys(files).sort()).toEqual([...STUDIO_SKILL_FILE_PATHS].sort());
    expect(files["SKILL.md"]!.startsWith("---\nname: studio\ndescription:")).toBe(true);
    expect(files["SKILL.md"]).toContain("fonti.md");
    expect(files["SKILL.md"]).toContain("pdftotext");
    expect(files["SKILL.md"]).toContain("status: bozza");
    expect(files["SKILL.md"]).toContain("save_artifact");
    expect(files["SKILL.md"]).toContain("skills/artefatti/SKILL.md");
  });

  test("la skill si semina in <workspace>/skills/studio, è idempotente e il loader la legge", () => {
    const ws = tempDir("studio-ws-");
    const files = studioSkillFiles();

    const first = seedSkillFiles(ws, STUDIO_SKILL_DIRNAME, files);
    expect(first.error).toBeUndefined();
    expect(first.written).toBe(STUDIO_SKILL_FILE_PATHS.length);
    expect(fs.existsSync(path.join(ws, "skills", "studio", "SKILL.md"))).toBe(true);
    expect(
      fs.existsSync(path.join(ws, "skills", "studio", "references", "lezione.md")),
    ).toBe(true);

    expect(seedSkillFiles(ws, STUDIO_SKILL_DIRNAME, files)).toEqual({
      written: 0,
      unchanged: STUDIO_SKILL_FILE_PATHS.length,
    });

    const loaded = loadAgentSkills({
      workspaceDir: ws,
      sandboxDir: ws,
      agentDir: ws,
    });
    expect(loaded.warnings).toEqual([]);
    const skill = loaded.skills.find((entry) => entry.name === "studio");
    expect(skill).toBeDefined();
    expect(skill?.description).toContain("Insegnante");
    // Nel prompt solo nome e descrizione: il corpo si legge col tool `read`.
    expect(loaded.prompt).toContain("studio");
    expect(loaded.prompt).not.toContain("dalla fonte alla lezione");
    expect(loaded.prompt.length).toBeLessThan(1200);
  });

  test("insieme alla skill condivisa artefatti: l'Insegnante le vede entrambe nel prompt", () => {
    const dataDir = tempDir("studio-data-");
    seedArtefattiSkill(dataDir);
    const ws = ensureWorkspace("inst-studio-a", dataDir);
    seedSkillFiles(ws, STUDIO_SKILL_DIRNAME, studioSkillFiles());

    const loaded = loadAgentSkills({
      workspaceDir: ws,
      sandboxDir: path.join(dataDir, "sandbox"),
      agentDir: path.join(dataDir, "pi-home"),
    });
    expect(loaded.warnings).toEqual([]);
    const names = loaded.skills.map((entry) => entry.name).sort();
    expect(names).toEqual(["artefatti", "studio"]);
    expect(loaded.prompt).toContain("studio");
    expect(loaded.prompt).toContain("artefatti");
  });

  test("l'istanza di default «Studio» nasce col suo agente dalla dichiarazione del plugin", () => {
    const tdb = createTempTestDb();
    cleanups.push(tdb.cleanup);
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);

    registerPluginDefaultInstances(tdb.db, [studioBackendApp]);
    const created = ensureDefaultInstance(tdb.db, {
      userId: "user-a",
      appId: "studio",
    });
    expect(created).toMatchObject({
      id: "inst-studio-user-a",
      appId: "studio",
      name: "Studio",
    });
    // Idempotente: la seconda volta è la stessa istanza.
    expect(
      ensureDefaultInstance(tdb.db, { userId: "user-a", appId: "studio" })?.id,
    ).toBe(created!.id);
    // L'agente dell'istanza è l'Insegnante.
    const agentRows = tdb.sqlite
      .query(
        "SELECT agent_id, sort FROM instance_agents WHERE instance_id = ? ORDER BY sort",
      )
      .all(created!.id) as Array<{ agent_id: string; sort: number }>;
    expect(agentRows).toEqual([{ agent_id: "insegnante", sort: 0 }]);
  });

  test("createCore registra il default del plugin e semina la skill condivisa all'avvio", async () => {
    const dataDir = tempDir("studio-core-");
    const parsed = parseEnv({
      PORT: "3000",
      DATA_DIR: dataDir,
      DB_PATH: path.join(dataDir, "app.db"),
      PUBLIC_DIR: path.join(dataDir, "public"),
      PUID: "1000",
      PGID: "1000",
      BETTER_AUTH_URL: "http://127.0.0.1:3000",
      TRUSTED_ORIGINS: "http://127.0.0.1:3000",
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "open",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "test-key",
      GOOGLE_BOOKS_API_KEY: "test-books-key",
    });
    if (!parsed.ok) throw new Error(parsed.errors.join(" | "));

    const core = createCore({
      env: parsed.value,
      plugins: [{ declaration: studioBackendApp, create: () => studioBackendApp }],
      sandboxConfig: null,
      installAsDefault: false,
    });
    try {
      // La skill condivisa `artefatti` è seminata da `createCore` una volta per server.
      expect(
        fs.existsSync(
          path.join(
            dataDir,
            "workspaces",
            "_shared",
            "skills",
            "artefatti",
            "SKILL.md",
          ),
        ),
      ).toBe(true);

      const studioApp = core.getApp("studio");
      expect(studioApp).toBeDefined();
      expect(studioApp?.agents.insegnante).toBeDefined();
      // Il default dichiarato dal plugin è noto al core: l'istanza nasce al primo uso.
      const now = new Date();
      core.db
        .insert(userTable)
        .values({
          id: "user-a",
          name: "Alice",
          email: "alice@example.com",
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const created = ensureDefaultInstance(core.db, {
        userId: "user-a",
        appId: "studio",
      });
      expect(created).toMatchObject({
        id: "inst-studio-user-a",
        appId: "studio",
        name: "Studio",
      });
    } finally {
      await core.shutdown();
    }
  });
});
