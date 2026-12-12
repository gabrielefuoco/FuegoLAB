import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createParser } from "@openuidev/react-lang";
import { booksViews } from "../../plugins/books/server/views";
import { booksCapabilities } from "../../plugins/books/capabilities";
import { LIBRARIAN_SYSTEM_PROMPT } from "../../plugins/books/server/prompt";

/**
 * Le spec con **sorgenti `query`** devono parsare con lo schema committato.
 *
 * Perché un test e non fidarsi dell'occhio: una vista generale rotta non si vede finché
 * qualcuno non la apre, e un `Query("library", …)` che il parser non conosce lascia la card
 * mezza vuota. Qui si parsa con lo **stesso** `chat.json-schema.json` che usa il renderer a
 * runtime (`shared/src/openui/`), quindi il test copre esattamente il contratto di produzione.
 */
const SCHEMA_PATH = path.join(import.meta.dir, "..", "..", "shared", "src", "openui", "chat.json-schema.json");
const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8")) as unknown;
const parser = createParser(schema as never);

/** Lo spec minimo con una sorgente: KPI derivati e tabella, zero numeri scritti a mano. */
const SPEC_CON_QUERY = [
  'root = Card([head, kpi, tbl])',
  'head = CardHeader("Libreria", "Dati letti adesso")',
  'lib = Query("library", {}, {})',
  'letti = @Count(@Filter(lib, "status", "==", "read"))',
  'kpi = OverviewCardItem("letti", top, metrica)',
  'top = IconText(icona, "neutral", "m", "Letti", "in totale", false, "horizontal")',
  'icona = Icon("book-open-check", "text")',
  'metrica = MetricIndicatorInline("" + letti, "libri")',
  'tbl = Table([Col("Titolo", lib.title), Col("Voto", lib.rating)])',
].join("\n");

function errori(spec: string): string[] {
  const esito = parser.parse(spec);
  expect(esito.root, "lo spec non ha prodotto un albero").toBeTruthy();
  return (esito.meta?.errors ?? []).map((e) => `${String(e.code)}: ${String(e.message)}`);
}

describe("spec con Query()", () => {
  test("una Query con @Count/@Filter, KPI e tabella parsa senza errori", () => {
    expect(errori(SPEC_CON_QUERY)).toEqual([]);
  });

  test("ogni vista generale di books parsa con lo schema di produzione", () => {
    for (const vista of booksViews) {
      expect(errori(vista.spec), `la vista «${vista.id}» non parsa`).toEqual([]);
    }
  });

  test("la vista della libreria legge i dati, non li scrive", () => {
    const vista = booksViews.find((v) => v.id === "libreria");
    expect(vista).toBeDefined();
    expect(vista!.spec).toContain('Query("library"');
    // Nessun dato scritto a mano: niente array di valori letterali, e nessun KPI con una
    // cifra al posto dell'espressione. I numeri escono dalla query, riga per riga.
    expect(vista!.spec).not.toMatch(/\[\s*["\d]/);
    expect(vista!.spec).not.toMatch(/MetricIndicatorInline\("\d/);
    expect(vista!.spec).toContain("@Count(@Filter(lib");
  });

  test("ogni sorgente citata nelle spec è dichiarata dal plugin", () => {
    const dichiarate = new Set((booksCapabilities.ui?.queries ?? []).map((q) => q.name));
    expect(dichiarate.size).toBeGreaterThan(0);

    for (const vista of booksViews) {
      for (const match of vista.spec.matchAll(/Query\(\s*"([^"]+)"/g)) {
        expect(dichiarate, `«${match[1]}» non è dichiarata in capabilities.ui.queries`).toContain(
          match[1]!,
        );
      }
    }
  });

  test("la rotta dichiarata è quella che il server monta davvero", () => {
    const query = booksCapabilities.ui?.queries?.find((q) => q.name === "library");
    expect(query?.route).toBe("/books");
    expect(booksCapabilities.routePrefix).toBe("/books");
  });

  test("il system prompt del plugin elenca le sorgenti, una riga per query", () => {
    // I nomi delle query sono del plugin: la skill globale spiega solo la sintassi.
    for (const query of booksCapabilities.ui?.queries ?? []) {
      expect(LIBRARIAN_SYSTEM_PROMPT).toContain(`Query("${query.name}", {})`);
      expect(LIBRARIAN_SYSTEM_PROMPT).toContain(query.description);
    }
    // Nessuna scrittura dichiarata: `Mutation` non deve arrivare al modello.
    expect(LIBRARIAN_SYSTEM_PROMPT).toContain("non usare `Mutation`");
  });
});
