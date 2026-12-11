import fs from "node:fs";
import path from "node:path";
import { db as defaultDb, useLegacyDefaultDb } from "@core/db/client";
import {
  CREA_KAGGLE_ZIP_URL,
  extractCreaCsvFromZip,
  importCreaCsv,
  type CreaParseSummary,
} from "./creaCsv";
import type { FitnessDatabase } from "./seedBase";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface SeedCreaOptions {
  filePath?: string;
  url?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  db?: FitnessDatabase;
}

const DEFAULT_DOWNLOAD_TIMEOUT_MS = 30_000;

export async function loadCreaCsvText(
  options: Omit<SeedCreaOptions, "db"> = {},
): Promise<string> {
  if (options.filePath) {
    const resolved = path.resolve(options.filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`File CREA non trovato: ${resolved}`);
    }
    if (resolved.toLowerCase().endsWith(".zip")) {
      const zipBytes = fs.readFileSync(resolved);
      return extractCreaCsvFromZip(zipBytes);
    }
    return fs.readFileSync(resolved, "utf8");
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const url = options.url ?? CREA_KAGGLE_ZIP_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "fuegolab-fitness-seed/0.1",
      },
    });
    if (!res.ok) {
      throw new Error(
        `Download dataset CREA fallito con HTTP ${res.status} (${url})`,
      );
    }
    const arrayBuffer = await res.arrayBuffer();
    return extractCreaCsvFromZip(new Uint8Array(arrayBuffer));
  } finally {
    clearTimeout(timer);
  }
}

export async function seedCreaFoods(
  options: SeedCreaOptions = {},
): Promise<CreaParseSummary> {
  const csvText = await loadCreaCsvText(options);
  return importCreaCsv(csvText, options.db ?? defaultDb);
}

function parseCliArgs(argv: string[]): { filePath?: string; url?: string } {
  let filePath: string | undefined;
  let url: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--file" && argv[i + 1]) {
      filePath = argv[++i];
    } else if (arg.startsWith("--file=")) {
      filePath = arg.slice("--file=".length);
    } else if (arg === "--url" && argv[i + 1]) {
      url = argv[++i];
    } else if (arg.startsWith("--url=")) {
      url = arg.slice("--url=".length);
    }
  }
  return { filePath, url };
}

if (import.meta.main) {
  // Nessun DB viene più aperto all'import: la CLI installa l'istanza da `DB_PATH`/`DATA_DIR`.
  useLegacyDefaultDb();
  const args = parseCliArgs(process.argv.slice(2));
  const summary = await seedCreaFoods(args);
  const reasonsStr =
    Object.keys(summary.skipReasons).length === 0
      ? "nessuno"
      : JSON.stringify(summary.skipReasons);
  console.log(
    `[seed:crea] Totale righe: ${summary.totalRows} | Importati: ${summary.imported} | Scartati: ${summary.skipped} (motivi: ${reasonsStr}) | Celle "tr" -> 0: ${summary.trNormalized}`,
  );
  console.log(
    "[seed:crea] Fonte: CREA Centro di ricerca Alimenti e Nutrizione (eTCA 2019 — crea.gov.it / alimentinutrizione.it).",
  );
}
