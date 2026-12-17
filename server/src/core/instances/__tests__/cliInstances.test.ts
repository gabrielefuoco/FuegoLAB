import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { createBooksBackendApp } from "@fuegolab/plugin-books/server";
import { books } from "@plugins/books/server/schema";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { errorHandler } from "../../http/errors";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defaultInstanceId } from "../defaults";
import { createInstanceResolver } from "../request";
import { createInstanceRoutes } from "../routes";
import { ensureDefaultInstance } from "../store";
import { runCli } from "../../../../../cli/src/index";
import type { FetchLike } from "../../../../../cli/src/http";

/**
 * CLI `fuego` contro le rotte vere (ticket 210), in processo: due istanze Libri per
 * `user-a` (default + condivisa), `user-b` membro della condivisa, `user-c` estraneo.
 *
 * - senza `--instance` la CLI legge la default dell'app;
 * - con `--instance <nome>` risolve il nome in id e legge la condivisa;
 * - il membro accede alla condivisa, l'estraneo no (errore chiaro della CLI, 404 della
 *   rotta).
 */

let dataDir: string;
let tdb: TempTestDb;
let cleanupDb: () => void;
let app: Hono<AppEnv>;
let currentUser = "user-a";
let sharedInstanceId = "";

const ENV_KEYS = ["FUEGO_TOKEN", "FUEGO_URL", "FUEGO_CREDENTIALS_PATH"] as const;
const originalEnv: Record<string, string | undefined> = {};

function fakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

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

/** Adatta la `fetch` della CLI all'app Hono in processo, iniettando l'utente corrente. */
const fetchImpl: FetchLike = async (input, init) => {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  headers.set("x-test-user", currentUser);
  return app.request(`${url.pathname}${url.search}`, {
    method: init?.method ?? "GET",
    headers,
    ...(init?.body !== undefined ? { body: init.body } : {}),
  });
};

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-cli-210-"));
  tdb = createTempTestDb();
  cleanupDb = tdb.cleanup;
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);

  const resolveInstance = createInstanceResolver(tdb.db);
  const booksApp = createBooksBackendApp({
    db: tdb.db as never,
    coversRoot: path.join(dataDir, "covers"),
    resolveInstance,
  });
  const getApp = (appId: string) => (appId === "books" ? booksApp : undefined);

  app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "user-a"));
    await next();
  });
  const api = new Hono<AppEnv>();
  api.route("/", createInstanceRoutes({ db: tdb.db, getApp }));
  booksApp.mountRoutes(api);
  app.route("/api", api);

  // Istanza di default di user-a (garantita), una condivisa con user-b, e i libri.
  ensureDefaultInstance(tdb.db, { userId: "user-a", appId: "books" });
  const created = await app.request("/api/v1/instances", {
    method: "POST",
    headers: { "x-test-user": "user-a", "content-type": "application/json" },
    body: JSON.stringify({
      appId: "books",
      name: "Club del libro",
      agentIds: ["librarian"],
    }),
  });
  expect(created.status).toBe(201);
  sharedInstanceId = ((await created.json()) as { id: string }).id;
  const added = await app.request(`/api/v1/instances/${sharedInstanceId}/members`, {
    method: "POST",
    headers: { "x-test-user": "user-a", "content-type": "application/json" },
    body: JSON.stringify({ userId: "user-b" }),
  });
  expect(added.status).toBe(201);

  const now = new Date();
  tdb.db
    .insert(books)
    .values([
      {
        id: "book-default",
        instanceId: defaultInstanceId("books", "user-a"),
        title: "Della default",
        authorsJson: JSON.stringify(["Autrice"]),
        dedupeKey: "della default|autrice",
        status: "to_read",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "book-shared",
        instanceId: sharedInstanceId,
        title: "Del club",
        authorsJson: JSON.stringify(["Autore"]),
        dedupeKey: "del club|autore",
        status: "to_read",
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  for (const key of ENV_KEYS) originalEnv[key] = process.env[key];
  process.env.FUEGO_TOKEN = "fuego_cli_token";
  process.env.FUEGO_URL = "http://127.0.0.1:3010";
  process.env.FUEGO_CREDENTIALS_PATH = path.join(dataDir, "credentials.json");
  currentUser = "user-a";
});

afterEach(() => {
  cleanupDb?.();
  fs.rmSync(dataDir, { recursive: true, force: true });
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

async function cliBooks(args: string[]): Promise<{
  code: number;
  stdout: string;
  stderr: string;
}> {
  const out = capture();
  const code = await runCli(["books", "list", ...args], {
    writers: out.writers,
    fetchImpl,
  });
  return { code, ...out.state };
}

describe("fuego CLI + rotte vere: due istanze Libri (ticket 210)", () => {
  test("senza --instance legge la default; con --instance <nome> legge la condivisa", async () => {
    const byDefault = await cliBooks(["--json"]);
    expect(byDefault.code).toBe(0);
    expect(
      (JSON.parse(byDefault.stdout) as Array<{ id: string }>).map((b) => b.id),
    ).toEqual(["book-default"]);

    const byName = await cliBooks(["--instance", "Club del libro", "--json"]);
    expect(byName.code).toBe(0);
    expect(
      (JSON.parse(byName.stdout) as Array<{ id: string }>).map((b) => b.id),
    ).toEqual(["book-shared"]);

    const byId = await cliBooks(["--instance", sharedInstanceId, "--json"]);
    expect(byId.code).toBe(0);
    expect(
      (JSON.parse(byId.stdout) as Array<{ id: string }>).map((b) => b.id),
    ).toEqual(["book-shared"]);
  });

  test("un membro accede all'istanza condivisa", async () => {
    currentUser = "user-b";
    const res = await cliBooks(["--instance", "Club del libro", "--json"]);
    expect(res.code).toBe(0);
    expect(
      (JSON.parse(res.stdout) as Array<{ id: string }>).map((b) => b.id),
    ).toEqual(["book-shared"]);
  });

  test("un estraneo non accede: la CLI non trova l'istanza e la rotta risponde 404", async () => {
    currentUser = "user-c";
    const viaCli = await cliBooks(["--instance", "Club del libro", "--json"]);
    expect(viaCli.code).toBe(1);
    expect(viaCli.stdout).toBe("");
    expect(viaCli.stderr).toContain("non trovata");
    expect(viaCli.stderr).toContain("non sei membro");

    const direct = await app.request(
      `/api/books?instance=${encodeURIComponent(sharedInstanceId)}`,
      { headers: { "x-test-user": "user-c" } },
    );
    expect(direct.status).toBe(404);
  });
});
