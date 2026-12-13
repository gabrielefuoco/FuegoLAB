#!/usr/bin/env bun
/**
 * `bun run turns:report <file.log> [altri.log …]` (ticket 156, metà «misura»).
 *
 * Legge una o più righe `[turn]` da file di log (quello del server: `docker logs`, un
 * redirect in `/tmp/turn.log`, un file ruotato) e stampa due tabelle: **per agente** e
 * **per esito**, con durata mediana e token medi.
 *
 * Non tocca il DB e non tocca la rete: se il log non c'è, non c'è il report. Il codice che
 * fa il lavoro sta in `src/core/observability/turnReport.ts` — qui c'è solo l'argv.
 */
import fs from "node:fs";
import {
  formatTurnReport,
  parseTurnLines,
  summarizeTurns,
} from "../src/core/observability/turnReport";

const files = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));

if (files.length === 0) {
  console.error("uso: bun run turns:report <file.log> [altri.log …]");
  process.exit(1);
}

const lines: ReturnType<typeof parseTurnLines>["lines"] = [];
let skipped = 0;
let failedRead = false;

for (const file of files) {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    console.error(
      `turns:report: impossibile leggere "${file}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    failedRead = true;
    continue;
  }
  const parsed = parseTurnLines(text);
  lines.push(...parsed.lines);
  skipped += parsed.skipped;
}

if (lines.length === 0) {
  console.error(
    `turns:report: nessuna riga [turn] in ${files.length} file (il server le scrive a fine turno).`,
  );
  process.exit(failedRead ? 2 : 1);
}

console.log(formatTurnReport(summarizeTurns(lines, { skipped })));
