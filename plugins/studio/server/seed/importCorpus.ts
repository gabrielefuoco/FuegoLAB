import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { stripArtifactFrontmatter } from "@fuegolab/shared/artifacts";
import { resolveArtifactProperties } from "@core/artifacts/frontmatter";
import { artifactAbsolutePath } from "@core/artifacts/paths";
import { saveArtifact } from "@core/artifacts/store";
import { db as defaultDb, useLegacyDefaultDb } from "@core/db/client";
import { ensureWorkspace, workspaceDirFor } from "@core/workspace/paths";

/**
 * Import del corpus code-teacher (ticket 206) negli artefatti di Studio.
 *
 * Il sito statico `code-teacher` resta dov'è: qui si fa **una conversione di file**, non un
 * turno dell'agente (nessun LLM). Per ogni lezione del corpus si scrive un artefatto nel
 * workspace dell'istanza Studio con il **frontmatter ricavato** dal file stesso
 * (`title` dal primo H1, `order` dal prefisso numerico, `tags` dalla sezione, `date` dal
 * mtime, `status: pubblicata`), poi lo si registra con lo `store` del Core
 * (`resolveArtifactProperties` + `saveArtifact`), che rilegge il frontmatter dal file.
 *
 * Mappatura sorgente → artefatto:
 * - `data/lessons/00-python-base/01-nomi.md` → `studio/00-python-base/01-nomi.md`
 *   (la cartella della sezione tiene il nome intero, prefisso compreso: ordina anche nel
 *   pannello File; il tag è lo slug senza prefisso, `python-base`);
 * - un `.md` non numerato dentro una sezione → `studio/00-python-base/extra.md` (senza `order`);
 * - un `.md` sciolto in radice (`data/lessons/01-intro.md`) → `studio/01-intro.md`
 *   (niente cartella di sezione, niente tag; `order` dal prefisso se c'è);
 * - ogni altro file (le `img/…` accanto, ma anche allegati) si copia nella **stessa**
 *   struttura relativa sotto `studio/…`: i riferimenti relativi del markdown restano intatti.
 *
 * Idempotente: il path è l'identità dell'artefatto (`saveArtifact` fa upsert su
 * `(instanceId, path)`), i file si riscrivono solo se il contenuto cambia, le immagini si
 * ricopiano solo se i byte cambiano. Rieseguire non duplica né righe né file.
 *
 * Fuori dal core come gli altri seed (`useLegacyDefaultDb`): l'istanza di default «Studio»
 * nasce qui con l'id deterministico `inst-studio-<userId>` (lo stesso che usa
 * `ensureDefaultInstance` del Core), così il server la ritrova già pronta.
 */

export const DEFAULT_STUDIO_INSTANCE_NAME = "Studio";
export const DEFAULT_STUDIO_APP_ID = "studio";
export const DEFAULT_STUDIO_AGENT_ID = "insegnante";
/** La cartella degli artefatti di Studio nel workspace dell'istanza. */
export const STUDIO_ARTIFACT_FOLDER = "studio";

/** Lo stato con cui il corpus importato nasce: le lezioni esistenti sono già pubblicate. */
const IMPORTED_STATUS = "pubblicata" as const;

/** Data di default del corpus code-teacher (override con `--src` o `STUDIO_CORPUS_DIR`). */
export const DEFAULT_CORPUS_DIR = "C:/Users/gabri/APP/code-teacher/data/lessons";

export type StudioSeedDatabase = typeof defaultDb;

export function defaultCorpusDir(
  source: Record<string, string | undefined> = process.env,
): string {
  const override = source.STUDIO_CORPUS_DIR?.trim();
  if (override) return path.resolve(override);
  return path.resolve(DEFAULT_CORPUS_DIR);
}

/** Una lezione del corpus, già mappata sull'artefatto che diventerà. */
export interface CorpusLesson {
  /** Il file sorgente (assoluto) in `data/lessons/`. */
  sourcePath: string;
  /** Path relativo alla radice del workspace (`studio/<sezione>/<file>.md`). */
  artifactPath: string;
  /** Cartella della sezione nel corpus (`00-python-base`), o `null` se il file è sciolto in radice. */
  section: string | null;
  /** I tag ricavati dalla sezione (`["python-base"]`), o `[]`. */
  tags: string[];
  /** L'`order` del frontmatter: il prefisso numerico del nome file, o `null`. */
  order: number | null;
  title: string;
  /** `AAAA-MM-GG` (mtime del sorgente). */
  date: string;
  /** Il documento senza l'eventuale frontmatter già presente nel sorgente. */
  body: string;
}

/** Un file di corredo (immagine, allegato): si copia, non diventa artefatto. */
export interface CorpusResource {
  sourcePath: string;
  /** Stesso percorso relativo sotto `studio/…`: i riferimenti `img/…` restano validi. */
  artifactPath: string;
}

export interface Corpus {
  lessons: CorpusLesson[];
  resources: CorpusResource[];
}

function sortedEntries(dir: string): fs.Dirent[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function isMarkdownFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown");
}

/** C'è almeno un markdown (anche in sottocartella) in questo albero? */
function containsMarkdown(dir: string): boolean {
  for (const entry of sortedEntries(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (containsMarkdown(full)) return true;
    } else if (entry.isFile() && isMarkdownFile(entry.name)) {
      return true;
    }
  }
  return false;
}

/** Lo slug della sezione per il tag: `00-python-base` → `python-base`. */
export function sectionSlugOf(sectionDir: string): string {
  return sectionDir.replace(/^\d+-/, "") || sectionDir;
}

/** `01-nomi-oggetti.md` → `1`; nessun prefisso → `null`. */
export function orderFromFileName(fileName: string): number | null {
  const base = path.basename(fileName, path.extname(fileName));
  const match = /^(\d+)-/.exec(base);
  if (!match?.[1]) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Il titolo di ripiego quando il documento non ha un H1: `03-senza-titolo.md` → `senza titolo`. */
export function titleFromFileName(fileName: string): string {
  const base = path.basename(fileName, path.extname(fileName));
  const withoutPrefix = base.replace(/^\d+-/, "");
  const cleaned = (withoutPrefix || base)
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || base || "Lezione";
}

/** Il `title` del frontmatter: il primo H1 del corpo, o dal nome del file se non c'è. */
export function extractLessonTitle(body: string, fileName: string): string {
  const match = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(body);
  const candidate = match?.[1]
    ?.replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return candidate || titleFromFileName(fileName);
}

/** La data del documento dal mtime del sorgente (`AAAA-MM-GG`), o da `now` se non è valida. */
export function dateFromMtime(sourcePath: string, now: Date): string {
  try {
    const mtime = fs.statSync(sourcePath).mtime;
    if (!Number.isNaN(mtime.getTime())) return mtime.toISOString().slice(0, 10);
  } catch {
    // cade su `now`
  }
  return now.toISOString().slice(0, 10);
}

function makeLesson(params: {
  sourcePath: string;
  artifactPath: string;
  section: string | null;
  tags: string[];
  now: Date;
}): CorpusLesson {
  const raw = fs.readFileSync(params.sourcePath, "utf8");
  const body = stripArtifactFrontmatter(raw).replace(/^\uFEFF/, "");
  const fileName = path.basename(params.sourcePath);
  return {
    sourcePath: params.sourcePath,
    artifactPath: params.artifactPath,
    section: params.section,
    tags: params.tags,
    order: orderFromFileName(fileName),
    title: extractLessonTitle(body, fileName),
    date: dateFromMtime(params.sourcePath, params.now),
    body,
  };
}

/**
 * Legge il corpus e lo mappa sugli artefatti (nessuna scrittura, nessun DB): le sezioni
 * sono le cartelle con almeno un `.md` (o col prefisso `NN-`); le cartelle senza markdown
 * (tipo `img/`) sono solo risorse da copiare.
 */
export function collectCorpus(srcDir: string, options: { now?: Date } = {}): Corpus {
  const root = path.resolve(srcDir);
  const now = options.now ?? new Date();
  const lessons: CorpusLesson[] = [];
  const resources: CorpusResource[] = [];

  const collectTree = (
    absDir: string,
    artifactBase: string,
    section: string | null,
    tags: string[],
  ): void => {
    for (const entry of sortedEntries(absDir)) {
      const abs = path.join(absDir, entry.name);
      const artifactPath = `${artifactBase}/${entry.name}`;
      if (entry.isDirectory()) {
        collectTree(abs, artifactPath, section, tags);
      } else if (entry.isFile()) {
        if (isMarkdownFile(entry.name)) {
          lessons.push(
            makeLesson({ sourcePath: abs, artifactPath, section, tags, now }),
          );
        } else {
          resources.push({ sourcePath: abs, artifactPath });
        }
      }
    }
  };

  for (const entry of sortedEntries(root)) {
    const abs = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const isSection = /^\d+-/.test(entry.name) || containsMarkdown(abs);
      if (isSection) {
        collectTree(
          abs,
          `${STUDIO_ARTIFACT_FOLDER}/${entry.name}`,
          entry.name,
          [sectionSlugOf(entry.name)],
        );
      } else {
        // Cartella di sole risorse in radice (`img/…`): stessa struttura sotto `studio/`.
        collectTree(abs, `${STUDIO_ARTIFACT_FOLDER}/${entry.name}`, null, []);
      }
    } else if (entry.isFile()) {
      const artifactPath = `${STUDIO_ARTIFACT_FOLDER}/${entry.name}`;
      if (isMarkdownFile(entry.name)) {
        // File sciolto in radice: nessuna sezione, nessun tag; l'`order` resta il prefisso.
        lessons.push(
          makeLesson({ sourcePath: abs, artifactPath, section: null, tags: [], now }),
        );
      } else {
        resources.push({ sourcePath: abs, artifactPath });
      }
    }
  }

  return { lessons, resources };
}

/** Il file dell'artefatto: frontmatter derivato in testa, poi il corpo così com'era. */
export function renderLessonFile(lesson: CorpusLesson): string {
  const lines = [
    "---",
    `title: ${JSON.stringify(lesson.title)}`,
    `date: ${lesson.date}`,
    `tags: [${lesson.tags.map((tag) => JSON.stringify(tag)).join(", ")}]`,
    `status: ${IMPORTED_STATUS}`,
  ];
  if (lesson.order !== null) lines.push(`order: ${lesson.order}`);
  lines.push("---", "");

  const body = lesson.body.replace(/^\uFEFF/, "").replace(/^\r?\n+/, "");
  const trailing = body === "" || body.endsWith("\n") ? "" : "\n";
  return `${lines.join("\n")}\n${body}${trailing}`;
}

export interface ImportCorpusOptions {
  corpus: Corpus;
  instanceId: string;
  /** Radice dei dati (i workspace stanno in `<DATA>/workspaces/<istanza>`). */
  dataDir?: string;
  /** Chi risulta autore degli artefatti (`createdBy`). Default: titolare dell'istanza, o `import`. */
  ownerUserId?: string;
  now?: Date;
}

export interface ImportCorpusSummary {
  instanceId: string;
  workspaceDir: string;
  lessons: number;
  /** Artefatti creati ex novo (prima volta). */
  created: number;
  /** Artefatti già presenti, aggiornati sullo stesso path (nessun duplicato). */
  updated: number;
  /** File di lezione scritti su disco perché nuovi o cambiati. */
  written: number;
  /** File di lezione identici a quelli già nel workspace: non riscritti. */
  unchanged: number;
  /** File di corredo (immagini/allegati) visti nel corpus. */
  resources: number;
  /** File di corredo copiati perché nuovi o cambiati. */
  copied: number;
  /** Voci scartate (path non valido dentro il workspace). */
  skipped: number;
}

function ownerOfInstance(
  db: StudioSeedDatabase,
  instanceId: string,
  hint?: string,
): string {
  if (hint) return hint;
  const rows = db.all<{ user_id: string }>(
    sql`SELECT user_id FROM instance_members WHERE instance_id = ${instanceId} AND role = 'owner' LIMIT 1`,
  );
  return rows[0]?.user_id ?? "import";
}

/**
 * Scrive il corpus nel workspace dell'istanza e registra ogni lezione come artefatto.
 *
 * Il frontmatter lo scrive `renderLessonFile` nel file; le proprietà le rilegge il Core
 * (`resolveArtifactProperties`) dal file appena scritto, quindi la riga è la copia
 * indicizzata di ciò che una persona legge. Nessuna notifica: un import di decine di file
 * non è un evento da campanello.
 */
export function importCorpusIntoInstance(
  db: StudioSeedDatabase,
  options: ImportCorpusOptions,
): ImportCorpusSummary {
  const now = options.now ?? new Date();
  const workspaceDir = ensureWorkspace(options.instanceId, options.dataDir);
  const createdBy = ownerOfInstance(db, options.instanceId, options.ownerUserId);

  const summary: ImportCorpusSummary = {
    instanceId: options.instanceId,
    workspaceDir,
    lessons: 0,
    created: 0,
    updated: 0,
    written: 0,
    unchanged: 0,
    resources: 0,
    copied: 0,
    skipped: 0,
  };

  for (const resource of options.corpus.resources) {
    const absolute = artifactAbsolutePath(workspaceDir, resource.artifactPath);
    if (!absolute) {
      summary.skipped += 1;
      continue;
    }
    const bytes = fs.readFileSync(resource.sourcePath);
    const existing =
      fs.existsSync(absolute) && fs.statSync(absolute).isFile()
        ? fs.readFileSync(absolute)
        : null;
    summary.resources += 1;
    if (existing && existing.equals(bytes)) continue;
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, bytes);
    summary.copied += 1;
  }

  for (const lesson of options.corpus.lessons) {
    const absolute = artifactAbsolutePath(workspaceDir, lesson.artifactPath);
    if (!absolute) {
      summary.skipped += 1;
      continue;
    }
    const content = renderLessonFile(lesson);
    const existing = fs.existsSync(absolute)
      ? fs.readFileSync(absolute, "utf8")
      : null;
    summary.lessons += 1;
    if (existing === content) {
      summary.unchanged += 1;
    } else {
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, content, "utf8");
      summary.written += 1;
    }

    // Il file comanda: le proprietà si rileggono dal frontmatter appena scritto.
    const resolved = resolveArtifactProperties({
      absolutePath: absolute,
      kind: "md",
      relativePath: lesson.artifactPath,
      now,
    });
    const { created } = saveArtifact(db, {
      instanceId: options.instanceId,
      appId: DEFAULT_STUDIO_APP_ID,
      path: lesson.artifactPath,
      kind: "md",
      title: resolved.title,
      date: resolved.date,
      tags: resolved.tags,
      status: resolved.status,
      order: resolved.order,
      frontmatter: resolved.raw,
      createdByKind: "user",
      createdBy,
      now: () => now,
    });
    if (created) summary.created += 1;
    else summary.updated += 1;
  }

  return summary;
}

/**
 * Crea (se manca) l'istanza di default «Studio» dell'utente, con l'Insegnante come agente
 * e l'utente come titolare. Idempotente. Stesso id deterministico del Core
 * (`inst-studio-<userId>`): il server la ritrova già pronta. Le tabelle sono del Core e
 * qui si scrivono con SQL parametrizzato, come gli altri seed CLI.
 */
export function ensureDefaultStudioInstance(
  db: StudioSeedDatabase,
  params: { userId: string; now?: Date },
): string {
  const instanceId = `inst-${DEFAULT_STUDIO_APP_ID}-${params.userId}`;
  const now = params.now ?? new Date();
  db.run(sql`
    INSERT INTO instances (id, app_id, name, created_at)
    VALUES (${instanceId}, ${DEFAULT_STUDIO_APP_ID}, ${DEFAULT_STUDIO_INSTANCE_NAME}, ${now.getTime()})
    ON CONFLICT (id) DO NOTHING
  `);
  db.run(sql`
    INSERT INTO instance_agents (instance_id, agent_id, name, sort)
    VALUES (${instanceId}, ${DEFAULT_STUDIO_AGENT_ID}, NULL, 0)
    ON CONFLICT DO NOTHING
  `);
  db.run(sql`
    INSERT INTO instance_members (instance_id, user_id, role)
    VALUES (${instanceId}, ${params.userId}, 'owner')
    ON CONFLICT DO NOTHING
  `);
  return instanceId;
}

export interface SeedStudioCorpusOptions {
  srcDir: string;
  dataDir?: string;
  /** Importa in questa istanza già esistente (nessuna istanza creata). */
  instanceId?: string;
  /** Limita la creazione dell'istanza di default a questo utente. */
  userId?: string;
  now?: Date;
}

export interface SeedStudioCorpusResult {
  srcDir: string;
  totalLessons: number;
  totalResources: number;
  instances: Array<Omit<ImportCorpusSummary, "instanceId"> & {
    instanceId: string;
    userId?: string;
  }>;
}

/**
 * Importa il corpus in un'istanza esplicita oppure, per ogni utente del DB, nella sua
 * istanza di default «Studio» (`inst-studio-<userId>`, creata qui se manca).
 */
export function seedStudioCorpus(
  db: StudioSeedDatabase,
  options: SeedStudioCorpusOptions,
): SeedStudioCorpusResult {
  const now = options.now ?? new Date();
  const corpus = collectCorpus(options.srcDir, { now });
  const instances: SeedStudioCorpusResult["instances"] = [];

  if (options.instanceId) {
    const summary = importCorpusIntoInstance(db, {
      corpus,
      instanceId: options.instanceId,
      ...(options.dataDir ? { dataDir: options.dataDir } : {}),
      ...(options.userId ? { ownerUserId: options.userId } : {}),
      now,
    });
    const { instanceId, ...rest } = summary;
    instances.push({ instanceId, ...rest, ...(options.userId ? { userId: options.userId } : {}) });
    return {
      srcDir: path.resolve(options.srcDir),
      totalLessons: corpus.lessons.length,
      totalResources: corpus.resources.length,
      instances,
    };
  }

  const users = options.userId
    ? [{ id: options.userId }]
    : db.all<{ id: string }>(sql`SELECT id FROM user ORDER BY id`);

  for (const user of users) {
    const instanceId = ensureDefaultStudioInstance(db, { userId: user.id, now });
    const summary = importCorpusIntoInstance(db, {
      corpus,
      instanceId,
      ...(options.dataDir ? { dataDir: options.dataDir } : {}),
      ownerUserId: user.id,
      now,
    });
    const { instanceId: id, ...rest } = summary;
    instances.push({ instanceId: id, userId: user.id, ...rest });
  }

  return {
    srcDir: path.resolve(options.srcDir),
    totalLessons: corpus.lessons.length,
    totalResources: corpus.resources.length,
    instances,
  };
}

export interface StudioSeedCliArgs {
  srcDir: string;
  instanceId?: string;
  userId?: string;
  dataDir?: string;
}

export function parseCliArgs(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
): StudioSeedCliArgs {
  let srcDir = defaultCorpusDir(env);
  let instanceId: string | undefined;
  let userId: string | undefined;
  let dataDir: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--src") {
      srcDir = path.resolve(argv[i + 1] ?? "");
      i += 1;
    } else if (arg.startsWith("--src=")) {
      srcDir = path.resolve(arg.slice("--src=".length));
    } else if (arg === "--instance") {
      instanceId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--instance=")) {
      instanceId = arg.slice("--instance=".length);
    } else if (arg === "--user") {
      userId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--user=")) {
      userId = arg.slice("--user=".length);
    } else if (arg === "--data") {
      dataDir = argv[i + 1] ? path.resolve(argv[i + 1] ?? "") : undefined;
      i += 1;
    } else if (arg.startsWith("--data=")) {
      dataDir = path.resolve(arg.slice("--data=".length));
    }
  }
  return {
    srcDir,
    ...(instanceId ? { instanceId } : {}),
    ...(userId ? { userId } : {}),
    ...(dataDir ? { dataDir } : {}),
  };
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!fs.existsSync(args.srcDir) || !fs.statSync(args.srcDir).isDirectory()) {
    console.error(`[studio seed] Cartella del corpus non trovata: ${args.srcDir}`);
    process.exit(1);
  }
  const handle = useLegacyDefaultDb();
  // Il DB legacy vive in `<DATA>/app.db`: se `--data` non è esplicito, il workspace sta
  // accanto al DB (o in `DATA_DIR`, quando c'è).
  const dataDir =
    args.dataDir ??
    (process.env.DATA_DIR?.trim()
      ? path.resolve(process.env.DATA_DIR.trim())
      : path.dirname(path.resolve(handle.path)));

  const result = seedStudioCorpus(handle.db, {
    srcDir: args.srcDir,
    dataDir,
    ...(args.instanceId ? { instanceId: args.instanceId } : {}),
    ...(args.userId ? { userId: args.userId } : {}),
  });

  if (result.instances.length === 0) {
    console.warn(
      "[studio seed] Nessun utente nel DB: nessuna istanza «Studio» creata. " +
        "Usa --instance <id> per un'istanza esistente.",
    );
  } else {
    for (const entry of result.instances) {
      console.log(
        `[studio seed] ${entry.instanceId}: ${entry.lessons} lezioni (${entry.created} nuovi artefatti, ` +
          `${entry.updated} già presenti), ${entry.resources} file di corredo (${entry.copied} copiati), ` +
          `${entry.written} file scritti, ${entry.unchanged} invariati` +
          (entry.skipped > 0 ? `, ${entry.skipped} scartati` : ""),
      );
    }
  }
}
