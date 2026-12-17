import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { createHeaderAuthHono, makeFakeSessionUser } from "../../testing/fakeApp";
import { workspaceDirFor } from "../../workspace/paths";
import { createArtifactRoutes } from "../routes";
import { listArtifactsForInstance, saveArtifact } from "../store";

/**
 * La **libreria** degli artefatti (ticket 202) lato server: le proprietà del frontmatter
 * diventano colonne, e i filtri e l'ordinamento si fanno in SQL.
 *
 * Cosa deve restare vero:
 * - un file con `title/date/tags/status/order` registrato con `save_artifact` (o dalla
 *   rotta) compare con quelle proprietà nel DTO;
 * - i filtri per tag (tutti) e status e cartella funzionano, da store e da HTTP;
 * - `order` ordina le serie (e chi non ce l'ha va in fondo), `date` ordina per data del
 *   documento;
 * - un frontmatter rotto non registra niente;
 * - la cartella sono i segmenti del path.
 */

const INST_A = "inst-studio-a";
const INST_B = "inst-studio-b";
const APP = "studio";

let tdb: TempTestDb;
let app: Hono<AppEnv>;

const workspaceA = () => workspaceDirFor(INST_A, tdb.dataDir);

function writeInWorkspace(relative: string, content: string): void {
  const target = path.join(workspaceA(), relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

function headers(userId: string, json = false): Record<string, string> {
  return json
    ? { "x-test-user": userId, "content-type": "application/json" }
    : { "x-test-user": userId };
}

async function register(body: Record<string, unknown>): Promise<Response> {
  return app.request(`/api/apps/${APP}/artifacts`, {
    method: "POST",
    headers: headers("user-a", true),
    body: JSON.stringify(body),
  });
}

async function list(query = ""): Promise<ArtifactDto[]> {
  const res = await app.request(`/api/apps/${APP}/artifacts?instance=${INST_A}${query}`, {
    headers: headers("user-a"),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ArtifactDto[];
}

/** Un artefatto già in tabella, senza passare dal disco: per i filtri basta la riga. */
function seed(overrides: {
  path: string;
  title?: string;
  date?: Date;
  tags?: string[];
  status?: "bozza" | "pubblicata" | null;
  order?: number | null;
  updatedAt?: Date;
}): ArtifactDto {
  const updatedAt = overrides.updatedAt ?? new Date("2026-12-16T10:00:00.000Z");
  const { artifact } = saveArtifact(tdb.db, {
    instanceId: INST_A,
    appId: APP,
    path: overrides.path,
    kind: "md",
    title: overrides.title ?? overrides.path,
    createdByKind: "agent",
    createdBy: "tutor",
    date: overrides.date,
    tags: overrides.tags ?? [],
    status: overrides.status ?? null,
    order: overrides.order ?? null,
    now: () => updatedAt,
  });
  return artifact;
}

beforeEach(() => {
  tdb = createTempTestDb();
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);
  const now = new Date("2026-12-16T10:00:00.000Z").getTime();
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INST_A}', '${APP}', 'Studio', ${now}),
      ('${INST_B}', '${APP}', 'Studio di Bob', ${now});
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INST_A}', 'user-a', 'owner'),
      ('${INST_B}', 'user-b', 'owner');
  `);
  fs.mkdirSync(workspaceA(), { recursive: true });

  app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
  });
  app.route("/api", createArtifactRoutes({ db: tdb.db, dataDir: tdb.dataDir }));
});

afterEach(() => tdb.cleanup());

describe("registrare un artefatto con il frontmatter", () => {
  test("le cinque proprietà del file arrivano nel DTO", async () => {
    writeInWorkspace(
      "lezioni/01-intro.md",
      [
        "---",
        'title: "La lezione sulle fonti"',
        "date: 2026-12-01",
        "tags: [studio, ia]",
        "status: bozza",
        "order: 1",
        "corso: diritto",
        "---",
        "",
        "# Un altro titolo",
        "",
        "Corpo della lezione.",
      ].join("\n"),
    );

    const res = await register({ path: "lezioni/01-intro.md", instanceId: INST_A });
    expect(res.status).toBe(201);
    const dto = (await res.json()) as ArtifactDto;
    expect(dto.title).toBe("La lezione sulle fonti");
    expect(dto.path).toBe("lezioni/01-intro.md");
    expect(dto.date).toBe("2026-12-01T00:00:00.000Z");
    expect(dto.tags).toEqual(["studio", "ia"]);
    expect(dto.status).toBe("bozza");
    expect(dto.order).toBe(1);
    expect(dto.frontmatter).toEqual({
      title: "La lezione sulle fonti",
      date: "2026-12-01",
      tags: ["studio", "ia"],
      status: "bozza",
      order: 1,
      corso: "diritto",
    });

    const listed = await list();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.tags).toEqual(["studio", "ia"]);
  });

  test("un file senza frontmatter resta registrabile: titolo dall'H1, data da oggi, tags vuoti", async () => {
    writeInWorkspace("briefings/2026-12-16.md", "# Il briefing di oggi\n\n- una notizia");
    const res = await register({ path: "briefings/2026-12-16.md", instanceId: INST_A });
    expect(res.status).toBe(201);
    const dto = (await res.json()) as ArtifactDto;
    expect(dto.title).toBe("Il briefing di oggi");
    expect(dto.tags).toEqual([]);
    expect(dto.status).toBeNull();
    expect(dto.order).toBeNull();
    expect(dto.frontmatter).toEqual({});
    // La data del documento è quella del salvataggio (l'orologio vero della rotta).
    expect(Math.abs(new Date(dto.date).getTime() - Date.now())).toBeLessThan(60_000);
  });

  test("un frontmatter rotto è un 400 chiaro e non lascia righe", async () => {
    writeInWorkspace("rotto/a.md", "---\ntags: [uno, due\n---\n# Rotto\n");
    const res = await register({ path: "rotto/a.md", instanceId: INST_A });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("Frontmatter non valido");
    expect(body.message).toContain("YAML");
    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM artifacts").get() as { n: number };
    expect(rows.n).toBe(0);
  });

  test("spostare o rinominare il file e registrarlo di nuovo = artefatto nuovo sul nuovo path", async () => {
    writeInWorkspace("lezioni/01.md", "---\ntitle: Prima\norder: 1\n---\n# Prima\n");
    const first = (await (await register({ path: "lezioni/01.md", instanceId: INST_A })).json()) as ArtifactDto;

    writeInWorkspace("archivio/01.md", "---\ntitle: Prima\norder: 1\n---\n# Prima\n");
    const moved = (await (
      await register({ path: "archivio/01.md", instanceId: INST_A })
    ).json()) as ArtifactDto;

    // Il vecchio path resta (il file è la verità: la riga non si cancella da sola).
    const listed = await list();
    expect(listed).toHaveLength(2);
    expect(moved.id).not.toBe(first.id);
    expect(listed.map((a) => a.path).sort()).toEqual(["archivio/01.md", "lezioni/01.md"]);
  });

  test("lo stesso path salvato di nuovo rilegge le proprietà dal file", async () => {
    writeInWorkspace("lezioni/01.md", "---\ntitle: Bozza\nstatus: bozza\ntags: [a]\n---\n# Bozza\n");
    await register({ path: "lezioni/01.md", instanceId: INST_A });

    writeInWorkspace(
      "lezioni/01.md",
      "---\ntitle: Pubblicata\nstatus: pubblicata\ntags: [a, b]\norder: 2\n---\n# Pubblicata\n",
    );
    const res = await register({ path: "lezioni/01.md", instanceId: INST_A });
    expect(res.status).toBe(200);
    const dto = (await res.json()) as ArtifactDto;
    expect(dto.title).toBe("Pubblicata");
    expect(dto.status).toBe("pubblicata");
    expect(dto.tags).toEqual(["a", "b"]);
    expect(dto.order).toBe(2);
    expect(await list()).toHaveLength(1);
  });
});

describe("filtri e ordinamento in SQL", () => {
  beforeEach(() => {
    seed({ path: "lezioni/01.md", title: "Prima", date: new Date("2026-12-01T00:00:00Z"), tags: ["studio", "ia"], status: "pubblicata", order: 1 });
    seed({ path: "lezioni/02.md", title: "Seconda", date: new Date("2026-12-02T00:00:00Z"), tags: ["studio"], status: "bozza", order: 2 });
    seed({ path: "lezioni/03.md", title: "Terza", date: new Date("2026-12-03T00:00:00Z"), tags: ["ia"], status: "bozza", order: 3 });
    seed({ path: "briefings/2026-12-16.md", title: "Briefing", date: new Date("2026-12-16T00:00:00Z"), tags: ["studio"], status: "pubblicata" });
    seed({ path: "lezioni/extra/approfondimento.md", title: "Approfondimento", date: new Date("2026-11-01T00:00:00Z"), tags: ["extra"] });
  });

  test("default: per data del documento, dal più recente", async () => {
    expect((await list()).map((a) => a.title)).toEqual([
      "Briefing",
      "Terza",
      "Seconda",
      "Prima",
      "Approfondimento",
    ]);
  });

  test("ordine per `order` (le serie): crescente, e chi non ha un order va in fondo per data", async () => {
    const ordered = await list("&sort=order");
    expect(ordered.map((a) => a.title)).toEqual([
      "Prima",
      "Seconda",
      "Terza",
      "Briefing",
      "Approfondimento",
    ]);
  });

  test("filtro per status", async () => {
    expect((await list("&status=bozza")).map((a) => a.title).sort()).toEqual(["Seconda", "Terza"]);
    expect((await list("&status=pubblicata")).map((a) => a.title).sort()).toEqual([
      "Briefing",
      "Prima",
    ]);
  });

  test("filtro per tag: ripetuto = il documento deve averli tutti", async () => {
    expect((await list("&tag=studio")).map((a) => a.title).sort()).toEqual([
      "Briefing",
      "Prima",
      "Seconda",
    ]);
    expect((await list("&tag=studio&tag=ia")).map((a) => a.title)).toEqual(["Prima"]);
    expect(await list("&tag=inesistente")).toEqual([]);
  });

  test("filtro per cartella: comprende le sottocartelle, non i prefissi simili", async () => {
    const lezioni = await list("&folder=lezioni");
    expect(lezioni.map((a) => a.title).sort()).toEqual([
      "Approfondimento",
      "Prima",
      "Seconda",
      "Terza",
    ]);
    seed({ path: "lezioni-vecchie/x.md", title: "Vecchia" });
    expect((await list("&folder=lezioni")).map((a) => a.title)).not.toContain("Vecchia");
    expect((await list("&folder=lezioni/extra")).map((a) => a.title)).toEqual([
      "Approfondimento",
    ]);
  });

  test("filtri combinati: status + tag + cartella, ordinati per order", async () => {
    const res = await list("&status=bozza&tag=studio&folder=lezioni&sort=order");
    expect(res.map((a) => a.title)).toEqual(["Seconda"]);
  });

  test("direzione esplicita e sort=updated", async () => {
    expect((await list("&sort=date&dir=asc")).map((a) => a.title)[0]).toBe("Approfondimento");
    const updated = await list("&sort=updated&dir=desc");
    expect(updated).toHaveLength(5);
  });

  test("un parametro storto è un 400 che dice i valori ammessi", async () => {
    for (const query of ["&status=finita", "&sort=colore", "&dir=su", "&limit=0", "&limit=molti"]) {
      const res = await app.request(
        `/api/apps/${APP}/artifacts?instance=${INST_A}${query}`,
        { headers: headers("user-a") },
      );
      expect(res.status).toBe(400);
    }
  });

  test("lo store applica gli stessi filtri (senza passare da HTTP)", () => {
    const rows = listArtifactsForInstance(tdb.db, INST_A, {
      status: "pubblicata",
      tags: ["studio"],
      sort: "date",
      dir: "asc",
    });
    expect(rows.map((row) => row.title)).toEqual(["Prima", "Briefing"]);
  });
});
