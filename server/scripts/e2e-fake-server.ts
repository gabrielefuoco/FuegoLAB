import { Hono } from "hono";
import { createBooksBackendApp } from "../src/apps/books";
import { searchGoogleBooks } from "../src/apps/books/googleBooks";
import { createAuth, createRequireAuth } from "../src/core/auth/createAuth";
import type { AppEnv } from "../src/core/auth/types";
import { createChatRoutes } from "../src/core/chat/routes";
import { createHitlRoutes } from "../src/core/hitl";
import { errorHandler, jsonError, notFoundHandler } from "../src/core/http/errors";
import { PiSessionHost } from "../src/core/pi/sessionHost";
import { createGoogleBooksFixtureFetch } from "../src/core/testing/booksFixtures";
import { createTempTestDb, fullTestSchema } from "../src/core/testing/db";
import { createTestRegistry } from "../src/core/testing/fakeApp";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../src/core/testing/pi";

const port = Number(process.env.PORT ?? "3000");
const baseUrl = process.env.BETTER_AUTH_URL ?? `http://127.0.0.1:${port}`;
const inviteCode =
  process.env.INVITE_CODE ?? "codice-invito-almeno-12-caratteri";

const tdb = createTempTestDb({ fileBacked: true, prefix: "pos-e2e-fake-" });
const auth = createAuth({
  db: tdb.db,
  schema: fullTestSchema,
  secret:
    process.env.BETTER_AUTH_SECRET ??
    "e2e-fake-server-secret-almeno-32-byte-lungo",
  baseURL: baseUrl,
  trustedOrigins: [baseUrl],
  signupMode: "invite",
  inviteCode,
});

const fixtureFetch = createGoogleBooksFixtureFetch();
const booksApp = createBooksBackendApp({
  db: tdb.booksDb,
  coversRoot: tdb.coversRoot,
  fetchImpl: fixtureFetch,
  searchGoogleBooks: (params) =>
    searchGoogleBooks(params, {
      apiKey: "e2e-fake-google-key",
      fetchImpl: fixtureFetch,
    }),
});
const registry = createTestRegistry([booksApp]);

const sessionHost = new PiSessionHost({
  dataDir: tdb.dataDir,
  sessionFactory: async ({ allowedToolNames, customTools }) => {
    const searchTool = customTools.find((t) => t.name === "search_books");
    const proposeTool = customTools.find((t) => t.name === "propose_book_actions");

    return new FakeAgentSession({
      activeToolNames: allowedToolNames,
      turns: [
        {
          onPrompt: async ({ text, emit }) => {
            const query = text.toLowerCase().includes("calvino")
              ? "Le città invisibili"
              : "Solaris";
            let candidate = {
              externalId: "F9_zDwAAQBAJ",
              title: "Solaris",
              authors: ["Stanislaw Lem"],
              publishedYear: 2019,
              coverUrl:
                "https://books.google.com/books/content?id=F9_zDwAAQBAJ&printsec=frontcover&img=1&zoom=2",
            };

            if (searchTool) {
              emit(fakeToolExecutionStartEvent("tc-search", "search_books", { query }));
              const searchRes = await searchTool.execute(
                "tc-search",
                { query, maxResults: 3 },
                undefined,
                undefined,
                {} as any,
              );
              const parsed = JSON.parse(
                (searchRes.content[0] as { text: string }).text,
              ) as { results?: Array<typeof candidate> };
              if (parsed.results?.[0]) {
                candidate = parsed.results[0];
              }
              emit(fakeToolExecutionEndEvent("tc-search", "search_books", searchRes));
            }

            if (proposeTool) {
              emit(
                fakeToolExecutionStartEvent(
                  "tc-propose",
                  "propose_book_actions",
                  { count: 1 },
                ),
              );
              const proposeRes = await proposeTool.execute(
                "tc-propose",
                {
                  actions: [
                    {
                      mode: "add",
                      status: "read",
                      rating: 9,
                      readAt: "2026-12-08",
                      notes: "Inserito via e2e fake server",
                      metadata: candidate,
                    },
                  ],
                },
                undefined,
                undefined,
                {} as any,
              );
              emit(
                fakeToolExecutionEndEvent(
                  "tc-propose",
                  "propose_book_actions",
                  proposeRes,
                ),
              );
            }

            emit(
              fakeTextDeltaEvent(
                `Ho preparato la scheda per "${candidate.title}" da confermare.`,
              ),
            );
          },
        },
      ],
    });
  },
});

const app = new Hono<AppEnv>();
app.onError(errorHandler);
app.notFound(notFoundHandler);
app.get("/api/health", (c) => c.json({ ok: true }));
app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

const api = new Hono<AppEnv>();
api.use("*", createRequireAuth(auth));
api.route(
  "/",
  createChatRoutes({
    db: tdb.db,
    sessionHost,
    getApp: registry.getApp,
    dataDir: tdb.dataDir,
  }),
);
api.route(
  "/",
  createHitlRoutes({ database: tdb.hitlDb, getApp: registry.getApp }),
);
booksApp.mountRoutes(api);
api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
app.route("/api", api);

const server = Bun.serve({
  port,
  fetch: app.fetch,
  idleTimeout: 120,
});

console.log(`E2E_FAKE_SERVER_READY http://127.0.0.1:${server.port}`);

function shutdown() {
  server.stop(true);
  sessionHost.disposeAll();
  tdb.cleanup();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
