#!/usr/bin/env bun
/**
 * Gate "quarta app" (ticket 133).
 *
 * Prova, su una **copia temporanea** del repo, che aggiungere un'app non richiede di
 * toccare il core:
 *
 * 1. copia questo repo in una cartella temporanea (senza `node_modules`, `.git`, `data`);
 * 2. materializza il plugin di prova `notes` da `scripts/fixtures/fourth-app/plugins/`;
 * 3. `bun install` (collega il workspace), `bun run plugins:gen`, `bun run typecheck`, `bun test`;
 * 4. verifica che **nessun file** sotto `server/src/core/` o `web/src/core/` sia cambiato
 *    e che i soli file generati siano i due registry.
 *
 * La copia temporanea evita di sporcare il working tree con un plugin che non fa parte
 * del prodotto. Uso: `bun run gate:fourth-app`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = path.resolve(import.meta.dir, "..");
const FIXTURE = path.join(ROOT, "scripts", "fixtures", "fourth-app");
const EXCLUDED = new Set(["node_modules", ".git", "data", "dist", "backups", "public", ".scratch"]);
const CORE_DIRS = [
  path.join("server", "src", "core"),
  path.join("web", "src", "core"),
];
const GENERATED_FILES = [
  path.join("server", "src", "core", "registry", "generated.ts"),
  path.join("web", "src", "apps", "generated.ts"),
];

function copyRepo(destination: string): void {
  fs.cpSync(ROOT, destination, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(ROOT, source);
      if (relative === "") return true;
      const [top] = relative.split(path.sep);
      if (EXCLUDED.has(top!)) return false;
      if (relative.endsWith(".db") || relative.endsWith(".db-wal") || relative.endsWith(".db-shm")) {
        return false;
      }
      if (relative.endsWith(".pdf")) return false;
      return true;
    },
  });
}

function snapshot(directory: string): Map<string, string> {
  const hashes = new Map<string, string>();
  if (!fs.existsSync(directory)) return hashes;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const absolute = path.join(entry.parentPath ?? directory, entry.name);
    const relative = path.relative(directory, absolute);
    hashes.set(relative, createHash("sha256").update(fs.readFileSync(absolute)).digest("hex"));
  }
  return hashes;
}

function run(cwd: string, args: string[]): void {
  const result = Bun.spawnSync(args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
  if (result.exitCode !== 0) {
    throw new Error(`Comando fallito (exit ${result.exitCode}): ${args.join(" ")}`);
  }
}

/**
 * L'unica riga di configurazione che serve oltre alla cartella del plugin: server e web
 * devono dichiarare la dipendenza workspace, esattamente come fa `bun add
 * @fuegolab/plugin-x` (i pacchetti non si auto-collegano). Non è core: sono manifest.
 */
function declareWorkspaceDependency(repo: string, pkgName: string): void {
  for (const workspace of ["server", "web"]) {
    const manifestPath = path.join(repo, workspace, "package.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      dependencies: Record<string, string>;
    };
    manifest.dependencies[pkgName] = "workspace:*";
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }
}

function main(): void {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-fourth-app-"));
  const copy = path.join(temp, "repo");

  try {
    console.log(`[gate] copia del repo in ${copy}`);
    copyRepo(copy);

    const before = new Map<string, Map<string, string>>();
    for (const dir of CORE_DIRS) before.set(dir, snapshot(path.join(copy, dir)));

    console.log("[gate] materializzo plugins/notes dal fixture");
    fs.cpSync(path.join(FIXTURE, "plugins"), path.join(copy, "plugins"), { recursive: true });

    // Come `bun add @fuegolab/plugin-notes` in server e web: nessuna modifica al codice.
    declareWorkspaceDependency(copy, "@fuegolab/plugin-notes");

    console.log("[gate] bun install");
    run(copy, ["bun", "install", "--silent"]);

    console.log("[gate] bun run plugins:gen");
    run(copy, ["bun", "run", "plugins:gen"]);

    const registry = fs.readFileSync(path.join(copy, GENERATED_FILES[0]!), "utf8");
    if (!registry.includes("@fuegolab/plugin-notes/server")) {
      throw new Error("Il registry generato non include il plugin notes");
    }

    console.log("[gate] bun run typecheck");
    run(copy, ["bun", "run", "typecheck"]);

    console.log("[gate] bun test");
    run(copy, ["bun", "test"]);

    for (const dir of CORE_DIRS) {
      const after = snapshot(path.join(copy, dir));
      const previous = before.get(dir)!;
      const changed = new Set<string>();
      for (const [file, hash] of after) {
        if (previous.get(file) !== hash) changed.add(file);
      }
      for (const file of previous.keys()) {
        if (!after.has(file)) changed.add(file);
      }
      const legit = [...changed].filter(
        (file) => !GENERATED_FILES.includes(path.join(dir, file)),
      );
      if (legit.length > 0) {
        throw new Error(
          `Il gate ha toccato il core: ${legit.join(", ")}. Aggiungere un'app non deve modificare il core.`,
        );
      }
    }

    console.log("[gate] OK: quarta app aggiunta senza toccare server/src/core o web/src/core.");
  } finally {
    // Il gate non tocca il working tree, ma non deve lasciare cartelle temporanee in giro.
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(
      `[gate] FALLITO: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
