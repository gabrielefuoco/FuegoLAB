/**
 * Guardia del confine SQLite (ticket 145, `docs/spec/09-soglie-sqlite.md`).
 *
 * Regola: **mai specificità SQLite sparse fuori da `server/src/core/db/` e dalle migration.**
 * Il passaggio a Postgres costa quanto il dialetto che è uscito dal Core: ogni `PRAGMA`,
 * `new Database(...)` o `sqliteTable(` in un service è una riga da riscrivere a mano.
 *
 * Il test scansiona `server/src`, `plugins/<id>/server` e `shared/src`, e fallisce elencando **tutte**
 * le violazioni (`file:line`, pattern, riga di codice), non solo la prima. L'allowlist è per
 * **path** — mai per parola chiave, altrimenti basterebbe un commento per aggirarla.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";

/** Root del repo: `server/src/core/db/__tests__/` → cinque livelli su. */
export const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..", "..", "..");

export interface SqlitePattern {
  /** Etichetta stabile, usata nel report. */
  readonly id: string;
  readonly regex: RegExp;
  readonly why: string;
}

/**
 * I dialetti che legano il codice a SQLite (o al suo driver). Ognuno è specifico di un motore:
 * su Postgres non esiste, e chi lo scrive fuori dal Core crea lavoro di migrazione a mano.
 */
export const SQLITE_PATTERNS: readonly SqlitePattern[] = [
  {
    id: "PRAGMA ",
    regex: /\bPRAGMA\s/,
    why: "configurazione del motore: appartiene all'apertura della connessione (core/db/client.ts).",
  },
  {
    id: 'from "bun:sqlite"',
    regex: /\bfrom\s+["']bun:sqlite["']/,
    why: "driver del motore: solo core/db (e i test che creano un DB temporaneo) possono importarlo.",
  },
  {
    id: "drizzle-orm/bun-sqlite",
    regex: /["']drizzle-orm\/bun-sqlite(\/migrator)?["']/,
    why: "adapter Drizzle legato al driver: unico punto di sostituzione in caso di passaggio a Postgres.",
  },
  {
    id: "new Database(",
    regex: /\bnew\s+Database\s*\(/,
    why: "la connessione si apre in core/db: fuori da lì sfugge al composition root e a busy_timeout.",
  },
  {
    id: "sqliteTable(",
    regex: /\bsqliteTable\s*\(/,
    why: "DDL del motore: vive in core/db/schema.ts o plugins/*/server/schema.ts.",
  },
  {
    id: ".sqlite.exec(",
    regex: /\.sqlite\s*\.\s*exec\s*\(/,
    why: "l'handle grezzo non esce dal Core: nei service si usa Drizzle, non SQL del motore.",
  },
  {
    id: "VACUUM INTO",
    regex: /\bVACUUM\s+INTO\b/i,
    why: "snapshot pre-migration: appartiene a core/db/migrationGuard.ts.",
  },
];

interface AllowlistEntry {
  /** Glob relativo alla root del repo, separatore `/`. */
  readonly pattern: string;
  readonly why: string;
}

/** Eccezioni legittime: per path, ognuna con la ragione scritta (vedi `09-soglie-sqlite.md` §3). */
export const ALLOWLIST: readonly AllowlistEntry[] = [
  {
    pattern: "server/src/core/db/**",
    why: "È il posto dove si parla SQLite: client, migrate, migrationGuard (VACUUM INTO), schema Drizzle.",
  },
  {
    pattern: "plugins/*/server/schema.ts",
    why: "Schema Drizzle del dominio: sqliteTable qui è obbligatorio, e la migrazione tocca solo questi file.",
  },
  {
    pattern: "**/__tests__/**",
    why: "I test aprono DB temporanei (:memory:, mkdtemp) e verificano i PRAGMA: usano bun:sqlite per costruire lo scenario.",
  },
  {
    pattern: "server/src/core/testing/**",
    why: "Harness condiviso dei test (createTestDb, fakeApp): apre e configura DB temporanei una volta per tutte.",
  },
  {
    pattern: "scripts/**",
    why: "Script operativi fuori dal processo (backup.sh usa la CLI sqlite3 con .backup + PRAGMA integrity_check).",
  },
  {
    pattern: "sandbox/**",
    why: "Processo separato (sandbox delle sessioni Pi): non condivide la connessione del Core e non ha un db Drizzle.",
  },
  {
    pattern: "supervisor/**",
    why: "Processo separato di supervisione: stessa ragione della sandbox, nessuna connessione condivisa col Core.",
  },
];

/** Directory che non fanno parte del codice da guardare. */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".git",
  ".cache",
  ".turbo",
  "drizzle", // migration SQL: fuori dalla scansione per costruzione
]);

const SCANNED_EXTENSIONS = new Set([".ts", ".tsx"]);

const DEFAULT_ROOTS = ["server/src", "plugins/*/server", "shared/src"] as const;

/** Glob → RegExp: `*` = un segmento, `**` = zero o più segmenti. */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        i += 1;
        if (glob[i + 1] === "/") {
          i += 1;
          out += "(?:[^/]+/)*";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

export function toPosix(relativePath: string): string {
  return relativePath.split(path.sep).join("/");
}

export function matchedAllowlistEntry(
  relativePath: string,
  allowlist: readonly AllowlistEntry[] = ALLOWLIST,
): AllowlistEntry | undefined {
  return allowlist.find((entry) => globToRegExp(entry.pattern).test(relativePath));
}

export interface Violation {
  /** Path relativo alla root del repo, separatore `/`. */
  file: string;
  line: number;
  patternId: string;
  text: string;
}

export interface ScanReport {
  violations: Violation[];
  scannedFiles: number;
  allowlistedFiles: number;
  roots: string[];
}

export interface ScanOptions {
  repoRoot?: string;
  roots?: readonly string[];
  allowlist?: readonly AllowlistEntry[];
  patterns?: readonly SqlitePattern[];
}

/** Espande `plugins/<id>/server`: un `*` = una directory di primo livello. */
function resolveRoots(repoRoot: string, specs: readonly string[]): string[] {
  const resolved: string[] = [];
  for (const spec of specs) {
    const segments = spec.split("/");
    let current = [repoRoot];
    for (const segment of segments) {
      const next: string[] = [];
      for (const base of current) {
        if (!segment.includes("*")) {
          const candidate = path.join(base, segment);
          if (fs.existsSync(candidate)) next.push(candidate);
          continue;
        }
        const matcher = globToRegExp(segment);
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(base, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          if (matcher.test(entry.name)) next.push(path.join(base, entry.name));
        }
      }
      current = next;
    }
    resolved.push(...current);
  }
  return resolved;
}

function walkDirectory(dir: string, files: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkDirectory(full, files);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SCANNED_EXTENSIONS.has(path.extname(entry.name))) continue;
    files.push(full);
  }
}

/** Scansiona le root e restituisce **tutte** le violazioni fuori dall'allowlist. */
export function scanSqliteBoundary(options: ScanOptions = {}): ScanReport {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const rootSpecs = options.roots ?? DEFAULT_ROOTS;
  const allowlist = options.allowlist ?? ALLOWLIST;
  const patterns = options.patterns ?? SQLITE_PATTERNS;

  const violations: Violation[] = [];
  let scannedFiles = 0;
  let allowlistedFiles = 0;

  const roots = resolveRoots(repoRoot, rootSpecs);
  for (const root of roots) {
    const files: string[] = [];
    walkDirectory(root, files);
    for (const file of files) {
      const relative = toPosix(path.relative(repoRoot, file));
      if (matchedAllowlistEntry(relative, allowlist)) {
        allowlistedFiles += 1;
        continue;
      }
      scannedFiles += 1;
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((text, index) => {
        for (const pattern of patterns) {
          if (!pattern.regex.test(text)) continue;
          violations.push({
            file: relative,
            line: index + 1,
            patternId: pattern.id,
            text: text.trim(),
          });
        }
      });
    }
  }

  return {
    violations,
    scannedFiles,
    allowlistedFiles,
    roots: roots.map((root) => toPosix(path.relative(repoRoot, root))),
  };
}

/** Report multilinea: `file:line  [pattern]  codice`. Stringa vuota se non c'è nulla. */
export function formatViolations(violations: readonly Violation[]): string {
  if (violations.length === 0) return "";
  const lines = violations.map(
    (violation) =>
      `${violation.file}:${violation.line}  [${violation.patternId}]  ${violation.text}`,
  );
  return [
    `${violations.length} specificità SQLite fuori dall'allowlist:`,
    ...lines,
    "",
    "Sposta il codice in server/src/core/db/, oppure aggiungi una voce motivata all'ALLOWLIST",
    "di server/src/core/db/__tests__/sqliteBoundary.test.ts (vedi docs/spec/09-soglie-sqlite.md §3).",
  ].join("\n");
}

describe("confine SQLite (docs/spec/09-soglie-sqlite.md)", () => {
  test("nessuna specificità SQLite fuori dall'allowlist in server/src, plugins/*/server, shared/src", () => {
    const report = scanSqliteBoundary();

    // Guardia di sanità: se la scansione non trova file, il test passerebbe per il motivo sbagliato.
    // I root dei plugin si ricavano dalla cartella, non da un elenco scritto a mano: aggiungere
    // un'app (ticket 133) non deve richiedere di modificare questo test.
    expect(report.scannedFiles).toBeGreaterThan(50);
    expect(report.roots).toContain("server/src");
    expect(report.roots).toContain("shared/src");
    const pluginRoots = fs
      .readdirSync(path.join(REPO_ROOT, "plugins"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .filter((entry) =>
        fs.existsSync(path.join(REPO_ROOT, "plugins", entry.name, "server")),
      )
      .map((entry) => `plugins/${entry.name}/server`)
      .sort();
    expect(pluginRoots.length).toBeGreaterThan(0);
    expect(report.roots.filter((root) => root.startsWith("plugins/"))).toEqual(pluginRoots);

    // Elenco completo, non solo la prima violazione.
    expect(formatViolations(report.violations)).toBe("");
  });

  test("ogni voce dell'allowlist ha una motivazione scritta e un pattern di path", () => {
    for (const entry of ALLOWLIST) {
      expect(entry.why.length).toBeGreaterThan(20);
      expect(entry.pattern).not.toBe("");
      // Mai eccezioni per parola chiave o per singola riga.
      expect(entry.pattern).toMatch(/\*|\./);
    }
  });

  test("una violazione finta in un file temporaneo viene rilevata, con file:line", () => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite-boundary-"));
    try {
      const serviceDir = path.join(sandbox, "server", "src", "core", "chat");
      fs.mkdirSync(serviceDir, { recursive: true });
      fs.writeFileSync(
        path.join(serviceDir, "fakeChatService.ts"),
        [
          'import { Database } from "bun:sqlite";', // 1
          'import { drizzle } from "drizzle-orm/bun-sqlite";', // 2
          "", // 3
          "export function open() {", // 4
          '  const sqlite = new Database(":memory:");', // 5
          '  sqlite.exec("PRAGMA journal_mode = WAL;");', // 6
          "  return sqlite;", // 7
          "}", // 8
          "", // 9
          "export const fake = sqliteTable(\"fake\", { id: text(\"id\") });", // 10
          'export const backup = () => db.sqlite.exec("VACUUM INTO \'x.db\'");', // 11
          "",
        ].join("\n"),
      );

      const report = scanSqliteBoundary({ repoRoot: sandbox, roots: ["server/src"] });

      expect(report.violations.map((violation) => `${violation.line}:${violation.patternId}`)).toEqual([
        '1:from "bun:sqlite"',
        "2:drizzle-orm/bun-sqlite",
        "5:new Database(",
        "6:PRAGMA ",
        "10:sqliteTable(",
        "11:.sqlite.exec(",
        "11:VACUUM INTO",
      ]);

      const formatted = formatViolations(report.violations);
      expect(formatted).toContain("server/src/core/chat/fakeChatService.ts:1");
      expect(formatted).toContain("server/src/core/chat/fakeChatService.ts:11");
      expect(formatted).toContain("7 specificità SQLite fuori dall'allowlist");
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  });

  test("l'eccezione è per path: lo stesso contenuto dentro core/db non è una violazione", () => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite-boundary-"));
    try {
      const dbDir = path.join(sandbox, "server", "src", "core", "db");
      const schemaDir = path.join(sandbox, "plugins", "fitness", "server");
      fs.mkdirSync(dbDir, { recursive: true });
      fs.mkdirSync(schemaDir, { recursive: true });
      const offending = [
        'import { Database } from "bun:sqlite";',
        'sqlite.exec("PRAGMA busy_timeout = 5000;");',
        'const s = sqliteTable("t", {});',
      ].join("\n");
      fs.writeFileSync(path.join(dbDir, "client.ts"), offending);
      fs.writeFileSync(path.join(schemaDir, "schema.ts"), offending);

      const report = scanSqliteBoundary({
        repoRoot: sandbox,
        roots: ["server/src", "plugins/*/server"],
      });

      expect(report.violations).toEqual([]);
      expect(report.allowlistedFiles).toBe(2);
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  });

  test("i seed dei plugin non sono in allowlist: usano solo Drizzle", () => {
    // Verificato: seedBase.ts / seedCrea.ts non importano bun:sqlite. Se un giorno servisse,
    // l'eccezione va aggiunta con la motivazione, non di nascosto.
    expect(matchedAllowlistEntry("plugins/fitness/server/seed/seedBase.ts")).toBeUndefined();
    expect(matchedAllowlistEntry("plugins/fitness/server/seed/seedCrea.ts")).toBeUndefined();
    // Mentre le eccezioni vere restano riconosciute.
    expect(matchedAllowlistEntry("server/src/core/db/client.ts")?.pattern).toBe("server/src/core/db/**");
    expect(matchedAllowlistEntry("plugins/books/server/schema.ts")?.pattern).toBe(
      "plugins/*/server/schema.ts",
    );
    expect(matchedAllowlistEntry("server/src/core/chat/chatService.ts")).toBeUndefined();
  });
});
