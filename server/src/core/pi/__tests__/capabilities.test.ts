import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { errorHandler } from "../../http/errors";
import type { BackendAgentDefinition, BackendAppDefinition } from "../../registry/types";
import { createCapabilitiesRoutes } from "../capabilitiesRoutes";
import { PiSessionHost } from "../sessionHost";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function agent(
  overrides: Partial<BackendAgentDefinition & { toolNames?: string[] }> = {},
): BackendAgentDefinition & { toolNames?: string[] } {
  return {
    id: "librarian",
    name: "Libraio",
    systemPrompt: "Sei il libraio.",
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    createTools: () => [],
    ...overrides,
  };
}

function makeApp() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-caps-"));
  const host = new PiSessionHost({
    dataDir,
    sandboxConfig: {
      url: "http://sandbox",
      token: "t",
      mode: "agent",
      bashEnabled: true,
    },
  });
  cleanups.push(() => {
    host.disposeAll();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const apps: Record<string, BackendAppDefinition> = {
    books: {
      id: "books",
      agents: { librarian: agent() },
      hitlHandlers: {},
      mountRoutes: () => {},
    },
    files: {
      id: "files",
      agents: {
        "file-editor": agent({
          id: "file-editor",
          name: "File editor",
          toolbox: { workspace: true, sandbox: true, skills: "readwrite" },
        }),
      },
      hitlHandlers: {},
      mountRoutes: () => {},
    },
    // Un'app che dichiara la superficie generata (widget): i suoi agenti possono anche
    // registrare documenti con `save_artifact` (ticket 182), come ogni agente col workspace.
    studio: {
      id: "studio",
      agents: { assistente: agent({ id: "assistente", name: "Assistente" }) },
      hitlHandlers: {},
      mountRoutes: () => {},
      capabilities: {
        tablePrefix: "studio_",
        routePrefix: "/studio",
        ui: { library: "chat" },
      },
    } as BackendAppDefinition,
  };

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route(
    "/api",
    createCapabilitiesRoutes({
      getApp: (id) => apps[id],
      sessionHost: host,
    }),
  );
  return app;
}

describe("GET /api/apps/:appId/agents/:agentId/capabilities", () => {
  test("elenca tool effettivi e aree scrivibili del Libraio", async () => {
    const res = await makeApp().request("/api/apps/books/agents/librarian/capabilities");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      agentId: string;
      workspaceEnabled: boolean;
      skillsMode: string;
      sandboxBashEnabled: boolean;
      tools: { core: string[]; web: string[]; plugin: string[]; allowed: string[] };
      writes: {
        writableDirs: string[];
        deniedWriteDirs: string[];
        maxWriteBytes: number;
        summary: string;
      };
    };

    expect(body.agentId).toBe("librarian");
    expect(body.workspaceEnabled).toBe(true);
    expect(body.skillsMode).toBe("readonly");
    expect(body.sandboxBashEnabled).toBe(false);
    expect(body.tools.core).toEqual([
      "read",
      "hitl_status",
      "hitl_wait",
      "propose_form",
      "notify_user",
      "enrich_places",
      "geocode_place",
      "google_maps_place",
            "write",
      "append_file",
      "move_file",
      "delete_file",
      "deliver_file",
      "save_artifact",
    ]);
    expect(body.tools.web).toContain("web_search");
    expect(body.tools.web).toContain("fetch_content");
    expect(body.tools.core).not.toContain("bash");
    expect(body.writes.writableDirs).toEqual(["notes", "scripts", "out"]);
    expect(body.writes.deniedWriteDirs).toContain("inbox");
    expect(body.writes.deniedWriteDirs).toContain("skills");
    expect(body.writes.maxWriteBytes).toBe(5 * 1024 * 1024);
    expect(body.writes.summary).toContain("`inbox/`");
  });

  test("il File editor ha bash e skills/ scrivibili", async () => {
    const res = await makeApp().request(
      "/api/apps/files/agents/file-editor/capabilities",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      tools: { core: string[] };
      writes: { writableDirs: string[]; deniedWriteDirs: string[] };
    };
    expect(body.tools.core).toContain("bash");
    expect(body.writes.writableDirs).toContain("skills");
    expect(body.writes.deniedWriteDirs).not.toContain("skills");
    expect(body.writes.deniedWriteDirs).toContain("inbox");
  });

  test("un agente con workspace dichiara `save_artifact` fra i tool del core", async () => {
    const res = await makeApp().request(
      "/api/apps/studio/agents/assistente/capabilities",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tools: { core: string[]; allowed: string[] } };
    expect(body.tools.core).toContain("save_artifact");
    expect(body.tools.allowed).toContain("save_artifact");
  });

  test("agente o app sconosciuti: 404", async () => {
    const app = makeApp();
    expect((await app.request("/api/apps/nope/agents/librarian/capabilities")).status).toBe(
      404,
    );
    expect((await app.request("/api/apps/books/agents/nope/capabilities")).status).toBe(
      404,
    );
  });
});
