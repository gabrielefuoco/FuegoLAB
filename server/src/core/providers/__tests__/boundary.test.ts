import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  PROVIDER_EVENT_TYPES,
  type ProviderEventType,
} from "@fuegolab/shared/provider";
import { PI_DESCRIPTOR } from "../pi/adapter";

/**
 * La **guardia** del confine (ticket 155), letta dai sorgenti.
 *
 * Il giorno in cui `@earendil-works/pi-coding-agent` cambia nome — o il Core importa «solo
 * un tipo» da un vendor — questo test è l'unica cosa che se ne accorge. Il rischio è
 * scritto nel ticket: «tutto il valore si perde se il Core continua a importare il pacchetto
 * solo per un tipo».
 *
 * Non è un test di comportamento: ha asserzioni sul codice che scriveremo domani. I file di
 * test sono fuori dal perimetro (possono importare il SDK per costruire l'adapter vero).
 */

const SERVER_CORE = path.resolve(import.meta.dir, "../.."); // server/src/core
const SHARED_SRC = path.resolve(import.meta.dir, "../../../../../shared/src");
const PI_PACKAGE = "@earendil-works/pi-coding-agent";

/**
 * I file che **possono** importare il SDK, con il motivo. La lista è chiusa: aggiungerci una
 * riga è un atto deliberato, e va scritto qui perché.
 */
const PI_IMPORT_ALLOWED: Record<string, string> = {
  "providers/pi/adapter.ts":
    "l'adapter: qui si apre la sessione Pi (JSONL, modelli, skill, tool, timeout)",
  "providers/pi/translate.ts":
    "la traduzione evento Pi → ProviderEvent: è l'unico posto che legge la forma di un evento",
  "pi/fakeSession.ts":
    "il finto provider dei test: implementa la sessione del SDK per provare l'adapter",
  // `pi/toolPolicy.ts` non compare qui di proposito: la policy dei tool non ha bisogno di
  // importare il SDK, e il ticket lo ammetteva solo come eccezione.
  // --- debito dichiarato: il livello tool ---------------------------------------------
  // `ToolDefinition` del SDK entra nel contratto dei plugin (`agent.createTools()`):
  // finché quel contratto è Pi-shaped, questi file non possono non nominarlo.
  "attachments/readTool.ts": "costruisce un tool del SDK (livello tool)",
  "workspace/tools.ts": "costruisce i tool del SDK (livello tool)",
  "workspace/skills.ts": "usa il loader di skill del SDK (livello tool)",
  "registry/types.ts": "`CustomToolDefinition` = `ToolDefinition` del SDK (contratto plugin)",
  "sandbox/exec.ts": "`BashOperations` del SDK (livello tool)",
};

function listTsFiles(dir: string, base = dir, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listTsFiles(full, base, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(path.relative(base, full).split(path.sep).join("/"));
    }
  }
  return out;
}

/** I sorgenti di produzione del Core: i test possono importare quello che vogliono. */
function coreProductionFiles(): string[] {
  return listTsFiles(SERVER_CORE).filter(
    (relativePath) => !relativePath.includes("__tests__/"),
  );
}

/** Gli import di un file, testuali: basta per una guardia su chi nomina chi. */
function importedModules(source: string): string[] {
  const modules: string[] = [];
  // `import … from "x"` e `export … from "x"`, su una o più righe.
  for (const match of source.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
    modules.push(match[1]!);
  }
  // `import "x"` (side effect).
  for (const match of source.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g)) {
    modules.push(match[1]!);
  }
  return modules;
}

function importsPi(relativePath: string): boolean {
  const source = fs.readFileSync(path.join(SERVER_CORE, relativePath), "utf8");
  return importedModules(source).includes(PI_PACKAGE);
}

describe("confine Core ↔ provider: il Core non sa come funziona Pi", () => {
  test("nessun file del Core importa il SDK, tranne l'adapter (e i motivi dichiarati)", () => {
    const offenders = coreProductionFiles().filter(
      (relativePath) => importsPi(relativePath) && !(relativePath in PI_IMPORT_ALLOWED),
    );

    expect(offenders).toEqual([]);
  });

  test("la lista dei file che importano il SDK è quella dichiarata: niente cresce in silenzio", () => {
    const actual = coreProductionFiles().filter(importsPi);
    expect(actual.sort()).toEqual(Object.keys(PI_IMPORT_ALLOWED).sort());
  });

  test("il percorso del turno (chat/, composition root) non importa il vendor", () => {
    const turnPath = coreProductionFiles().filter(
      (relativePath) =>
        relativePath.startsWith("chat/") ||
        relativePath === "core.ts" ||
        relativePath === "observability/routes.ts",
    );
    expect(turnPath.length).toBeGreaterThan(5);

    expect(turnPath.filter(importsPi)).toEqual([]);
  });

  test("shared/src/provider.ts è solo vocabolario: nessun import fuori da shared", () => {
    const source = fs.readFileSync(path.join(SHARED_SRC, "provider.ts"), "utf8");
    const imports = importedModules(source);

    // Al massimo tipi da shared stesso (`./sse`): niente Pi, niente DB, niente React.
    expect(imports.filter((module) => !module.startsWith("./"))).toEqual([]);
    expect(source).not.toContain(PI_PACKAGE);
  });

  test("il descriptor di Pi dichiara esattamente il vocabolario chiuso degli eventi", () => {
    const closedVocabulary = Object.keys(PROVIDER_EVENT_TYPES) as ProviderEventType[];
    expect([...PI_DESCRIPTOR.events].sort()).toEqual([...closedVocabulary].sort());
    expect(PI_DESCRIPTOR.capabilities.compaction).toBe("native");
  });
});
