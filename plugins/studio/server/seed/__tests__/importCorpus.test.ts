import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { artifacts as artifactsTable, instanceAgents, instanceMembers, instances } from "@core/db/schema";
import { eq } from "drizzle-orm";
import { listArtifactsForInstance } from "@core/artifacts/store";
import { createTempTestDb } from "@core/testing/db";
import { workspaceDirFor } from "@core/workspace/paths";
import {
  collectCorpus,
  ensureDefaultStudioInstance,
  importCorpusIntoInstance,
  orderFromFileName,
  parseCliArgs,
  renderLessonFile,
  sectionSlugOf,
  seedStudioCorpus,
  titleFromFileName,
  type CorpusLesson,
} from "../importCorpus";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function tempDb() {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  return tdb;
}

const NOW = new Date("2026-12-16T08:00:00.000Z");
const LESSON_DATE = new Date("2026-12-01T10:00:00.000Z");

const NOMI_MD = [
  "# Nomi, oggetti e mutabilità in Python",
  "",
  "_Una variabile non è una scatola: è un'etichetta incollata a un oggetto._",
  "",
  "![schema](img/schema.png)",
  "",
  "> [!IMPORTANT] Quando usare is e quando usare ==",
  "> Usa `is` solo per i singleton.",
  "",
  "| Tipo | Categoria |",
  "|---|---|",
  "| `list` | Mutabile |",
  "",
  "```mermaid",
  "flowchart LR",
  '  A["nome"] --> B["oggetto"]',
  "```",
  "",
  "Formula in linea: $x^2 + y^2 = z^2$.",
  "",
].join("\n");

const TIPI_MD = ["# Tipi e contratti", "", "Testo della seconda lezione.", ""].join("\n");

const EXTRA_MD = ["# Appendice senza numero", "", "Una lezione non numerata.", ""].join("\n");

const SENZA_TITOLO_MD = ["Nessun H1 qui: solo prosa.", ""].join("\n");

const LOOSE_MD = ["# Introduzione al corso", "", "File sciolto in radice.", ""].join("\n");

function writeFile(root: string, relative: string, content: string): string {
  return writeBinaryFile(root, relative, Buffer.from(content, "utf8"));
}

function writeBinaryFile(root: string, relative: string, content: Buffer): string {
  const absolute = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  return absolute;
}

/** Corpus di fixture: sezioni, file non numerato, file senza H1, sciolto in radice, immagini, callout. */
function makeFixtureCorpus(): string {
  const src = tempDir("studio-corpus-");
  const files = [
    writeFile(src, "00-python-base/01-nomi.md", NOMI_MD),
    writeFile(src, "00-python-base/02-tipi.md", TIPI_MD),
    writeFile(src, "00-python-base/03-senza-titolo.md", SENZA_TITOLO_MD),
    writeFile(src, "00-python-base/extra.md", EXTRA_MD),
    writeFile(src, "01-intro.md", LOOSE_MD),
  ];
  for (const file of files) fs.utimesSync(file, LESSON_DATE, LESSON_DATE);
  writeBinaryFile(
    src,
    "00-python-base/img/schema.png",
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  writeBinaryFile(src, "img/logo.png", Buffer.from("logo-bytes", "utf8"));
  return src;
}

function readArtifactFile(workspaceDir: string, artifactPath: string): string {
  return fs.readFileSync(path.join(workspaceDir, ...artifactPath.split("/")), "utf8");
}

function lessonsByPath(corpus: { lessons: CorpusLesson[] }): Map<string, CorpusLesson> {
  return new Map(corpus.lessons.map((lesson) => [lesson.artifactPath, lesson]));
}

describe("import del corpus code-teacher → artefatti Studio (ticket 206)", () => {
  test("mappatura: sezioni, file non numerati, sciolti, immagini; frontmatter derivato", () => {
    const src = makeFixtureCorpus();
    const corpus = collectCorpus(src, { now: NOW });
    const byPath = lessonsByPath(corpus);

    expect([...byPath.keys()].sort()).toEqual([
      "studio/00-python-base/01-nomi.md",
      "studio/00-python-base/02-tipi.md",
      "studio/00-python-base/03-senza-titolo.md",
      "studio/00-python-base/extra.md",
      "studio/01-intro.md",
    ]);

    const nomi = byPath.get("studio/00-python-base/01-nomi.md")!;
    expect(nomi).toMatchObject({
      section: "00-python-base",
      tags: ["python-base"],
      order: 1,
      title: "Nomi, oggetti e mutabilità in Python",
      date: "2026-12-01",
    });
    // Il corpo resta com'è: callout, tabella, mermaid, formula, riferimento immagine.
    expect(nomi.body).toContain("> [!IMPORTANT] Quando usare is e quando usare ==");
    expect(nomi.body).toContain("| `list` | Mutabile |");
    expect(nomi.body).toContain("```mermaid");
    expect(nomi.body).toContain("$x^2 + y^2 = z^2$");
    expect(nomi.body).toContain("![schema](img/schema.png)");

    // File non numerato dentro la sezione: tag della sezione, nessun `order`.
    const extra = byPath.get("studio/00-python-base/extra.md")!;
    expect(extra).toMatchObject({
      section: "00-python-base",
      tags: ["python-base"],
      order: null,
      title: "Appendice senza numero",
    });

    // Senza H1: titolo dal nome del file (senza prefisso numerico).
    const senzaTitolo = byPath.get("studio/00-python-base/03-senza-titolo.md")!;
    expect(senzaTitolo.title).toBe("senza titolo");
    expect(senzaTitolo.order).toBe(3);

    // File sciolto in radice: nessuna sezione, nessun tag, `order` dal prefisso.
    const loose = byPath.get("studio/01-intro.md")!;
    expect(loose).toMatchObject({
      section: null,
      tags: [],
      order: 1,
      title: "Introduzione al corso",
      date: "2026-12-01",
    });

    // Le immagini si copiano nella stessa struttura relativa sotto `studio/…`.
    expect(corpus.resources.map((r) => r.artifactPath).sort()).toEqual([
      "studio/00-python-base/img/schema.png",
      "studio/img/logo.png",
    ]);

    // L'eventuale frontmatter del sorgente non si porta dietro: se ne scrive uno nuovo.
    const withFrontmatter = tempDir("studio-corpus-fm-");
    writeFile(
      withFrontmatter,
      "01-x.md",
      "---\ntitle: Vecchio\nstatus: bozza\n---\n\n# Nuovo titolo\n\nTesto.\n",
    );
    const [lesson] = collectCorpus(withFrontmatter, { now: NOW }).lessons;
    expect(lesson!.title).toBe("Nuovo titolo");
    expect(lesson!.body.trimStart().startsWith("# Nuovo titolo")).toBe(true);
    const rendered = renderLessonFile(lesson!);
    expect(rendered).toContain('title: "Nuovo titolo"');
    expect(rendered).toContain("status: pubblicata");
    expect(rendered).not.toContain("Vecchio");
  });

  test("helper: slug della sezione, order e titolo dal nome file", () => {
    expect(sectionSlugOf("00-python-base")).toBe("python-base");
    expect(sectionSlugOf("reti")).toBe("reti");
    expect(orderFromFileName("01-nomi.md")).toBe(1);
    expect(orderFromFileName("10-sql.md")).toBe(10);
    expect(orderFromFileName("extra.md")).toBeNull();
    expect(titleFromFileName("03-senza-titolo.md")).toBe("senza titolo");
    expect(titleFromFileName("04-altro.md")).toBe("altro");
  });

  test("seed per utente: nasce l'istanza «Studio», artefatti con proprietà e immagini copiate", () => {
    const tdb = tempDb();
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
    const src = makeFixtureCorpus();

    const result = seedStudioCorpus(tdb.db, {
      srcDir: src,
      dataDir: tdb.dataDir,
      userId: "user-a",
      now: NOW,
    });

    expect(result.totalLessons).toBe(5);
    expect(result.totalResources).toBe(2);
    expect(result.instances).toHaveLength(1);
    expect(result.instances[0]).toMatchObject({
      instanceId: "inst-studio-user-a",
      userId: "user-a",
      lessons: 5,
      created: 5,
      updated: 0,
      written: 5,
      unchanged: 0,
      resources: 2,
      copied: 2,
      skipped: 0,
    });

    // Istanza di default «Studio» con l'Insegnante e l'utente titolare.
    const instance = tdb.db
      .select()
      .from(instances)
      .where(eq(instances.id, "inst-studio-user-a"))
      .get();
    expect(instance).toMatchObject({ id: "inst-studio-user-a", appId: "studio", name: "Studio" });
    expect(
      tdb.db
        .select()
        .from(instanceMembers)
        .where(eq(instanceMembers.instanceId, "inst-studio-user-a"))
        .get(),
    ).toMatchObject({ userId: "user-a", role: "owner" });
    expect(
      tdb.db
        .select()
        .from(instanceAgents)
        .where(eq(instanceAgents.instanceId, "inst-studio-user-a"))
        .get(),
    ).toMatchObject({ agentId: "insegnante", sort: 0 });

    // File su disco: frontmatter derivato in testa, markdown ricco intatto, immagine copiata.
    const workspaceDir = workspaceDirFor("inst-studio-user-a", tdb.dataDir);
    const nomiFile = readArtifactFile(workspaceDir, "studio/00-python-base/01-nomi.md");
    expect(nomiFile.startsWith("---\n")).toBe(true);
    expect(nomiFile).toContain('title: "Nomi, oggetti e mutabilità in Python"');
    expect(nomiFile).toContain("date: 2026-12-01");
    expect(nomiFile).toContain('tags: ["python-base"]');
    expect(nomiFile).toContain("status: pubblicata");
    expect(nomiFile).toContain("order: 1");
    expect(nomiFile).toContain("> [!IMPORTANT] Quando usare is e quando usare ==");
    expect(nomiFile).toContain("![schema](img/schema.png)");

    const copiedImage = fs.readFileSync(
      path.join(workspaceDir, "studio", "00-python-base", "img", "schema.png"),
    );
    expect(new Uint8Array(copiedImage)).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(fs.existsSync(path.join(workspaceDir, "studio", "img", "logo.png"))).toBe(true);

    // Riga d'indice = copia del frontmatter letto dal file.
    const rows = tdb.db.select().from(artifactsTable).all();
    expect(rows).toHaveLength(5);
    const nomiRow = rows.find((row) => row.path === "studio/00-python-base/01-nomi.md")!;
    expect(nomiRow).toMatchObject({
      instanceId: "inst-studio-user-a",
      appId: "studio",
      kind: "md",
      title: "Nomi, oggetti e mutabilità in Python",
      status: "pubblicata",
      sortOrder: 1,
      createdByKind: "user",
      createdBy: "user-a",
      chatId: null,
    });
    expect(JSON.parse(nomiRow.tags)).toEqual(["python-base"]);
    expect(JSON.parse(nomiRow.frontmatter)).toMatchObject({
      title: "Nomi, oggetti e mutabilità in Python",
      tags: ["python-base"],
      status: "pubblicata",
      order: 1,
    });
    expect(new Date(nomiRow.date!).toISOString()).toBe("2026-12-01T00:00:00.000Z");

    // Filtri della superficie: cartella + ordinamento per `order`; tag della sezione.
    const inFolder = listArtifactsForInstance(tdb.db, "inst-studio-user-a", {
      folder: "studio/00-python-base",
      sort: "order",
    });
    expect(inFolder.map((row) => row.path)).toEqual([
      "studio/00-python-base/01-nomi.md",
      "studio/00-python-base/02-tipi.md",
      "studio/00-python-base/03-senza-titolo.md",
      "studio/00-python-base/extra.md",
    ]);
    const tagged = listArtifactsForInstance(tdb.db, "inst-studio-user-a", {
      tags: ["python-base"],
    });
    expect(tagged).toHaveLength(4);
    const all = listArtifactsForInstance(tdb.db, "inst-studio-user-a", { folder: "studio" });
    expect(all).toHaveLength(5);
    const loose = all.find((row) => row.path === "studio/01-intro.md")!;
    expect(JSON.parse(loose.tags)).toEqual([]);
    expect(loose.sortOrder).toBe(1);
    expect(loose.status).toBe("pubblicata");
  });

  test("idempotente: il secondo giro non duplica né righe né file", () => {
    const tdb = tempDb();
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
    const src = makeFixtureCorpus();
    const options = { srcDir: src, dataDir: tdb.dataDir, userId: "user-a", now: NOW } as const;

    const first = seedStudioCorpus(tdb.db, options);
    const idsAfterFirst = tdb.db
      .select({ id: artifactsTable.id, path: artifactsTable.path })
      .from(artifactsTable)
      .all()
      .sort((a, b) => a.path.localeCompare(b.path));

    const second = seedStudioCorpus(tdb.db, options);
    expect(second.instances[0]).toMatchObject({
      instanceId: "inst-studio-user-a",
      created: 0,
      updated: 5,
      written: 0,
      unchanged: 5,
      resources: 2,
      copied: 0,
      skipped: 0,
    });
    expect(second.totalLessons).toBe(first.totalLessons);

    // Stesse righe (stessi id), nessun duplicato.
    const idsAfterSecond = tdb.db
      .select({ id: artifactsTable.id, path: artifactsTable.path })
      .from(artifactsTable)
      .all()
      .sort((a, b) => a.path.localeCompare(b.path));
    expect(idsAfterSecond).toEqual(idsAfterFirst);
    expect(idsAfterSecond).toHaveLength(5);

    // E anche una modifica al sorgente aggiorna senza duplicare.
    writeFile(src, "00-python-base/02-tipi.md", "# Tipi e contratti (rev 2)\n\nNuovo testo.\n");
    const third = seedStudioCorpus(tdb.db, options);
    expect(third.instances[0]).toMatchObject({
      created: 0,
      updated: 5,
      written: 1,
      unchanged: 4,
    });
    const workspaceDir = workspaceDirFor("inst-studio-user-a", tdb.dataDir);
    expect(readArtifactFile(workspaceDir, "studio/00-python-base/02-tipi.md")).toContain(
      'title: "Tipi e contratti (rev 2)"',
    );
    expect(
      tdb.db
        .select({ title: artifactsTable.title })
        .from(artifactsTable)
        .where(eq(artifactsTable.path, "studio/00-python-base/02-tipi.md"))
        .get(),
    ).toMatchObject({ title: "Tipi e contratti (rev 2)" });
  });

  test("istanza esplicita: importa lì senza creare l'istanza di default", () => {
    const tdb = tempDb();
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
    const src = makeFixtureCorpus();
    const now = NOW.getTime();
    tdb.sqlite.exec(`
      INSERT INTO instances (id, app_id, name, created_at)
        VALUES ('inst-alt', 'studio', 'Studio altrove', ${now});
    `);

    const corpus = collectCorpus(src, { now: NOW });
    const summary = importCorpusIntoInstance(tdb.db, {
      corpus,
      instanceId: "inst-alt",
      dataDir: tdb.dataDir,
      now: NOW,
    });
    expect(summary).toMatchObject({
      instanceId: "inst-alt",
      lessons: 5,
      created: 5,
      updated: 0,
      resources: 2,
      copied: 2,
      skipped: 0,
    });
    expect(
      tdb.db.select().from(artifactsTable).where(eq(artifactsTable.instanceId, "inst-alt")).all(),
    ).toHaveLength(5);
    // Senza un titolare nell'istanza, l'autore di ripiego è `import`.
    const first = tdb.db
      .select()
      .from(artifactsTable)
      .where(eq(artifactsTable.instanceId, "inst-alt"))
      .get();
    expect(first?.createdBy).toBe("import");
    expect(
      tdb.db
        .select()
        .from(instances)
        .where(eq(instances.id, "inst-studio-user-a"))
        .get(),
    ).toBeUndefined();

    // Anche via seedStudioCorpus con --instance.
    const viaSeed = seedStudioCorpus(tdb.db, {
      srcDir: src,
      dataDir: tdb.dataDir,
      instanceId: "inst-alt",
      now: NOW,
    });
    expect(viaSeed.instances[0]).toMatchObject({ instanceId: "inst-alt", created: 0, updated: 5 });
  });

  test("ensureDefaultStudioInstance è idempotente; senza --user vale per tutti gli utenti", () => {
    const tdb = tempDb();
    tdb.seedUsers([{ id: "user-a", name: "Alice", email: "alice@example.com" }]);
    const src = makeFixtureCorpus();

    expect(ensureDefaultStudioInstance(tdb.db, { userId: "user-a", now: NOW })).toBe(
      "inst-studio-user-a",
    );
    expect(ensureDefaultStudioInstance(tdb.db, { userId: "user-a", now: NOW })).toBe(
      "inst-studio-user-a",
    );
    expect(
      tdb.db.select().from(instances).where(eq(instances.id, "inst-studio-user-a")).all(),
    ).toHaveLength(1);

    // Utenti seminati dopo: il seed senza --user crea l'istanza per ciascuno.
    const tdb2 = tempDb();
    tdb2.seedUsers();
    const result = seedStudioCorpus(tdb2.db, {
      srcDir: src,
      dataDir: tdb2.dataDir,
      now: NOW,
    });
    expect(result.instances.map((entry) => [entry.instanceId, entry.userId, entry.created])).toEqual([
      ["inst-studio-user-a", "user-a", 5],
      ["inst-studio-user-b", "user-b", 5],
    ]);
  });

  test("CLI: argomenti --src, --instance, --user, --data (e forma con `=`)", () => {
    const env = { STUDIO_CORPUS_DIR: "C:/corpus/default" };
    expect(parseCliArgs([], env)).toEqual({
      srcDir: path.resolve("C:/corpus/default"),
    });
    expect(parseCliArgs([], {})).toEqual({
      srcDir: path.resolve("C:/Users/gabri/APP/code-teacher/data/lessons"),
    });
    expect(
      parseCliArgs(["--src", "/tmp/corpus", "--instance", "inst-x", "--user", "user-a", "--data", "/tmp/data"], env),
    ).toEqual({
      srcDir: path.resolve("/tmp/corpus"),
      instanceId: "inst-x",
      userId: "user-a",
      dataDir: path.resolve("/tmp/data"),
    });
    expect(
      parseCliArgs(["--src=/tmp/corpus", "--instance=inst-y", "--user=user-b", "--data=/tmp/data"], env),
    ).toEqual({
      srcDir: path.resolve("/tmp/corpus"),
      instanceId: "inst-y",
      userId: "user-b",
      dataDir: path.resolve("/tmp/data"),
    });
  });
});
