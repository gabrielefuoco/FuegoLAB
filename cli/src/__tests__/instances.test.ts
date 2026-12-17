import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { FetchLike } from "../http";
import { runCli } from "../index";

/**
 * CLI e istanze (ticket 210): `--instance <nome|id>` sui comandi che toccano i dati,
 * `fuego instances`, errori chiari per nome sconosciuto/ambiguo/non membro.
 *
 * Il server è finto: qui si verifica il contratto della CLI (risoluzione nome → id con
 * `GET /api/v1/instances?app=`, e `?instance=<id>` sulle rotte dei dati). Le rotte vere
 * sono coperte dai test del server; l'integrazione in processo sta in
 * `server/src/core/instances/__tests__/cliInstances.test.ts`.
 */

const ENV_KEYS = ["FUEGO_TOKEN", "FUEGO_URL", "FUEGO_CREDENTIALS_PATH"] as const;
const original: Record<string, string | undefined> = {};

function capture() {
  const state = { stdout: "", stderr: "" };
  return {
    state,
    writers: {
      stdout: (text: string) => {
        state.stdout += text;
      },
      stderr: (text: string) => {
        state.stderr += text;
      },
    },
  };
}

const INSTANCES = [
  {
    id: "inst-books-a",
    appId: "books",
    name: "La mia libreria",
    role: "owner",
    agents: [],
    createdAt: "2026-12-01T10:00:00.000Z",
  },
  {
    id: "inst-books-b",
    appId: "books",
    name: "Vacanze",
    role: "member",
    agents: [],
    createdAt: "2026-12-02T10:00:00.000Z",
  },
  {
    id: "inst-books-c",
    appId: "books",
    name: "Doppia",
    role: "owner",
    agents: [],
    createdAt: "2026-12-03T10:00:00.000Z",
  },
  {
    id: "inst-books-d",
    appId: "books",
    name: "Doppia",
    role: "owner",
    agents: [],
    createdAt: "2026-12-04T10:00:00.000Z",
  },
  {
    id: "inst-fit-a",
    appId: "fitness",
    name: "Palestra",
    role: "owner",
    agents: [],
    createdAt: "2026-12-01T10:00:00.000Z",
  },
  {
    id: "inst-fit-b",
    appId: "fitness",
    name: "Palestra 2",
    role: "owner",
    agents: [],
    createdAt: "2026-12-02T10:00:00.000Z",
  },
];

interface Call {
  method: string;
  url: URL;
  body?: unknown;
}

function mockServer() {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({
      method,
      url,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });

    if (url.pathname === "/api/v1/instances") {
      const app = url.searchParams.get("app");
      return new Response(
        JSON.stringify({
          instances: app
            ? INSTANCES.filter((instance) => instance.appId === app)
            : INSTANCES,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.pathname === "/api/books") {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.pathname === "/api/fitness/metrics") {
      return new Response(
        JSON.stringify({ windowDays: 28, exercises: [], muscleGroups: [] }),
        { status: 200 },
      );
    }
    if (url.pathname.startsWith("/api/v1/agents/")) {
      return new Response(
        JSON.stringify({ messageId: "m-1", deliveryId: "d-1" }),
        { status: 202 },
      );
    }
    return new Response(JSON.stringify({ code: "NOT_FOUND", message: "no" }), {
      status: 404,
    });
  };
  return { calls, fetchImpl };
}

beforeEach(() => {
  for (const key of ENV_KEYS) original[key] = process.env[key];
  process.env.FUEGO_TOKEN = "fuego_test_token";
  process.env.FUEGO_URL = "https://fuego.test";
  delete process.env.FUEGO_CREDENTIALS_PATH;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

describe("fuego — --instance e fuego instances (ticket 210)", () => {
  test("senza --instance non chiama /instances e non aggiunge ?instance=", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(["books", "list", "--json"], {
      writers: out.writers,
      fetchImpl,
    });
    expect(code).toBe(0);
    expect(calls.map((c) => c.url.toString())).toEqual(["https://fuego.test/api/books"]);
  });

  test("--instance <nome> risolve il nome in id fra le istanze dell'app e lo passa alla rotta", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      ["books", "list", "--instance", "Vacanze", "--json"],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(0);
    expect(calls.map((c) => `${c.method} ${c.url.toString()}`)).toEqual([
      "GET https://fuego.test/api/v1/instances?app=books",
      "GET https://fuego.test/api/books?instance=inst-books-b",
    ]);
  });

  test("--instance <id> accetta l'id (anche di un'istanza condivisa dove si è membri)", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      ["books", "list", "--instance", "inst-books-b", "--json"],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(0);
    expect(calls[1]!.url.searchParams.get("instance")).toBe("inst-books-b");
  });

  test("--instance su fitness interroga le istanze dell'app fitness", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      [
        "gym",
        "metrics",
        "--instance",
        "Palestra 2",
        "--group",
        "chest",
        "--json",
      ],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(0);
    expect(calls[0]!.url.toString()).toBe(
      "https://fuego.test/api/v1/instances?app=fitness",
    );
    expect(calls[1]!.url.pathname).toBe("/api/fitness/metrics");
    expect(calls[1]!.url.searchParams.get("instance")).toBe("inst-fit-b");
    expect(calls[1]!.url.searchParams.get("muscle")).toBe("chest");
  });

  test("nome sconosciuto (o non membro) → exit 1, messaggio chiaro, nessuna chiamata ai dati", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      ["books", "list", "--instance", "Di un altro", "--json"],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(1);
    expect(out.state.stdout).toBe("");
    expect(out.state.stderr).toContain("non trovata");
    expect(out.state.stderr).toContain("non sei membro");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.pathname).toBe("/api/v1/instances");
  });

  test("nome ambiguo → exit 1 e chiede l'id", async () => {
    const { fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      ["books", "list", "--instance", "Doppia"],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(1);
    expect(out.state.stderr).toContain("ambiguo");
    expect(out.state.stderr).toContain("inst-books-c");
    expect(out.state.stderr).toContain("inst-books-d");
  });

  test("--instance vuoto → exit 2 (uso sbagliato) senza rete", async () => {
    let called = 0;
    const fetchImpl: FetchLike = async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    };
    const out = capture();
    const code = await runCli(["books", "list", "--instance", "  "], {
      writers: out.writers,
      fetchImpl,
    });
    expect(code).toBe(2);
    expect(out.state.stderr).toContain("--instance");
    expect(called).toBe(0);
  });

  test("fuego instances elenca le proprie istanze (umano e --json, con filtro --app)", async () => {
    const { calls, fetchImpl } = mockServer();
    const outJson = capture();
    expect(
      await runCli(["instances", "--json"], {
        writers: outJson.writers,
        fetchImpl,
      }),
    ).toBe(0);
    const parsed = JSON.parse(outJson.state.stdout) as Array<{
      id: string;
      role: string;
    }>;
    expect(parsed.map((instance) => instance.id)).toContain("inst-books-b");
    expect(parsed.find((instance) => instance.id === "inst-books-b")?.role).toBe(
      "member",
    );
    expect(calls[0]!.url.toString()).toBe("https://fuego.test/api/v1/instances");

    const outHuman = capture();
    expect(
      await runCli(["instances", "--app", "fitness"], {
        writers: outHuman.writers,
        fetchImpl,
      }),
    ).toBe(0);
    expect(outHuman.state.stdout).toContain("inst-fit-b");
    expect(outHuman.state.stdout).toContain("[fitness] Palestra 2 (owner)");
    expect(outHuman.state.stdout).not.toContain("inst-books-a");
    expect(calls[1]!.url.toString()).toBe(
      "https://fuego.test/api/v1/instances?app=fitness",
    );
  });

  test("fuego agent run --instance <nome> risolve e invia l'istanza alla porta AUTOMATION", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      [
        "agent",
        "run",
        "fitness/gym-coach",
        "che ne pensi?",
        "--instance",
        "Palestra 2",
        "--json",
      ],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(0);
    expect(calls.map((c) => `${c.method} ${c.url.toString()}`)).toEqual([
      "GET https://fuego.test/api/v1/instances?app=fitness",
      "POST https://fuego.test/api/v1/agents/fitness/gym-coach/messages?instance=inst-fit-b",
    ]);
    expect(calls[1]!.body).toEqual({ content: "che ne pensi?" });
    expect(JSON.parse(out.state.stdout)).toMatchObject({
      ok: true,
      messageId: "m-1",
      deliveryId: "d-1",
    });
  });

  test("fuego agent run --instance sconosciuto → exit 1 con un solo oggetto JSON", async () => {
    const { calls, fetchImpl } = mockServer();
    const out = capture();
    const code = await runCli(
      [
        "agent",
        "run",
        "fitness/gym-coach",
        "ciao",
        "--instance",
        "Inesistente",
        "--json",
      ],
      { writers: out.writers, fetchImpl },
    );
    expect(code).toBe(1);
    expect(calls).toHaveLength(1);
    const body = JSON.parse(out.state.stdout) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("INSTANCE_NOT_FOUND");
    expect(body.error.message).toContain("non trovata");
  });
});
