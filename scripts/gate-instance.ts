#!/usr/bin/env bun
/**
 * Gate "istanza" (ticket 180).
 *
 * Prova, su una **copia temporanea** del repo, che un plugin nuovo può dichiarare la
 * propria **istanza di default** e usare `instanceId` per lo scope dei dati **senza
 * toccare `server/src/core/` né `web/src/core/`** (a parte i due registry generati):
 *
 * 1. copia il repo in una cartella temporanea (senza `node_modules`, `.git`, `data`);
 * 2. materializza il plugin di prova `journal` da `scripts/fixtures/gate-instance/plugins/`;
 * 3. `bun install`, `bun run plugins:gen`, `bun run typecheck`;
 * 4. esegue il controllo runtime (`gate-check.ts`): il plugin è scoperto dal registry
 *    generato, il Core registra la sua istanza di default (`defaultInstanceName`), al primo
 *    uso l'istanza nasce col nome dichiarato, i dati sono scoped su `instanceId`, A e B
 *    condividono lo stesso diario, C riceve 404;
 * 5. verifica che **nessun file** sotto `server/src/core/` o `web/src/core/` sia cambiato.
 *
 * Uso: `bun run gate:instance`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = path.resolve(import.meta.dir, "..");
const FIXTURE = path.join(ROOT, "scripts", "fixtures", "gate-instance");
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
 * L'unica configurazione oltre alla cartella del plugin: server e web dichiarano la
 * dipendenza workspace (come `bun add @fuegolab/plugin-journal`). Non è core: sono manifest.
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

function readRequired(file: string): string {
  if (!fs.existsSync(file)) {
    throw new Error(`File mancante dopo la generazione: ${file}`);
  }
  return fs.readFileSync(file, "utf8");
}

function main(): void {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-gate-instance-"));
  const copy = path.join(temp, "repo");

  try {
    console.log(`[gate-instance] copia del repo in ${copy}`);
    copyRepo(copy);

    const before = new Map<string, Map<string, string>>();
    for (const dir of CORE_DIRS) before.set(dir, snapshot(path.join(copy, dir)));

    console.log("[gate-instance] materializzo plugins/journal dal fixture");
    fs.cpSync(path.join(FIXTURE, "plugins"), path.join(copy, "plugins"), { recursive: true });

    // Controllo di sanità del fixture: la dichiarazione sta nel plugin (manifest + server).
    const serverSource = readRequired(path.join(copy, "plugins", "journal", "server", "index.ts"));
    const webManifest = readRequired(path.join(copy, "plugins", "journal", "web", "manifest.ts"));
    if (!serverSource.includes('defaultInstanceName: "Il mio diario"')) {
      throw new Error("Il plugin journal non dichiara defaultInstanceName lato server");
    }
    if (!webManifest.includes('defaultInstanceName: "Il mio diario"')) {
      throw new Error("Il plugin journal non dichiara defaultInstanceName nel manifest web");
    }

    declareWorkspaceDependency(copy, "@fuegolab/plugin-journal");

    console.log("[gate-instance] bun install");
    run(copy, ["bun", "install", "--silent"]);

    console.log("[gate-instance] bun run plugins:gen");
    run(copy, ["bun", "run", "plugins:gen"]);

    const serverRegistry = readRequired(path.join(copy, GENERATED_FILES[0]!));
    if (!serverRegistry.includes("@fuegolab/plugin-journal/server")) {
      throw new Error("Il registry server generato non include il plugin journal");
    }
    const webRegistry = readRequired(path.join(copy, "web", "src", "apps", "generated.ts"));
    if (!webRegistry.includes("@fuegolab/plugin-journal/web")) {
      throw new Error("Il registry web generato non include il plugin journal");
    }

    // Il controllo runtime diventa uno script della copia (non del repo): usa il registry
    // generato, le migration del plugin e le rotte vere del Core.
    fs.copyFileSync(
      path.join(FIXTURE, "gate-check.ts"),
      path.join(copy, "scripts", "__gate_instance_check.ts"),
    );

    console.log("[gate-instance] bun run typecheck");
    run(copy, ["bun", "run", "typecheck"]);

    console.log("[gate-instance] controllo runtime (istanza di default + instanceId)");
    run(copy, ["bun", "run", "scripts/__gate_instance_check.ts"]);

    console.log("[gate-instance] test del contratto istanze e del registry generato");
    run(copy, [
      "bun",
      "test",
      "server/src/core/instances/__tests__/defaults.test.ts",
      "scripts/__tests__/genPluginRegistry.test.ts",
    ]);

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
          `Il gate ha toccato il core: ${legit.join(", ")}. Un plugin nuovo non deve modificare server/src/core o web/src/core.`,
        );
      }
    }

    console.log(
      "[gate-instance] OK: un plugin nuovo dichiara la sua istanza di default e usa instanceId senza toccare il core.",
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(
      `[gate-instance] FALLITO: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
