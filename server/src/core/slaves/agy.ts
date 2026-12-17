import fs from "node:fs";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { spawnInOwnGroup } from "@fuegolab/shared/process";
import {
  MAX_SLAVE_SUMMARY_CHARS,
  type AgySlaveEffort,
  type SlaveOutcome,
} from "./protocol";

/**
 * Lo **slave agy** (ticket 217): il CLI Antigravity come processo one-shot nel workspace.
 *
 * Il Core non sa niente di Antigravity: conosce solo «processo + brief + report». Questo
 * modulo tiene ai margini tutto ciò che è specifico di `agy` — dove sta il binario, come si
 * invoca (`--effort`, `-p`), come si legge il report — così il servizio resta lo stesso
 * dello slave pi.
 *
 * Tre scelte:
 *
 * 1. **Il brief è un file** (`slaves/<runId>.brief.md`), come per lo slave pi; `-p` riceve
 *    un bootstrap che punta al file (la stessa forma con cui `slaves` lancia `agy`).
 * 2. **Niente protocollo tool**: agy non ha `slave_done`. Il «done» è il processo che
 *    finisce **con il report scritto**: l'outcome e la sintesi si leggono dal report (riga
 *    finale `REPORT: succeeded|failed - <sintesi>`), altrimenti il Core chiude `failed`.
 * 3. **Nessun token del provider FuegoLAB**: agy consuma l'abbonamento Antigravity
 *    dell'utente; per questo non c'è nessuna riga `[model]` di contabilità per lui.
 */

/** Timeout di default di uno slave agy: dieci minuti, poi il gruppo si chiude. */
export const DEFAULT_AGY_TIMEOUT_MS = 10 * 60_000;

/** Cap dell'output catturato (stdout + stderr): oltre, si smette di accumulare. */
export const DEFAULT_MAX_AGY_OUTPUT_BYTES = 64 * 1024;

/** Quanto output catturato finisce nel report di fallback (se agy non l'ha scritto). */
export const MAX_AGY_OUTPUT_EXCERPT_CHARS = 2_000;

/** L'argomento di `--print`: punta al brief e chiude il contratto del report. */
export function agyBootstrapPrompt(params: {
  briefRelPath: string;
  reportRelPath: string;
}): string {
  return [
    `Read and follow every instruction in ${params.briefRelPath}.`,
    `Write the complete report to ${params.reportRelPath} (relative to the working directory).`,
    `End the report with a line "REPORT: succeeded|failed - <one-line summary>" and exit as soon as the report is written.`,
  ].join(" ");
}

/** Gli argomenti con cui si lancia `agy` (come `slaves`: permessi aperti, `-p`). */
export function buildAgyArgs(params: {
  effort: AgySlaveEffort;
  prompt: string;
}): string[] {
  return [
    "--dangerously-skip-permissions",
    "--effort",
    params.effort,
    "-p",
    params.prompt,
  ];
}

/**
 * Il brief dello slave agy: il testo del master + il protocollo worker ridotto all'osso
 * (one-shot: niente domande interattive al master — un dubbio si scrive nel report).
 */
export function renderAgyBriefFile(params: {
  name: string;
  runId: string;
  brief: string;
  reportRelPath: string;
}): string {
  return [
    `# Brief — slave "${params.name}" (run ${params.runId}, agent agy, one-shot)`,
    "",
    params.brief.trim(),
    "",
    "---",
    "Protocollo worker (già noto al Core: qui è il promemoria):",
    `1. lavora con i tuoi strumenti e scrivi il report completo in \`${params.reportRelPath}\` nel workspace (il blocco finale in YAML è convenzione del brief);`,
    "2. se hai un dubbio non fermarti a chiedere: decidi tu e annota il dubbio nel report (il master non risponde);",
    "3. chiudi il report con una riga `REPORT: succeeded|failed - <sintesi in una riga>` e termina subito dopo averlo scritto.",
    "",
  ].join("\n");
}

export interface AgyReportVerdict {
  outcome: SlaveOutcome;
  summary: string;
}

const REPORT_LINE = /^\s*(?:REPORT|ESITO)\s*:\s*(succeeded|failed)\b\s*(?:[-—–:]\s*)?(.*)$/i;

/**
 * Legge l'esito dal report di uno slave agy: l'ultima riga `REPORT: <outcome> - <sintesi>`
 * decide; se manca, il report scritto vale `succeeded` e la sintesi è la prima riga utile.
 */
export function parseAgyReport(content: string): AgyReportVerdict {
  let outcome: SlaveOutcome | null = null;
  let summary = "";
  for (const line of content.split(/\r?\n/)) {
    const match = REPORT_LINE.exec(line);
    if (!match) continue;
    outcome = (match[1] ?? "").toLowerCase() === "failed" ? "failed" : "succeeded";
    summary = (match[2] ?? "").trim();
  }
  if (!outcome) outcome = "succeeded";
  if (!summary) {
    const first = content
      .split(/\r?\n/)
      .map((line) => line.replace(/^[#>*\-\s]+/, "").trim())
      .find((line) => line.length > 0);
    summary = first ?? "";
  }
  return { outcome, summary: summary.slice(0, MAX_SLAVE_SUMMARY_CHARS) };
}

/** La sintesi del fallimento quando agy termina senza report: esito + coda dell'output. */
export function agyOutputExcerpt(output: string, exit: string): string {
  const tail =
    output.length > MAX_AGY_OUTPUT_EXCERPT_CHARS
      ? output.slice(-MAX_AGY_OUTPUT_EXCERPT_CHARS)
      : output;
  return [
    `(nessun report scritto dallo slave agy: ${exit})`,
    ...(tail.trim() ? ["", "Output catturato (coda):", "```", tail.trim(), "```"] : []),
  ].join("\n");
}

function isFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

/**
 * Trova il binario di `agy`: un percorso esplicito (con separatore) deve esistere; un nome
 * nudo si cerca nel `PATH` (con `PATHEXT` su Windows). `null` = non c'è, e lo spawn fallisce
 * con un errore chiaro.
 */
export function resolveAgyBinary(
  bin?: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const raw = (bin ?? env.AGY_BIN ?? "agy").trim();
  if (!raw) return null;
  if (raw.includes("/") || raw.includes("\\") || path.isAbsolute(raw)) {
    const resolved = path.resolve(raw);
    return isFile(resolved) ? resolved : null;
  }
  const pathValue = env.PATH ?? env.Path ?? "";
  const dirs = pathValue
    .split(path.delimiter)
    .map((dir) => dir.replace(/^"+|"+$/g, ""))
    .filter(Boolean);
  const exts =
    process.platform === "win32"
      ? [
          ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean),
          "",
        ]
      : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${raw}${ext}`);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Come si lancia il processo agy. Il default è `spawnInOwnGroup` (lo stesso dei processi
 * dei turni: si chiude in blocco con `endProcessGroup`, anche i nipoti); i test iniettano
 * un finto `agy` (uno script) senza toccare il resto.
 */
export type AgyLauncher = (
  command: string,
  args: string[],
  options: { cwd: string },
) => ChildProcess;

export const launchAgyProcess: AgyLauncher = (command, args, options) =>
  spawnInOwnGroup(command, args, { cwd: options.cwd, stdio: "pipe" });

/**
 * Aspetta che il processo sia **davvero** partito: `spawn` → ok, `error` (ENOENT, EACCES,
 * EFTYPE…) → errore chiaro. È il punto in cui «agy non c'è» diventa uno spawn fallito.
 */
export function waitForAgySpawn(
  child: ChildProcess,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { ok: true } | { ok: false; error: string }): void => {
      if (settled) return;
      settled = true;
      child.off("spawn", onSpawn);
      child.off("error", onError);
      resolve(result);
    };
    const onSpawn = (): void => finish({ ok: true });
    const onError = (error: Error): void =>
      finish({ ok: false, error: error?.message || String(error) });
    child.once("spawn", onSpawn);
    child.once("error", onError);
  });
}

/** Durata leggibile per il messaggio di timeout (`90ms`, `2s`, `10 min`). */
export function formatSlaveDuration(ms: number): string {
  if (ms >= 60_000) {
    const minutes = ms / 60_000;
    return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
  }
  if (ms >= 1_000) {
    const seconds = ms / 1_000;
    return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
  }
  return `${Math.round(ms)}ms`;
}
