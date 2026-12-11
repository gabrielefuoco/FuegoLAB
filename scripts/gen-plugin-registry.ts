#!/usr/bin/env bun
/**
 * Generatore dei due registry dei plugin (ticket 133).
 *
 * La scoperta è **statica**: si leggono le cartelle in `plugins/` con un `package.json`
 * che esporta `./server` e `./web`, e si scrivono due file **committati**:
 *
 * - `server/src/core/registry/generated.ts` (`backendPluginSources`)
 * - `web/src/apps/generated.ts` (`discoveredFrontendApps`)
 *
 * Ogni plugin lato server esporta due cose: la **dichiarazione** `<id>BackendApp`
 * (`defineBackendApp(...)` senza db) e la **factory** `create<Id>BackendApp(options)`, che il
 * core chiama con lo scoped db del plugin (ticket 134).
 *
 * Il core importa solo i file generati: aggiungere un'app = creare `plugins/<id>/`,
 * `bun install`, `bun run plugins:gen`. Nessun file del core cambia a mano.
 *
 * Il file generato è deterministico (ordinato per cartella): il test
 * `scripts/__tests__/genPluginRegistry.test.ts` rigenera in memoria e fallisce se il
 * contenuto committato è disallineato.
 */
import fs from "node:fs";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dir, "..");
export const PLUGINS_DIR = path.join(REPO_ROOT, "plugins");
export const SERVER_REGISTRY_PATH = path.join(
  REPO_ROOT,
  "server",
  "src",
  "core",
  "registry",
  "generated.ts",
);
export const WEB_REGISTRY_PATH = path.join(
  REPO_ROOT,
  "web",
  "src",
  "apps",
  "generated.ts",
);

export interface DiscoveredPlugin {
  /** Nome della cartella in `plugins/` (`books`, `fitness`, `notes`). */
  dirName: string;
  /** Nome del pacchetto npm (`@fuegolab/plugin-books`). */
  pkgName: string;
  hasServer: boolean;
  hasWeb: boolean;
}

export interface BuildPluginRegistryOptions {
  /** Override per i test (cartella alternativa). */
  pluginsDir?: string;
  /** Aggiunge/rimuove voci: usato dai test e dal gate "quarta app". */
  extra?: readonly DiscoveredPlugin[];
}

const HEADER = [
  "// FILE GENERATO da scripts/gen-plugin-registry.ts — NON MODIFICARE A MANO.",
  "// Rigenera con `bun run plugins:gen`.",
  "// Il test scripts/__tests__/genPluginRegistry.test.ts fallisce se questo file è",
  "// disallineato rispetto a plugins/*.",
  "",
].join("\n");

/** `fitness-tools` -> `FitnessTools` (identificatore TypeScript stabile). */
export function toIdentifier(dirName: string): string {
  const camel = dirName
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return /^[0-9]/.test(camel) ? `P${camel}` : camel;
}

/** `books` -> `booksBackendApp`: l'istanza di dichiarazione esportata dal plugin. */
export function declarationName(plugin: DiscoveredPlugin): string {
  const identifier = toIdentifier(plugin.dirName);
  return `${identifier.charAt(0).toLowerCase()}${identifier.slice(1)}BackendApp`;
}

/** `books` -> `createBooksBackendApp`: la factory che riceve il `db` dal core. */
export function factoryName(plugin: DiscoveredPlugin): string {
  return `create${toIdentifier(plugin.dirName)}BackendApp`;
}

/** Legge `plugins/*` e restituisce i plugin scoperti, ordinati per cartella. */
export function discoverPlugins(pluginsDir: string = PLUGINS_DIR): DiscoveredPlugin[] {
  if (!fs.existsSync(pluginsDir)) return [];

  const discovered: DiscoveredPlugin[] = [];
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgPath = path.join(pluginsDir, entry.name, "package.json");
    if (!fs.existsSync(pkgPath)) continue;

    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      name?: string;
      exports?: Record<string, string>;
    };
    if (!pkg.name) continue;

    const hasServer = Boolean(pkg.exports?.["./server"]);
    const hasWeb = Boolean(pkg.exports?.["./web"]);
    if (!hasServer && !hasWeb) {
      throw new Error(
        `Plugin "${entry.name}": package.json senza exports "./server" né "./web"`,
      );
    }

    discovered.push({ dirName: entry.name, pkgName: pkg.name, hasServer, hasWeb });
  }

  return discovered.sort((a, b) => a.dirName.localeCompare(b.dirName));
}

export function renderServerRegistry(plugins: readonly DiscoveredPlugin[]): string {
  const serverPlugins = plugins.filter((plugin) => plugin.hasServer);

  // Ogni plugin lato server esporta la sua **dichiarazione** (`<id>BackendApp`, senza db) e
  // la sua **factory** (`create<Id>BackendApp(options)`): il core costruisce l'istanza con lo
  // scoped db del plugin (ticket 134).
  const imports = serverPlugins.map(
    (plugin) =>
      `import { ${declarationName(plugin)}, ${factoryName(plugin)} } from "${plugin.pkgName}/server";`,
  );
  const entries = serverPlugins.map(
    (plugin) =>
      `  { declaration: ${declarationName(plugin)}, create: ${factoryName(plugin)} },`,
  );

  return [
    HEADER,
    ...imports,
    "",
    'import type { BackendPluginSource } from "./defineBackendApp";',
    "",
    "/** Plugin lato server, nell'ordine delle cartelle in `plugins/`: dichiarazione + factory. */",
    "export const backendPluginSources: readonly BackendPluginSource[] = [",
    ...entries,
    "];",
    "",
  ].join("\n");
}

export function renderWebRegistry(plugins: readonly DiscoveredPlugin[]): string {
  const webPlugins = plugins.filter((plugin) => plugin.hasWeb);

  const imports = webPlugins.map(
    (plugin) => `import ${toIdentifier(plugin.dirName)}Manifest from "${plugin.pkgName}/web";`,
  );
  const entries = webPlugins.map(
    (plugin) => `  ${toIdentifier(plugin.dirName)}Manifest,`,
  );

  return [
    HEADER,
    ...imports,
    "",
    'import type { FrontendAppManifest } from "@/core/registry/types";',
    "",
    "/** Manifest web, nell'ordine delle cartelle in `plugins/`. */",
    "export const discoveredFrontendApps: readonly FrontendAppManifest[] = [",
    ...entries,
    "];",
    "",
  ].join("\n");
}

export interface GeneratedRegistry {
  pluginsDir: string;
  plugins: DiscoveredPlugin[];
  serverRegistryPath: string;
  webRegistryPath: string;
  serverRegistry: string;
  webRegistry: string;
}

/** Calcola i due file generati **senza scrivere niente** (usato dai test). */
export function buildPluginRegistry(
  options: BuildPluginRegistryOptions = {},
): GeneratedRegistry {
  const pluginsDir = options.pluginsDir ?? PLUGINS_DIR;
  const plugins = [...discoverPlugins(pluginsDir), ...(options.extra ?? [])].sort(
    (a, b) => a.dirName.localeCompare(b.dirName),
  );

  return {
    pluginsDir,
    plugins,
    serverRegistryPath: SERVER_REGISTRY_PATH,
    webRegistryPath: WEB_REGISTRY_PATH,
    serverRegistry: renderServerRegistry(plugins),
    webRegistry: renderWebRegistry(plugins),
  };
}

/** Scrive i due registry committati. Restituisce `true` se qualcosa è cambiato. */
export function writePluginRegistry(
  generated: GeneratedRegistry = buildPluginRegistry(),
): boolean {
  let changed = false;
  for (const [file, content] of [
    [generated.serverRegistryPath, generated.serverRegistry],
    [generated.webRegistryPath, generated.webRegistry],
  ] as const) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== content) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, "utf8");
      changed = true;
    }
  }
  return changed;
}

if (import.meta.main) {
  const generated = buildPluginRegistry();
  const changed = writePluginRegistry(generated);
  const list = generated.plugins
    .map((plugin) => `${plugin.dirName} (${plugin.pkgName})`)
    .join(", ");
  console.log(
    `[plugins:gen] ${generated.plugins.length} plugin: ${list || "(nessuno)"}`,
  );
  console.log(
    `[plugins:gen] ${changed ? "registry rigenerati" : "registry già allineati"}`,
  );
}
