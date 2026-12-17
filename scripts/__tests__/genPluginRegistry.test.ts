import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import {
  buildPluginRegistry,
  declarationName,
  discoverPlugins,
  factoryName,
  renderServerRegistry,
  renderWebRegistry,
  toIdentifier,
  type DiscoveredPlugin,
} from "../gen-plugin-registry";

const NOTES: DiscoveredPlugin = {
  dirName: "notes",
  pkgName: "@fuegolab/plugin-notes",
  hasServer: true,
  hasWeb: true,
};

describe("registry dei plugin generato (ticket 133)", () => {
  test("i file committati sono allineati a plugins/* (fallisce se qualcuno li modifica a mano)", () => {
    const generated = buildPluginRegistry();

    expect(fs.readFileSync(generated.serverRegistryPath, "utf8")).toBe(
      generated.serverRegistry,
    );
    expect(fs.readFileSync(generated.webRegistryPath, "utf8")).toBe(
      generated.webRegistry,
    );
  });

  test("scopre i plugin reali da plugins/* ordinati per cartella", () => {
    const found = discoverPlugins();
    expect(found.map((plugin) => plugin.dirName)).toEqual(
      [...found.map((plugin) => plugin.dirName)].sort((a, b) => a.localeCompare(b)),
    );
    expect(found.some((plugin) => plugin.dirName === "books")).toBe(true);
    for (const plugin of found) {
      expect(plugin.pkgName.startsWith("@fuegolab/plugin-")).toBe(true);
      expect(plugin.hasServer || plugin.hasWeb).toBe(true);
    }
  });

  test("aggiungere un plugin è solo una cartella in più: i due registry lo includono", () => {
    const generated = buildPluginRegistry({ extra: [NOTES] });

    // Ogni plugin espone dichiarazione + factory: il core costruisce l'istanza con lo
    // scoped db del plugin (ticket 134).
    expect(generated.serverRegistry).toContain(
      'import { notesBackendApp, createNotesBackendApp } from "@fuegolab/plugin-notes/server";',
    );
    expect(generated.serverRegistry).toContain(
      "  { declaration: notesBackendApp, create: createNotesBackendApp },",
    );
    expect(generated.webRegistry).toContain(
      'import NotesManifest from "@fuegolab/plugin-notes/web";',
    );
    expect(generated.webRegistry).toContain("  NotesManifest,");

    // L'ordine è deterministico: le voci seguono l'ordine delle cartelle, quindi `notes`
    // sta dopo `fitness` (e un plugin con un nome successivo, es. `trips`, dopo di lui:
    // l'elenco è ordinato, non «notes per ultimo»).
    const entries = generated.serverRegistry
      .split("\n")
      .filter((line) => /^ {2}\{ declaration: \w+BackendApp, create: create\w+BackendApp \},$/.test(line));
    const names = entries.map(
      (line) => line.match(/declaration: (\w+)BackendApp/)?.[1] ?? "",
    );
    expect(names).toContain("notes");
    expect(names.indexOf("notes")).toBeGreaterThan(names.indexOf("fitness"));
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  test("la generazione è deterministica e indipendente dall'ordine di scoperta", () => {
    const shuffled = [NOTES, ...discoverPlugins()].reverse();
    const plugins = [...shuffled].sort((a, b) => a.dirName.localeCompare(b.dirName));

    expect(renderServerRegistry(plugins)).toBe(renderServerRegistry(plugins));
    expect(renderWebRegistry(plugins)).toBe(renderWebRegistry(plugins));
    expect(renderServerRegistry(plugins)).toBe(buildPluginRegistry({ extra: [NOTES] }).serverRegistry);
  });

  test("gli identificatori derivati dalle cartelle sono validi e stabili", () => {
    expect(toIdentifier("books")).toBe("Books");
    expect(toIdentifier("fitness-tools")).toBe("FitnessTools");
    expect(toIdentifier("2fa")).toBe("P2fa");

    expect(declarationName(NOTES)).toBe("notesBackendApp");
    expect(factoryName(NOTES)).toBe("createNotesBackendApp");
    expect(declarationName({ ...NOTES, dirName: "fitness-tools" })).toBe(
      "fitnessToolsBackendApp",
    );
  });

  test("un plugin senza exports è un errore di configurazione, non un silenzio", () => {
    const dir = fs.mkdtempSync(path.join(Bun.env.TMPDIR ?? "/tmp", "plugin-reg-"));
    const pluginDir = path.join(dir, "rotten");
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(pluginDir, "package.json"),
      JSON.stringify({ name: "@fuegolab/plugin-rotten" }),
    );

    try {
      expect(() => discoverPlugins(dir)).toThrow(/senza exports/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
