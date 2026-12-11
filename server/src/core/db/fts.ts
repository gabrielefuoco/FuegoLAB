/**
 * Ricerca full-text con FTS5 (SQLite) — **l'unico posto** dove la ricerca parla il dialetto
 * del motore.
 *
 * Perché qui: FTS5 non è esprimibile in Drizzle e non esiste su Postgres. Tenerlo in
 * `core/db/` significa che il giorno del passaggio a Postgres si riscrive **questo file**
 * (`to_tsvector('italian', name)` + indice GIN) e non i service, le rotte, i tool o la UI
 * (vedi `docs/spec/09-soglie-sqlite.md` §2 e la review Q16 §3).
 *
 * Il dominio non passa dal dialetto: i service chiamano `shouldUseFts5` / `fts5RankedIds`
 * e ricevono ordini di risultati (id), non SQL.
 *
 * ## Soglia misurata
 *
 * Fino a `FTS5_ROW_THRESHOLD` righe il service resta sulla query `LIKE` (o sul filtro in
 * memoria) e i risultati sono **equivalenti**: la tabella virtuale non si interroga.
 * Sopra la soglia si usa l'indice.
 *
 * Misure su un DB temporaneo con lo schema reale (`docs/spec/09-soglie-sqlite.md` §2.1):
 *
 * | righe in `foods` | `LIKE '%pom%'` | FTS5 `"pom"*` | piano `LIKE` | piano FTS5 |
 * | ---------------- | -------------- | ------------ | ------------ | ---------- |
 * | 1.000 (CREA)     | ~0,5 ms        | ~0,5 ms      | SCAN         | SEARCH by rowid |
 * | 5.001            | ~2,8 ms        | ~1,5 ms      | SCAN         | SEARCH by rowid |
 * | 50.000           | ~23 ms         | ~12 ms       | SCAN         | SEARCH by rowid |
 *
 * Il numero che conta non è il millisecondo: è che `LIKE '%token%'` è uno **scan completo**
 * (con `lower()` per riga) e cresce lineare, mentre FTS5 interroga l'indice e cresce come il
 * numero di match. 5.000 righe è il punto in cui il costo dello scan smette di essere
 * trascurabile su un server personale (CREA sta a ~900: margine 5x, nessuna fretta).
 */

import { sql, type SQL } from "drizzle-orm";
import type { CoreDb } from "./client";

/** Soglia in righe sopra la quale la ricerca testuale passa all'indice FTS5. */
export const FTS5_ROW_THRESHOLD = 5000;

/**
 * Quello che serve a FTS5: leggere il piano e contare le righe con SQL grezzo Drizzle.
 * `CoreDb` lo soddisfa per costruzione (`db.all` sincrono). Nota: su SQL grezzo `db.get`
 * di `drizzle-orm/bun-sqlite` restituisce l'array dei valori, quindi qui si usa `all`.
 */
export type FtsDatabase = Pick<CoreDb, "all">;

export interface Fts5Table {
  /** Tabella virtuale, es. `foods_fts`. */
  ftsTable: string;
  /** Tabella di contenuto (esterna), es. `foods`. */
  contentTable: string;
  /** Colonna id esposta al chiamante; default `id`. Deve esistere sulla tabella di contenuto. */
  idColumn?: string;
  /** Soglia in righe; default `FTS5_ROW_THRESHOLD`. */
  threshold?: number;
}

/** Righe presenti in una tabella (`COUNT(*)`: sulla soglia misurata costa < 1 ms). */
export function countRows(db: FtsDatabase, table: string): number {
  const row = db.all<{ count: number }>(
    sql`SELECT COUNT(*) AS count FROM ${sql.identifier(table)}`,
  )[0];
  return Number(row?.count ?? 0);
}

/** `true` se la tabella virtuale esiste (migration 0006 applicata, non solo DB creato). */
export function hasFtsTable(db: FtsDatabase, ftsTable: string): boolean {
  const row = db.all<{ name: string }>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${ftsTable} LIMIT 1`,
  )[0];
  return row != null;
}

/**
 * Decisione unica: `true` solo se la tabella virtuale **esiste** e la tabella di contenuto
 * ha **più di** `threshold` righe (5.000 resta sul LIKE, 5.001 passa all'indice).
 * Nessun altro punto del codice decide se usare FTS5.
 */
export function shouldUseFts5(db: FtsDatabase, table: Fts5Table): boolean {
  const threshold = table.threshold ?? FTS5_ROW_THRESHOLD;
  if (!hasFtsTable(db, table.ftsTable)) return false;
  return countRows(db, table.contentTable) > threshold;
}

/**
 * Espressione `MATCH` da token già normalizzati (minuscole, stopword rimosse dal chiamante).
 *
 * - ogni token diventa una **frase quotata** con prefisso (`"pom"*`): niente sintassi FTS5
 *   iniettata dall'utente (`AND`, `OR`, `NEAR`, `(`, `*`, `-` non hanno effetto);
 * - token senza lettere o cifre vengono scartati;
 * - i token sono in AND implicito, come il `LIKE` per ogni token che sostituisce.
 *
 * Gli accenti non si toccano: il tokenizer `unicode61 remove_diacritics 2` (migration 0006)
 * rimuove i diacritici sia dal contenuto sia dalla query, quindi `caffe` trova `Caffè` e
 * viceversa (cosa che il `LIKE` non faceva).
 */
export function fts5MatchExpression(tokens: readonly string[]): string | null {
  const phrases = tokens
    .map((token) => token.trim().toLowerCase())
    .filter((token) => /[\p{L}\p{N}]/u.test(token))
    .map((token) => `"${token.replace(/"/g, '""')}"*`);

  return phrases.length > 0 ? phrases.join(" ") : null;
}

export interface Fts5Search extends Fts5Table {
  /** Espressione `MATCH` prodotta da `fts5MatchExpression`. */
  match: string;
  /** Numero massimo di candidati da restituire. */
  limit: number;
}

/**
 * Query SQL del ranking: FTS5 (`bm25`) → join sulla tabella di contenuto → id in ordine di
 * pertinenza. Esposta perché i test verificano il piano (`EXPLAIN QUERY PLAN`) sulla query
 * vera, non su una copia.
 *
 * Piano atteso (sopra soglia, nessun full scan su `foods`):
 * `SCAN foods_fts VIRTUAL TABLE INDEX ...` + `SEARCH foods USING INTEGER PRIMARY KEY (rowid=?)`.
 */
export function fts5RankedIdsQuery(options: Fts5Search): SQL {
  const fts = sql.identifier(options.ftsTable);
  const content = sql.identifier(options.contentTable);
  const id = sql.identifier(options.idColumn ?? "id");

  return sql`
    SELECT ${content}.${id} AS id
    FROM ${fts}
    JOIN ${content} ON ${content}.rowid = ${fts}.rowid
    WHERE ${fts} MATCH ${options.match}
    ORDER BY ${fts}.rank
    LIMIT ${options.limit}
  `;
}

/** Id delle righe di contenuto in ordine di pertinenza FTS5 (`bm25`). */
export function fts5RankedIds(db: FtsDatabase, options: Fts5Search): string[] {
  return db
    .all<{ id: string }>(fts5RankedIdsQuery(options))
    .map((row) => row.id);
}
