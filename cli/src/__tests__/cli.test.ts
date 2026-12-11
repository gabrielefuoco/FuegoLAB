import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_FUEGO_URL } from "../config";
import { runCli } from "../index";
import type { FetchLike } from "../http";

interface CapturedOutput {
  stdout: string;
  stderr: string;
  writers: {
    stdout: (text: string) => void;
    stderr: (text: string) => void;
  };
}

function capture(): CapturedOutput {
  const state = {
    stdout: "",
    stderr: "",
    writers: {
      stdout: (text: string) => {
        state.stdout += text;
      },
      stderr: (text: string) => {
        state.stderr += text;
      },
    },
  };
  return state;
}

describe("fuego CLI", () => {
  let tmpDir: string;
  let credPath: string;
  let legacyCredPath: string;
  const credEnvVars = [
    "FUEGO_CREDENTIALS_PATH",
    "FUEGO_LEGACY_CREDENTIALS_PATH",
    "POS_CREDENTIALS_PATH",
    "FUEGO_URL",
    "FUEGO_TOKEN",
    "POS_URL",
    "POS_TOKEN",
  ] as const;
  const originalEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fuego-cli-test-"));
    credPath = path.join(tmpDir, ".config", "fuegolab", "credentials.json");
    legacyCredPath = path.join(tmpDir, ".config", "pos", "credentials.json");
    for (const key of credEnvVars) {
      originalEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.FUEGO_CREDENTIALS_PATH = credPath;
    process.env.FUEGO_LEGACY_CREDENTIALS_PATH = legacyCredPath;
  });

  afterEach(() => {
    for (const key of credEnvVars) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("fuego --help e fuego <gruppo> --help escono 0 e restano entro 60 righe", async () => {
    for (const args of [
      ["--help"],
      ["auth", "--help"],
      ["gym", "--help"],
      ["diet", "--help"],
      ["books", "--help"],
    ]) {
      const out = capture();
      const code = await runCli(args, { writers: out.writers });
      expect(code).toBe(0);
      expect(out.stderr).toBe("");
      const lines = out.stdout.trimEnd().split(/\r?\n/);
      expect(lines.length).toBeLessThanOrEqual(60);
    }
  });

  test("comando o opzione inesistente esce con codice 2 e usage su stderr", async () => {
    const out1 = capture();
    const code1 = await runCli(["inesistente"], { writers: out1.writers });
    expect(code1).toBe(2);
    expect(out1.stdout).toBe("");
    expect(out1.stderr).toContain("Uso:");

    const out2 = capture();
    const code2 = await runCli(["gym", "metrics", "--flag-sconosciuto"], {
      writers: out2.writers,
    });
    expect(code2).toBe(2);
    expect(out2.stdout).toBe("");
    expect(out2.stderr).toContain("fuego gym");
  });

  test("auth login salva credenziali con URL default o override e auth logout le rimuove", async () => {
    const outLogin = capture();
    const loginCode = await runCli(
      ["auth", "login", "--token", "fuego_abc123", "--json"],
      { writers: outLogin.writers },
    );
    expect(loginCode).toBe(0);
    expect(outLogin.stderr).toBe("");
    const parsedLogin = JSON.parse(outLogin.stdout);
    expect(parsedLogin.ok).toBe(true);
    expect(parsedLogin.url).toBe(DEFAULT_FUEGO_URL);
    expect(outLogin.stdout).not.toContain("fuego_abc123");

    const saved = JSON.parse(fs.readFileSync(credPath, "utf8"));
    expect(saved).toEqual({ url: DEFAULT_FUEGO_URL, token: "fuego_abc123" });
    if (process.platform !== "win32") {
      expect(fs.statSync(credPath).mode & 0o777).toBe(0o600);
    }

    const outLogout = capture();
    const logoutCode = await runCli(["auth", "logout", "--json"], {
      writers: outLogout.writers,
    });
    expect(logoutCode).toBe(0);
    expect(JSON.parse(outLogout.stdout).removed).toBe(true);
    expect(fs.existsSync(credPath)).toBe(false);
  });

  test("auth status e gym history rispondono not implemented con exit 1 su stderr", async () => {
    for (const args of [
      ["auth", "status"],
      ["gym", "history", "--exercise", "ex-1", "--limit", "10", "--json"],
    ]) {
      const out = capture();
      const code = await runCli(args, { writers: out.writers });
      expect(code).toBe(1);
      expect(out.stdout).toBe("");
      expect(out.stderr.toLowerCase()).toContain("not implemented");
    }
  });

  test("errori HTTP 401, 403 e 429 producono i messaggi richiesti e exit 1", async () => {
    await runCli(["auth", "login", "--token", "fuego_test", "--url", "https://example.test"], {
      writers: capture().writers,
    });

    const cases: Array<{ status: number; expected: string }> = [
      { status: 401, expected: "token non valido o scaduto, esegui `fuego auth login`" },
      { status: 403, expected: "il token non ha lo scope `write`" },
      { status: 429, expected: "troppe richieste" },
    ];

    for (const c of cases) {
      const mockFetch: FetchLike = async () =>
        new Response(JSON.stringify({ code: "ERR", message: "server msg" }), {
          status: c.status,
          headers: { "content-type": "application/json" },
        });
      const out = capture();
      const code = await runCli(["books", "list", "--json"], {
        writers: out.writers,
        fetchImpl: mockFetch,
      });
      expect(code).toBe(1);
      expect(out.stdout).toBe("");
      expect(out.stderr).toContain(c.expected);
    }
  });

  test("books list, gym exercises/suggest/log-set/metrics, diet status/checkin/search/recipe calc mappano sulle rotte REST reali", async () => {
    await runCli(
      ["auth", "login", "--token", "fuego_rw_token", "--url", "https://fuego.local"],
      { writers: capture().writers },
    );

    const calls: Array<{ url: string; method: string; body?: unknown; auth?: string | null }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body, auth: headers.get("authorization") });

      if (url.includes("/api/books")) {
        return new Response(
          JSON.stringify([
            {
              id: "b1",
              externalId: null,
              isbn13: null,
              title: "Solaris",
              authors: ["Stanislaw Lem"],
              publishedYear: 1961,
              categories: [],
              description: null,
              coverUrl: null,
              status: "read",
              rating: 9,
              notes: null,
              readAt: "2026-01-01",
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
            {
              id: "b2",
              externalId: null,
              isbn13: null,
              title: "Altro",
              authors: ["Autore"],
              publishedYear: null,
              categories: [],
              description: null,
              coverUrl: null,
              status: "read",
              rating: 6,
              notes: null,
              readAt: null,
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("/api/fitness/exercises")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes("/api/fitness/suggest-load")) {
        return new Response(
          JSON.stringify({
            suggestedWeightKg: 82.5,
            lastWeightKg: 80,
            deltaKg: 2.5,
            reasons: ["RPE basso"],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/fitness/workouts/w1/sets")) {
        return new Response(
          JSON.stringify({
            set: {
              id: "s1",
              workoutExerciseId: "we1",
              setNumber: 1,
              setType: "working",
              weightKg: 100,
              reps: 8,
              rpe: 8.5,
              e1rmKg: 126.7,
              createdAt: "2026-12-09T10:00:00Z",
            },
            workoutExerciseId: "we1",
            nextSetSuggestion: null,
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/fitness/metrics")) {
        return new Response(
          JSON.stringify({ windowDays: 28, exercises: [], muscleGroups: [] }),
          { status: 200 },
        );
      }
      if (url.includes("/api/fitness/nutrition-state")) {
        return new Response(
          JSON.stringify({
            date: "2026-12-09",
            activePlan: null,
            isTrainingDay: false,
            todayTargets: null,
            todayConsumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
            todayRemaining: null,
            todayLogs: [],
            recentCheckins: [],
            weightTrend14dKg: null,
            latestWeightKg: null,
            latestBfPct: null,
            deficitWeeksEstimate: null,
            recentCheats7d: 0,
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/fitness/checkins")) {
        return new Response(
          JSON.stringify({
            id: "c1",
            date: "2026-12-09",
            weightKg: 88.6,
            bfPct: 17.5,
            waistCm: null,
            energyLevel: null,
            notes: null,
            createdAt: "2026-12-09T10:00:00Z",
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/fitness/foods")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes("/api/fitness/recipes/calculate")) {
        return new Response(
          JSON.stringify({
            ingredients: [{ foodId: "f1", name: "Ricotta", grams: 150, scalable: true }],
            macros: { totalKcal: 210, proteinG: 16, carbsG: 5, fatG: 14, fiberG: 0 },
            scaled: false,
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    };

    const recipeFile = path.join(tmpDir, "recipe.json");
    fs.writeFileSync(
      recipeFile,
      JSON.stringify({ ingredients: [{ foodId: "f1", grams: 150, scalable: true }] }),
      "utf8",
    );

    const outBooks = capture();
    expect(
      await runCli(["books", "list", "--status", "read", "--min-rating", "8", "--json"], {
        writers: outBooks.writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);
    const booksJson = JSON.parse(outBooks.stdout);
    expect(booksJson).toHaveLength(1);
    expect(booksJson[0].id).toBe("b1");

    expect(
      await runCli(["gym", "exercises", "--muscle", "chest", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(
      await runCli(["gym", "suggest", "--exercise", "ex1", "--variant", "v1", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(
      await runCli(
        [
          "gym",
          "log-set",
          "--workout",
          "w1",
          "--exercise",
          "ex1",
          "--weight",
          "100",
          "--reps",
          "8",
          "--rpe",
          "8.5",
          "--json",
        ],
        { writers: capture().writers, fetchImpl: mockFetch },
      ),
    ).toBe(0);

    expect(
      await runCli(["gym", "metrics", "--group", "chest", "--window", "28d", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(
      await runCli(["diet", "status", "--date", "today", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(
      await runCli(["diet", "checkin", "--weight", "88.6", "--bf", "17.5", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(
      await runCli(["diet", "search", "ricotta", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(
      await runCli(["diet", "recipe", "calc", "--file", recipeFile, "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);

    expect(calls[0]!.auth).toBe("Bearer fuego_rw_token");
    expect(calls[0]!.url).toBe("https://fuego.local/api/books?status=read");
    expect(calls[1]!.url).toBe("https://fuego.local/api/fitness/exercises?muscle=chest");
    expect(calls[2]!.url).toBe("https://fuego.local/api/fitness/suggest-load?exerciseId=ex1&variantId=v1");
    expect(calls[3]!.method).toBe("POST");
    expect(calls[3]!.url).toBe("https://fuego.local/api/fitness/workouts/w1/sets");
    expect(calls[3]!.body).toEqual({ exerciseId: "ex1", weightKg: 100, reps: 8, rpe: 8.5 });
    expect(calls[4]!.url).toBe("https://fuego.local/api/fitness/metrics?muscle=chest&windowDays=28");
    expect(calls[5]!.url).toBe("https://fuego.local/api/fitness/nutrition-state");
    expect(calls[6]!.method).toBe("POST");
    expect(calls[6]!.body).toEqual({ weightKg: 88.6, bfPct: 17.5 });
    expect(calls[7]!.url).toBe("https://fuego.local/api/fitness/foods?q=ricotta");
    expect(calls[8]!.url).toBe("https://fuego.local/api/fitness/recipes/calculate");
  });

  test("migrazione: legge il vecchio ~/.config/pos/credentials.json se il nuovo file manca e scrive solo il nuovo", async () => {
    fs.mkdirSync(path.dirname(legacyCredPath), { recursive: true });
    fs.writeFileSync(
      legacyCredPath,
      JSON.stringify({ url: "https://legacy.local", token: "pos_legacy_token" }),
      "utf8",
    );

    const calls: string[] = [];
    const mockFetch: FetchLike = async (input, init) => {
      const auth = new Headers(init?.headers).get("authorization");
      calls.push(`${auth}|${String(input)}`);
      return new Response(JSON.stringify([]), { status: 200 });
    };

    expect(
      await runCli(["books", "list", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);
    expect(calls).toEqual(["Bearer pos_legacy_token|https://legacy.local/api/books"]);

    expect(
      await runCli(["auth", "login", "--token", "fuego_nuovo"], {
        writers: capture().writers,
      }),
    ).toBe(0);
    expect(JSON.parse(fs.readFileSync(credPath, "utf8")).token).toBe("fuego_nuovo");
    expect(JSON.parse(fs.readFileSync(legacyCredPath, "utf8")).token).toBe("pos_legacy_token");
  });

  test("POS_TOKEN resta accettato come fallback, ma FUEGO_TOKEN vince", async () => {
    const calls: string[] = [];
    const mockFetch: FetchLike = async (_input, init) => {
      calls.push(new Headers(init?.headers).get("authorization") ?? "");
      return new Response(JSON.stringify([]), { status: 200 });
    };

    process.env.POS_TOKEN = "pos_env_token";
    expect(
      await runCli(["books", "list", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);
    expect(calls[0]).toBe("Bearer pos_env_token");

    process.env.FUEGO_TOKEN = "fuego_env_token";
    expect(
      await runCli(["books", "list", "--json"], {
        writers: capture().writers,
        fetchImpl: mockFetch,
      }),
    ).toBe(0);
    expect(calls[1]).toBe("Bearer fuego_env_token");
  });
});
