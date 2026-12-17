import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { notifications } from "../../db/schema";
import { notifyArtifactCreated, saveArtifact } from "../store";
import { PresenceStore } from "../../presence/store";
import type { ToolContext } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { workspaceDirFor } from "../../workspace/paths";
import { SAVE_ARTIFACT_TOOL, createSaveArtifactTool } from "../saveArtifactTool";

/**
 * `save_artifact` (ticket 182): l'agente scrive `briefings/x.md` col tool `write`, poi lo
 * registra passando il path.
 *
 * Cosa deve restare vero:
 * - l'artefatto nasce in tabella con **istanza**, app, `kind` dedotto dal file e titolo;
 * - una seconda chiamata sullo stesso path **aggiorna** (un artefatto solo, `updatedAt`
 *   che cambia) e non notifica;
 * - un `.html` è `kind: "html"`;
 * - il path non esce dal workspace (`..`, path assoluti: rifiutati) e il file deve esserci;
 * - la notifica (`type: "artifact"`) arriva ai membri dell'istanza **solo se non stanno
 *   guardando** quell'artefatto, e solo alla prima creazione.
 */

const USER_A = "user-a";
const USER_B = "user-b";
const INSTANCE = "inst-briefing-a";

let tdb: TempTestDb;
let workspaceDir: string;

beforeEach(() => {
  tdb = createTempTestDb();
  tdb.seedUsers([
    { id: USER_A, name: "Alice", email: "alice@example.com" },
    { id: USER_B, name: "Bob", email: "bob@example.com" },
  ]);
  const now = new Date("2026-12-16T08:00:00.000Z").getTime();
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INSTANCE}', 'briefing', 'Il mio briefing', ${now});
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INSTANCE}', '${USER_A}', 'owner'),
      ('${INSTANCE}', '${USER_B}', 'member');
    INSERT INTO chat_sessions (id, user_id, app_id, agent_id, title, pi_session_path, archived, created_at, updated_at, instance_id)
      VALUES ('chat-1', '${USER_A}', 'briefing', 'curatore', 'Chat', 'p/chat-1', 0, ${now}, ${now}, '${INSTANCE}');
  `);
  workspaceDir = workspaceDirFor(INSTANCE, tdb.dataDir);
  fs.mkdirSync(workspaceDir, { recursive: true });
});

afterEach(() => tdb.cleanup());

function toolContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    userId: USER_A,
    instanceId: INSTANCE,
    chatInstanceId: INSTANCE,
    appId: "briefing",
    agentId: "curatore",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
    ...overrides,
  };
}

async function save(
  args: { path: string; title?: string; kind?: string },
  ctx: ToolContext = toolContext(),
): Promise<{
  status: string;
  message?: string;
  created?: boolean;
  artifact?: ArtifactDto;
}> {
  const [tool] = createSaveArtifactTool({
    ctx,
    workspaceDir,
    database: tdb.db,
  });
  expect(tool!.name).toBe(SAVE_ARTIFACT_TOOL);
  const result = (await tool!.execute(
    "tc-save",
    args,
    undefined,
    undefined,
    {} as never,
  )) as { content: Array<{ type: string; text: string }> };
  return JSON.parse(result.content[0]!.text);
}

function writeFile(relative: string, content: string): void {
  const target = path.join(workspaceDir, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

describe("save_artifact", () => {
  test("registra il markdown del workspace: istanza, app, kind md, titolo dal documento", async () => {
    writeFile("briefings/2026-12-16.md", "# Il briefing di oggi\n\n- una notizia");

    const out = await save({ path: "briefings/2026-12-16.md" });
    expect(out.status).toBe("ok");
    expect(out.created).toBe(true);
    expect(out.artifact).toMatchObject({
      instanceId: INSTANCE,
      appId: "briefing",
      path: "briefings/2026-12-16.md",
      kind: "md",
      title: "Il briefing di oggi",
      createdByKind: "agent",
      createdBy: "curatore",
      chatId: "chat-1",
    });
  });

  test("il titolo passato vince su quello del documento", async () => {
    writeFile("briefings/a.md", "# Titolo del file");
    const out = await save({ path: "briefings/a.md", title: "Titolo scelto" });
    expect(out.artifact?.title).toBe("Titolo scelto");
  });

  test("una seconda chiamata sullo stesso path aggiorna: un artefatto solo, updatedAt cambia", async () => {
    writeFile("briefings/a.md", "# Primo");
    const first = await save({ path: "briefings/a.md" });
    expect(first.created).toBe(true);

    writeFile("briefings/a.md", "# Secondo");
    const second = await save({ path: "briefings/a.md" });
    expect(second.status).toBe("ok");
    expect(second.created).toBe(false);
    expect(second.artifact!.id).toBe(first.artifact!.id);
    expect(second.artifact!.title).toBe("Secondo");
    expect(second.artifact!.createdAt).toBe(first.artifact!.createdAt);
    expect(
      new Date(second.artifact!.updatedAt).getTime(),
    ).toBeGreaterThanOrEqual(new Date(first.artifact!.updatedAt).getTime());

    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM artifacts").get() as {
      n: number;
    };
    expect(rows.n).toBe(1);
  });

  test("un file .html è registrato con kind html", async () => {
    writeFile("report/index.html", "<html><head><title>Report mensile</title></head></html>");
    const out = await save({ path: "report/index.html" });
    expect(out.status).toBe("ok");
    expect(out.artifact?.kind).toBe("html");
    expect(out.artifact?.title).toBe("Report mensile");
  });

  test("accetta il path del container (`/work/<istanza>/...`) come `write`", async () => {
    writeFile("briefings/a.md", "# A");
    const out = await save({ path: `/work/${INSTANCE}/briefings/a.md` });
    expect(out.status).toBe("ok");
    expect(out.artifact?.path).toBe("briefings/a.md");
    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM artifacts").get() as {
      n: number;
    };
    expect(rows.n).toBe(1);
  });

  test("un path che esce dal workspace è rifiutato e non lascia righe", async () => {
    for (const bad of ["../fuori.md", "/etc/passwd.md", "briefings/../../x.md", ""]) {
      const out = await save({ path: bad });
      expect(out.status).toBe("error");
    }
    const rows = tdb.sqlite.query("SELECT COUNT(*) AS n FROM artifacts").get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });

  test("un file che non esiste nel workspace è un errore che dice cosa fare", async () => {
    const out = await save({ path: "briefings/manca.md" });
    expect(out.status).toBe("error");
    expect(out.message).toContain("non esiste");
    expect(out.message).toContain("write");
  });

  test("un file che non è markdown né html non diventa un artefatto", async () => {
    writeFile("out/dati.csv", "a,b\n1,2");
    const out = await save({ path: "out/dati.csv" });
    expect(out.status).toBe("error");
    expect(out.message).toContain(".md");
  });

  test("senza istanza (chat storica) non registra: l'artefatto è dell'istanza", async () => {
    writeFile("briefings/a.md", "# A");
    const out = await save(
      { path: "briefings/a.md" },
      toolContext({ chatInstanceId: null, instanceId: "legacy-user-a-curatore" }),
    );
    expect(out.status).toBe("error");
    expect(out.message).toContain("istanza");
  });

  test("l'artefatto è dell'istanza: un'altra istanza con lo stesso path è un altro artefatto", async () => {
    writeFile("briefings/a.md", "# A");
    const out = await save({ path: "briefings/a.md" });
    tdb.sqlite.exec(`
      INSERT INTO instances (id, app_id, name, created_at) VALUES ('inst-altra', 'briefing', 'Altra', 1797900000000);
    `);
    saveArtifact(tdb.db, {
      instanceId: "inst-altra",
      appId: "briefing",
      path: "briefings/a.md",
      kind: "md",
      title: "Altro",
      createdByKind: "agent",
      createdBy: "curatore",
    });
    expect(out.artifact?.instanceId).toBe(INSTANCE);
    const rows = tdb.sqlite
      .query("SELECT instance_id AS instanceId, path FROM artifacts")
      .all() as Array<{ instanceId: string; path: string }>;
    expect(rows).toHaveLength(2);
  });
});

describe("la notifica di un artefatto salvato", () => {
  function notificationsRows() {
    return tdb.db.select().from(notifications).all();
  }

  test("alla prima creazione: una riga per ogni membro, tipo artifact, link all'artefatto", async () => {
    writeFile("briefings/a.md", "# Il briefing di oggi");
    const out = await save({ path: "briefings/a.md" });

    const rows = notificationsRows();
    expect(rows.map((row) => row.recipientId).sort()).toEqual([USER_A, USER_B]);
    for (const row of rows) {
      expect(row.type).toBe("artifact");
      expect(row.instanceId).toBe(INSTANCE);
      expect(row.title).toBe("Nuovo artefatto: Il briefing di oggi");
      expect(row.linkKind).toBe("artifact");
      expect(row.linkAppId).toBe("briefing");
      expect(row.linkArtifactId).toBe(out.artifact!.id);
      expect(row.actorId).toBeNull();
    }
  });

  test("un aggiornamento sullo stesso path è silenzioso: nessuna seconda notifica", async () => {
    writeFile("briefings/a.md", "# Primo");
    await save({ path: "briefings/a.md" });
    expect(notificationsRows()).toHaveLength(2);

    writeFile("briefings/a.md", "# Secondo");
    const out = await save({ path: "briefings/a.md" });
    expect(out.created).toBe(false);
    expect(notificationsRows()).toHaveLength(2);
  });

  test("chi sta guardando quell'artefatto non riceve la notifica (presenza)", async () => {
    const presence = new PresenceStore();
    writeFile("briefings/a.md", "# A");
    const { artifact } = saveArtifact(tdb.db, {
      instanceId: INSTANCE,
      appId: "briefing",
      path: "briefings/a.md",
      kind: "md",
      title: "A",
      createdByKind: "agent",
      createdBy: "curatore",
    });
    // Alice ha l'artefatto aperto; Bob no.
    presence.beat(USER_A, { appId: "briefing", instanceId: INSTANCE, artifactId: artifact.id });

    const written = notifyArtifactCreated(tdb.db, {
      artifact,
      presenceCheck: presence.isPresent,
    });
    expect(written).toBe(1);
    expect(notificationsRows().map((row) => row.recipientId)).toEqual([USER_B]);
  });

  test("senza presenza (nessuno sta guardando) la notifica arriva a tutti i membri", async () => {
    writeFile("briefings/a.md", "# A");
    const { artifact } = saveArtifact(tdb.db, {
      instanceId: INSTANCE,
      appId: "briefing",
      path: "briefings/a.md",
      kind: "md",
      title: "A",
      createdByKind: "agent",
      createdBy: "curatore",
    });
    expect(notifyArtifactCreated(tdb.db, { artifact, presenceCheck: () => false })).toBe(2);
  });
});

describe("save_artifact legge il frontmatter del file (ticket 202)", () => {
  function rows() {
    return tdb.sqlite.query("SELECT COUNT(*) AS n FROM artifacts").get() as { n: number };
  }

  test("le cinque proprietà standard finiscono nella riga, il resto nel frontmatter grezzo", async () => {
    writeFile(
      "lezioni/01-intro.md",
      [
        "---",
        'title: "La lezione sulle fonti"',
        "date: 2026-12-01",
        "tags: [studio, ia]",
        "status: bozza",
        "order: 2",
        "corso: diritto",
        "---",
        "",
        "# Un altro titolo",
        "",
        "Corpo.",
      ].join("\n"),
    );
    const out = await save({ path: "lezioni/01-intro.md" });
    expect(out.status).toBe("ok");
    expect(out.artifact).toMatchObject({
      title: "La lezione sulle fonti",
      date: "2026-12-01T00:00:00.000Z",
      tags: ["studio", "ia"],
      status: "bozza",
      order: 2,
      frontmatter: {
        title: "La lezione sulle fonti",
        date: "2026-12-01",
        tags: ["studio", "ia"],
        status: "bozza",
        order: 2,
        corso: "diritto",
      },
    });

    const row = tdb.sqlite
      .query(
        "SELECT date, tags, status, sort_order AS sortOrder, frontmatter FROM artifacts WHERE path = ?",
      )
      .get("lezioni/01-intro.md") as {
      date: number;
      tags: string;
      status: string;
      sortOrder: number;
      frontmatter: string;
    };
    expect(new Date(row.date).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(JSON.parse(row.tags)).toEqual(["studio", "ia"]);
    expect(row.status).toBe("bozza");
    expect(row.sortOrder).toBe(2);
    expect(JSON.parse(row.frontmatter).corso).toBe("diritto");
  });

  test("senza frontmatter: titolo dal primo H1, data da oggi, tags vuoti", async () => {
    writeFile("briefings/2026-12-16.md", "# Il briefing di oggi\n\n- una notizia");
    const before = Date.now();
    const out = await save({ path: "briefings/2026-12-16.md" });
    expect(out.status).toBe("ok");
    expect(out.artifact?.title).toBe("Il briefing di oggi");
    expect(out.artifact?.tags).toEqual([]);
    expect(out.artifact?.status).toBeNull();
    expect(out.artifact?.order).toBeNull();
    expect(out.artifact?.frontmatter).toEqual({});
    const date = new Date(out.artifact!.date).getTime();
    expect(date).toBeGreaterThanOrEqual(before - 1000);
    expect(date).toBeLessThanOrEqual(Date.now() + 1000);
  });

  test("YAML rotto: errore chiaro al tool, nessuna riga a metà", async () => {
    writeFile("rotto/a.md", "---\ntags: [uno, due\n---\n# Rotto\n");
    const out = await save({ path: "rotto/a.md" });
    expect(out.status).toBe("error");
    expect(out.message).toContain("Frontmatter non valido");
    expect(out.message).toContain("YAML");
    expect(out.message).toContain("save_artifact");
    expect(rows().n).toBe(0);
  });

  test("un blocco aperto e mai chiuso: stesso errore, nessuna riga", async () => {
    writeFile("rotto/b.md", "---\ntitle: Senza chiusura\n\n# Titolo\n");
    const out = await save({ path: "rotto/b.md" });
    expect(out.status).toBe("error");
    expect(out.message).toContain("non si chiude");
    expect(rows().n).toBe(0);
  });

  test("il titolo passato al tool vince su quello del frontmatter", async () => {
    writeFile("note/a.md", "---\ntitle: Dal file\n---\n# Dal corpo\n");
    const out = await save({ path: "note/a.md", title: "Scelto" });
    expect(out.artifact?.title).toBe("Scelto");
  });
});
