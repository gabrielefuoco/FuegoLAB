import { Hono } from "hono";
import { createTripsBackendApp } from "@fuegolab/plugin-trips/server";
import { createAuth, createRequireAuth } from "../src/core/auth/createAuth";
import type { AppEnv } from "../src/core/auth/types";
import { createChatRoutes } from "../src/core/chat/routes";
import { runPluginMigrations } from "../src/core/db/pluginMigrations";
import { createHitlRoutes } from "../src/core/hitl";
import { errorHandler, jsonError, notFoundHandler } from "../src/core/http/errors";
import { createInstanceResolver } from "../src/core/instances";
import { createInstanceRoutes } from "../src/core/instances/routes";
import { PiSessionHost } from "../src/core/pi/sessionHost";
import { createTempTestDb, fullTestSchema } from "../src/core/testing/db";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../src/core/testing/pi";
import { createWorkspaceRoutes } from "../src/core/workspace/routes";

/**
 * Server finto per `scripts/e2e-sharing.sh` (ticket 180): la storia a due membri sullo
 * stesso viaggio, senza rete e senza chiavi LLM.
 *
 * - Auth **vera** (better-auth, signup con invito): lo script registra A, B e C come
 *   farebbe un utente.
 * - Plugin **Viaggi vero** (`@fuegolab/plugin-trips/server`) con le sue migration e lo
 *   scoped db: istanze, membri, chat dell'istanza, HITL, giorni/tappe/documenti, workspace.
 * - Il Pianificatore è un `FakeAgentSession`: al messaggio «aggiungi una tappa a Roma»
 *   chiama il tool `generate_full_itinerary` con coordinate esplicite (nessuna chiamata a
 *   Places) e lascia la proposta HITL `trips.itinerary` in attesa di conferma.
 *
 * Uso: `bun run server/scripts/e2e-sharing-fake-server.ts` (poi `bash scripts/e2e-sharing.sh`).
 */
const port = Number(process.env.PORT ?? "3000");
const baseUrl = process.env.BETTER_AUTH_URL ?? `http://127.0.0.1:${port}`;
const inviteCode =
  process.env.INVITE_CODE ?? "codice-invito-almeno-12-caratteri";

const tdb = createTempTestDb({ fileBacked: true, prefix: "pos-e2e-sharing-" });
const auth = createAuth({
  db: tdb.db,
  schema: fullTestSchema,
  secret:
    process.env.BETTER_AUTH_SECRET ??
    "e2e-sharing-server-secret-almeno-32-byte-lungo",
  baseURL: baseUrl,
  trustedOrigins: [baseUrl],
  signupMode: "invite",
  inviteCode,
});

const tripsApp = createTripsBackendApp({
  db: tdb.db as never,
  dataDir: tdb.dataDir,
  resolveInstance: createInstanceResolver(tdb.db),
  // Nessuna rete: se un tool provasse a chiamare Places/meteo/Wikipedia, fallisce qui.
  fetchImpl: async () => {
    throw new Error("rete vietata nel server finto e2e");
  },
});
runPluginMigrations(tdb.sqlite, [
  {
    id: tripsApp.id,
    tableNames: tripsApp.tableNames,
    migrationsDir: tripsApp.migrationsDir!,
  },
]);

const getApp = (appId: string) => (appId === "trips" ? tripsApp : undefined);

const sessionHost = new PiSessionHost({
  dataDir: tdb.dataDir,
  turnTimeoutMs: 30_000,
  sessionFactory: async ({ allowedToolNames, customTools }) => {
    const proposeTool = customTools.find(
      (tool) => tool.name === "generate_full_itinerary",
    );
    return new FakeAgentSession({
      activeToolNames: allowedToolNames,
      onPrompt: async ({ text, emit }) => {
        if (
          proposeTool &&
          text.toLowerCase().includes("aggiungi una tappa a roma")
        ) {
          const args = {
            itinerary: [
              {
                title: "Giorno 1",
                dateStr: "12 Agosto",
                stages: [
                  {
                    activityTitle: "Passeggiata a Roma",
                    timeSlot: "10:00",
                    locationAddress: "Roma",
                    lat: 41.9028,
                    lng: 12.4964,
                  },
                ],
              },
            ],
          };
          emit(
            fakeToolExecutionStartEvent("tc-plan", "generate_full_itinerary", args),
          );
          const result = await proposeTool.execute(
            "tc-plan",
            args,
            undefined,
            undefined,
            {} as never,
          );
          emit(
            fakeToolExecutionEndEvent("tc-plan", "generate_full_itinerary", result),
          );
          emit(
            fakeTextDeltaEvent(
              "Ho preparato la proposta: una tappa a Roma. Manca solo la conferma.",
            ),
          );
          return;
        }
        emit(fakeTextDeltaEvent(`Ricevuto: ${text}`));
      },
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
api.route("/", createInstanceRoutes({ db: tdb.db, getApp }));
api.route(
  "/",
  createChatRoutes({ db: tdb.db, sessionHost, getApp, dataDir: tdb.dataDir }),
);
api.route("/", createHitlRoutes({ database: tdb.hitlDb, getApp }));
api.route("/", createWorkspaceRoutes({ db: tdb.db, dataDir: tdb.dataDir, getApp }));
tripsApp.mountRoutes(api);
api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));
app.route("/api", api);

const server = Bun.serve({
  port,
  fetch: app.fetch,
  idleTimeout: 120,
});

console.log(`E2E_SHARING_FAKE_SERVER_READY http://127.0.0.1:${server.port}`);

function shutdown() {
  server.stop(true);
  sessionHost.disposeAll();
  tdb.cleanup();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
