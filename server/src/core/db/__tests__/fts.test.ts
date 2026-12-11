/**
 * Primitive FTS5 (`server/src/core/db/fts.ts`).
 *
 * Il test costruisce una tabella virtuale **sintetica** (`items`/`items_fts`): qui si verifica
 * il motore — soglia, espressione `MATCH`, piano di esecuzione — non il dominio alimenti, che
 * sta in `plugins/fitness/server/__tests__/foodSearchFts.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { sql } from "drizzle-orm";
import {
  FTS5_ROW_THRESHOLD,
  countRows,
  fts5MatchExpression,
  fts5RankedIds,
  fts5RankedIdsQuery,
  hasFtsTable,
  shouldUseFts5,
  type FtsDatabase,
} from "../fts";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

const ITEMS_FTS = { ftsTable: "items_fts", contentTable: "items" } as const;

interface Harness {
  sqlite: Database;
  db: FtsDatabase;
}

/** Tabella `items` + tabella virtuale con gli stessi parametri della migration 0006. */
function createHarness(options: { withFts?: boolean } = {}): Harness {
  const sqlite = new Database(":memory:");
  sqlite.exec(
    "CREATE TABLE `items` (`id` text PRIMARY KEY NOT NULL, `name` text NOT NULL, `category` text NOT NULL)",
  );

  if (options.withFts !== false) {
    sqlite.exec(
      `CREATE VIRTUAL TABLE \`items_fts\` USING fts5(
        \`name\`, \`category\`,
        content='items', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2', prefix='2 3'
      )`,
    );
    sqlite.exec(
      `CREATE TRIGGER \`items_fts_ai\` AFTER INSERT ON \`items\` BEGIN
         INSERT INTO \`items_fts\` (\`rowid\`, \`name\`, \`category\`)
         VALUES (new.\`rowid\`, new.\`name\`, new.\`category\`);
       END`,
    );
  }

  cleanups.push(() => sqlite.close());
  return { sqlite, db: drizzle(sqlite) as unknown as FtsDatabase };
}

function insertItems(
  harness: Harness,
  rows: Array<{ id: string; name: string; category?: string }>,
): void {
  const statement = harness.sqlite.prepare(
    "INSERT INTO `items` (id, name, category) VALUES (?, ?, ?)",
  );
  for (const row of rows) {
    statement.run(row.id, row.name, row.category ?? "Varie");
  }
}

describe("fts5MatchExpression", () => {
  test("ogni token diventa una frase quotata con prefisso (token parziali)", () => {
    expect(fts5MatchExpression(["pom"])).toBe('"pom"*');
    expect(fts5MatchExpression(["Pomodori"])).toBe('"pomodori"*');
    expect(fts5MatchExpression(["olio", "d'oliva"])).toBe('"olio"* "d\'oliva"*');
  });

  test("la sintassi FTS5 scritta dall'utente non ha effetto (frase, non operatore)", () => {
    // `AND`, `OR`, `NEAR`, parentesi e `-` restano testo dentro le virgolette.
    expect(fts5MatchExpression(["pom", "OR", "riso"])).toBe(
      '"pom"* "or"* "riso"*',
    );
    expect(fts5MatchExpression(['pom" OR "riso'])).toBe(
      '"pom"" or ""riso"*',
    );
    expect(fts5MatchExpression(["NEAR(pom"])).toBe('"near(pom"*');
  });

  test("token senza lettere o cifre vengono scartati; nulla di utile -> null", () => {
    expect(fts5MatchExpression(["", "   ", "***", "!!"])).toBeNull();
    expect(fts5MatchExpression(["", "pom"])).toBe('"pom"*');
    expect(fts5MatchExpression(["100", "g"])).toBe('"100"* "g"*');
  });
});

describe("soglia FTS5", () => {
  test("FTS5_ROW_THRESHOLD e' 5.000 righe", () => {
    expect(FTS5_ROW_THRESHOLD).toBe(5000);
  });

  test("countRows conta le righe della tabella di contenuto", () => {
    const harness = createHarness();
    insertItems(harness, [
      { id: "a", name: "Pomodori" },
      { id: "b", name: "Riso" },
    ]);

    expect(countRows(harness.db, "items")).toBe(2);
  });

  test("hasFtsTable distingue tabella virtuale presente/assente", () => {
    expect(hasFtsTable(createHarness().db, "items_fts")).toBe(true);
    expect(hasFtsTable(createHarness({ withFts: false }).db, "items_fts")).toBe(
      false,
    );
  });

  test("fino alla soglia non si usa FTS5; la riga in più lo attiva", () => {
    const harness = createHarness();
    insertItems(
      harness,
      Array.from({ length: 10 }, (_, i) => ({ id: `i-${i}`, name: `Riga ${i}` })),
    );

    expect(shouldUseFts5(harness.db, { ...ITEMS_FTS, threshold: 10 })).toBe(
      false,
    );
    insertItems(harness, [{ id: "i-10", name: "Riga 10" }]);
    expect(shouldUseFts5(harness.db, { ...ITEMS_FTS, threshold: 10 })).toBe(
      true,
    );
  });

  test("sopra soglia ma senza tabella virtuale (migration 0006 non applicata) -> LIKE", () => {
    const harness = createHarness({ withFts: false });
    insertItems(
      harness,
      Array.from({ length: 50 }, (_, i) => ({ id: `i-${i}`, name: `Riga ${i}` })),
    );

    expect(
      shouldUseFts5(harness.db, { ...ITEMS_FTS, threshold: 10 }),
    ).toBe(false);
  });
});

describe("fts5RankedIds", () => {
  test("restituisce gli id pertinenti in ordine di rank, senza full scan su items", () => {
    const harness = createHarness();
    insertItems(harness, [
      { id: "pom-1", name: "Pomodori maturi" },
      { id: "pom-2", name: "Passata di pomodoro" },
      { id: "riso", name: "Riso bianco" },
    ]);

    const ids = fts5RankedIds(harness.db, {
      ...ITEMS_FTS,
      match: fts5MatchExpression(["pom"])!,
      limit: 10,
    });

    expect(ids.sort()).toEqual(["pom-1", "pom-2"]);

    const plan = harness.db.all<{ detail: string }>(
      sql`EXPLAIN QUERY PLAN ${fts5RankedIdsQuery({
        ...ITEMS_FTS,
        match: fts5MatchExpression(["pom"])!,
        limit: 10,
      })}`,
    );
    const details = plan.map((row) => row.detail);

    // La tabella virtuale si legge solo per indice; il contenuto si raggiunge per rowid.
    expect(details.some((d) => d.includes("VIRTUAL TABLE"))).toBe(true);
    expect(details.some((d) => d.includes("SEARCH items USING INTEGER PRIMARY KEY"))).toBe(
      true,
    );
    expect(details.filter((d) => /SCAN items\b/.test(d))).toEqual([]);
  });

  test("gli accenti si ignorano in entrambe le direzioni (remove_diacritics 2)", () => {
    const harness = createHarness();
    insertItems(harness, [
      { id: "accentato", name: "Caffè espresso" },
      { id: "piatto", name: "Caffe macchiato" },
    ]);

    for (const query of ["caffe", "caffè", "CAFFE"]) {
      const ids = fts5RankedIds(harness.db, {
        ...ITEMS_FTS,
        match: fts5MatchExpression([query])!,
        limit: 10,
      });
      expect(ids.sort()).toEqual(["accentato", "piatto"]);
    }
  });

  test("i token parziali usano l'indice dei prefissi; le sottostringhe interne no", () => {
    const harness = createHarness();
    insertItems(harness, [{ id: "pollo", name: "Pollo, petto" }]);

    const prefix = fts5RankedIds(harness.db, {
      ...ITEMS_FTS,
      match: fts5MatchExpression(["pol"])!,
      limit: 10,
    });
    expect(prefix).toEqual(["pollo"]);

    // "ollo" e' una sottostringa, non un prefisso: FTS5 non la trova (il service la copre
    // con il completamento LIKE, testato lato alimenti).
    const substring = fts5RankedIds(harness.db, {
      ...ITEMS_FTS,
      match: fts5MatchExpression(["ollo"])!,
      limit: 10,
    });
    expect(substring).toEqual([]);
  });
});
