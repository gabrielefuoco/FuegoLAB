/**
 * Controllo runtime del gate `instance` (ticket 180): viene copiato in
 * `scripts/__gate_instance_check.ts` sulla **copia temporanea** del repo e lanciato con
 * `bun run`. Non fa parte della suite normale.
 *
 * Prova, con il plugin `journal` scoperto dal **registry generato** e i pezzi veri del Core:
 *
 * 1. il plugin dichiara la sua istanza di default e il Core la registra
 *    (`defaultInstanceName` → `registerPluginDefaultInstances`, come fa `createCore`);
 * 2. al primo uso (rotta senza `?instance=`) l'istanza nasce da sola, col nome dichiarato
 *    e con gli agenti del plugin: `GET /api/v1/instances?app=journal` la mostra;
 * 3. i dati sono scoped su `instanceId`: A aggiunge B, B vede le voci di A passando
 *    `?instance=<id>`, e la sua istanza di default resta vuota;
 * 4. C non vede nulla e, indovinando l'id, riceve 404.
 */
import { runPluginMigrations } from "../server/src/core/db/pluginMigrations";
import {
  defaultInstanceForApp,
  registerPluginDefaultInstances,
} from "../server/src/core/instances/defaults";
import { createInstanceRoutes } from "../server/src/core/instances/routes";
import { createBackendRegistry } from "../server/src/core/registry/defineBackendApp";
import { backendPluginSources } from "../server/src/core/registry/generated";
import { createScopedApp } from "../server/src/core/registry/scope";
import { createTempTestDb } from "../server/src/core/testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "../server/src/core/testing/fakeApp";

function fail(message: string): never {
  console.error(`[gate-instance] FALLITO: ${message}`);
  process.exit(1);
}

const users = {
  "user-a": makeFakeSessionUser("user-a", "Alice"),
  "user-b": makeFakeSessionUser("user-b", "Bob"),
  "user-c": makeFakeSessionUser("user-c", "Carla"),
};

const tdb = createTempTestDb();
tdb.seedUsers([
  { id: "user-a", name: "Alice", email: "user-a@example.com" },
  { id: "user-b", name: "Bob", email: "user-b@example.com" },
  { id: "user-c", name: "Carla", email: "user-c@example.com" },
]);

try {
  const journalSource = backendPluginSources.find(
    (source) => source.declaration.id === "journal",
  );
  if (!journalSource) {
    fail("il registry generato non include il plugin journal");
  }
  const declarations = backendPluginSources.map((source) => source.declaration);
  const registry = createBackendRegistry(declarations);

  // Lo stesso cablaggio di `createCore`: dichiarazioni → istanze di default sul db del core.
  registerPluginDefaultInstances(tdb.db, declarations);
  runPluginMigrations(tdb.sqlite, [
    {
      id: journalSource!.declaration.id,
      tableNames: journalSource!.declaration.tableNames,
      migrationsDir: journalSource!.declaration.migrationsDir!,
    },
  ]);
  const journalApp = createScopedApp(tdb.db as never, registry, journalSource!);
  const getApp = (appId: string) => (appId === "journal" ? journalApp : undefined);

  const app = createHeaderAuthHono(users);
  // Il router delle istanze fa anche da `api`: ci si monta sopra il plugin e poi si aggancia
  // tutto sotto `/api` sulla cornice con l'auth finta (header `x-test-user`).
  const api = createInstanceRoutes({ db: tdb.db, getApp });
  journalApp.mountRoutes(api);
  app.route("/api", api);

  const call = async (
    method: "GET" | "POST",
    urlPath: string,
    user: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> => {
    const res = await app.request(`/api${urlPath}`, {
      method,
      headers: {
        "x-test-user": user,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. La dichiarazione del plugin è arrivata al Core, senza lista nel core.
  const definition = defaultInstanceForApp("journal", tdb.db);
  if (definition?.name !== "Il mio diario") {
    fail(`istanza di default non registrata: ${JSON.stringify(definition)}`);
  }
  if (
    definition.agents.map((agent) => agent.agentId).join(",") !== "writer"
  ) {
    fail(`agenti dell'istanza di default inattesi: ${JSON.stringify(definition.agents)}`);
  }

  // 2. Al primo uso l'istanza nasce da sola e la rotta usa instanceId.
  const before = await call("GET", "/v1/instances?app=journal", "user-a");
  if (before.status !== 200 || before.body.instances.length !== 0) {
    fail(`il rail di A non parte vuoto: ${JSON.stringify(before)}`);
  }
  const firstEntry = await call("POST", "/journal/entries", "user-a", {
    title: "Prima voce",
    body: "Cracovia, giorno 1",
  });
  if (firstEntry.status !== 201) {
    fail(`POST /api/journal/entries (A): ${JSON.stringify(firstEntry)}`);
  }
  if (firstEntry.body.instanceId !== "inst-journal-user-a") {
    fail(`la voce non è nell'istanza di default: ${JSON.stringify(firstEntry.body)}`);
  }
  const after = await call("GET", "/v1/instances?app=journal", "user-a");
  const instance = after.body.instances?.[0];
  if (
    after.status !== 200 ||
    after.body.instances.length !== 1 ||
    instance.id !== "inst-journal-user-a" ||
    instance.name !== "Il mio diario" ||
    instance.role !== "owner" ||
    instance.agents?.[0]?.agentId !== "writer"
  ) {
    fail(`il rail di A non mostra l'istanza di default: ${JSON.stringify(after)}`);
  }

  // 3. Condivisione con B: la stessa istanza, gli stessi dati; B ha anche la sua default.
  const added = await call(
    "POST",
    `/v1/instances/inst-journal-user-a/members`,
    "user-a",
    { userId: "user-b" },
  );
  if (added.status !== 201) {
    fail(`A aggiunge B: ${JSON.stringify(added)}`);
  }
  const sharedForB = await call(
    "GET",
    "/journal/entries?instance=inst-journal-user-a",
    "user-b",
  );
  if (
    sharedForB.status !== 200 ||
    sharedForB.body.length !== 1 ||
    sharedForB.body[0].title !== "Prima voce"
  ) {
    fail(`B non vede le voci del diario condiviso: ${JSON.stringify(sharedForB)}`);
  }
  const bEntry = await call(
    "POST",
    "/journal/entries?instance=inst-journal-user-a",
    "user-b",
    { title: "Voce di Bob", body: "Aggiunta da B" },
  );
  if (bEntry.status !== 201 || bEntry.body.instanceId !== "inst-journal-user-a") {
    fail(`B non scrive nello stesso diario: ${JSON.stringify(bEntry)}`);
  }
  const ownForB = await call("GET", "/journal/entries", "user-b");
  if (
    ownForB.status !== 200 ||
    ownForB.body.length !== 0 ||
    ownForB.body.some((row: any) => row.instanceId !== "inst-journal-user-b")
  ) {
    fail(`l'istanza di default di B non è separata: ${JSON.stringify(ownForB)}`);
  }
  const aEntries = await call("GET", "/journal/entries", "user-a");
  if (aEntries.status !== 200 || aEntries.body.length !== 2) {
    fail(`A non vede le due voci del suo diario: ${JSON.stringify(aEntries)}`);
  }

  // 4. C non vede nulla e non può indovinare l'id.
  const stranger = await call(
    "GET",
    "/journal/entries?instance=inst-journal-user-a",
    "user-c",
  );
  if (stranger.status !== 404) {
    fail(`C legge il diario di A: ${JSON.stringify(stranger)}`);
  }
  const strangerWrite = await call(
    "POST",
    "/journal/entries?instance=inst-journal-user-a",
    "user-c",
    { title: "Intrusa", body: "no" },
  );
  if (strangerWrite.status !== 404) {
    fail(`C scrive nel diario di A: ${JSON.stringify(strangerWrite)}`);
  }
  const cEntries = await call("GET", "/journal/entries", "user-c");
  if (cEntries.status !== 200 || cEntries.body.length !== 0) {
    fail(`C vede voci che non sono sue: ${JSON.stringify(cEntries)}`);
  }

  console.log(
    "[gate-instance] runtime OK: default dichiarata dal plugin, instanceId, condivisione, isolamento.",
  );
} finally {
  tdb.cleanup();
}
