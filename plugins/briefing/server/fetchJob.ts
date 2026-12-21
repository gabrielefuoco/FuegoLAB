import { and, asc, eq } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import { parseFeed } from "./feedParser";
import { briefingItems, briefingSources } from "./schema";
import type {
  FetchReport,
  SourceFetchReport,
} from "./types";

/**
 * Il job di fetch del Briefing (ticket 184): codice del plugin, non dell'agente.
 *
 * Per ogni fonte **attiva** dell'istanza:
 * - conditional GET con `If-None-Match` / `If-Modified-Since` (ETag e Last-Modified
 *   stanno nelle colonne della fonte, non in un `.state.json`);
 * - 304 → nessun item nuovo, ma il fetch è riuscito: `lastFetchAt` avanza;
 * - 200 → parsing RSS/Atom/YouTube, filtro sulla finestra, inserimento degli item nuovi
 *   (unici per `guid` e per URL normalizzato dentro l'istanza).
 *
 * La finestra parte dall'ultimo fetch riuscito (`lastFetchAt`), con default 24h se non
 * c'è mai stato e safety cap a 48h se l'ultimo è più vecchio.
 */

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type BriefingDatabase = typeof defaultDb;

export interface FetchJobOptions {
  database: BriefingDatabase;
  instanceId: string;
  fetchImpl?: FetchLike;
  /** Orologio iniettabile (test deterministici). */
  now?: Date;
  /** Finestra quando la fonte non è mai stata letta (default 24h). */
  lookbackHours?: number;
  /** Tetto massimo della finestra (default 48h). */
  maxWindowHours?: number;
  /**
   * Attese prima dei tentativi successivi quando il server risponde 429/5xx o la rete cade
   * (default 800 ms, 1800 ms). Un 503 transitorio di YouTube non deve lasciare la fonte in
   * errore per tutta la giornata.
   */
  retryDelaysMs?: readonly number[];
  /** Pausa fra due richieste a YouTube nella stessa passata (default 350 ms). */
  youtubePaceMs?: number;
  /** Attesa iniettabile (test deterministici). */
  sleep?: (ms: number) => Promise<void>;
}

const HOUR_MS = 3_600_000;
const DEFAULT_LOOKBACK_HOURS = 24;
const DEFAULT_MAX_WINDOW_HOURS = 48;
const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [800, 1800];
const DEFAULT_YOUTUBE_PACE_MS = 350;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const REQUEST_HEADERS: Record<string, string> = {
  "User-Agent": "FuegoLAB-Briefing/0.1 (+https://fuegolab.local)",
  Accept:
    "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * L'ultimo errore della fonte si **persiste** (ticket 187): il pannello Fonti lo mostra
 * accanto all'ultimo fetch riuscito, e resta anche dopo un riavvio del server. Il primo
 * fetch che riesce lo azzera.
 */
function recordSourceError(
  database: BriefingDatabase,
  instanceId: string,
  sourceId: string,
  message: string,
  now: Date,
): void {
  try {
    database
      .update(briefingSources)
      .set({ lastError: message.slice(0, 500), lastErrorAt: now })
      .where(
        and(
          eq(briefingSources.id, sourceId),
          eq(briefingSources.instanceId, instanceId),
        ),
      )
      .run();
  } catch {
    // Lo stato dell'errore è informativo: se il DB non lo accetta, il job va avanti.
  }
}

export async function runFetchJob(
  options: FetchJobOptions,
): Promise<FetchReport> {
  const database = options.database;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? new Date();
  const lookbackHours = options.lookbackHours ?? DEFAULT_LOOKBACK_HOURS;
  const maxWindowHours = options.maxWindowHours ?? DEFAULT_MAX_WINDOW_HOURS;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const youtubePaceMs = options.youtubePaceMs ?? DEFAULT_YOUTUBE_PACE_MS;
  const sleep = options.sleep ?? defaultSleep;
  const capStart = now.getTime() - maxWindowHours * HOUR_MS;

  const sources = database
    .select()
    .from(briefingSources)
    .where(
      and(
        eq(briefingSources.instanceId, options.instanceId),
        eq(briefingSources.active, true),
      ),
    )
    .orderBy(asc(briefingSources.addedAt), asc(briefingSources.id))
    .all();

  const sourceReports: SourceFetchReport[] = [];
  let youtubeRequests = 0;

  for (const source of sources) {
    const windowStart = source.lastFetchAt
      ? new Date(Math.max(source.lastFetchAt.getTime(), capStart))
      : new Date(now.getTime() - lookbackHours * HOUR_MS);

    const report: SourceFetchReport = {
      sourceId: source.id,
      name: source.name,
      url: source.url,
      status: "error",
      windowStart: windowStart.toISOString(),
      parsed: 0,
      inWindow: 0,
      inserted: 0,
      duplicates: 0,
      outOfWindow: 0,
    };

    const headers: Record<string, string> = { ...REQUEST_HEADERS };
    if (source.etag) headers["If-None-Match"] = source.etag;
    if (source.lastModified) {
      headers["If-Modified-Since"] = source.lastModified;
    }

    try {
      // YouTube risponde 503 se lo interroghi a raffica dalla stessa uscita: si va a passo.
      if (source.kind === "youtube" && youtubePaceMs > 0) {
        if (youtubeRequests > 0) await sleep(youtubePaceMs);
        youtubeRequests += 1;
      }

      // 429/5xx e cadute di rete si riprovano (con attesa); un 4xx no.
      let res: Response | null = null;
      let lastError: unknown = null;
      for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
        try {
          const candidate = await fetchImpl(source.url, {
            method: "GET",
            headers,
            redirect: "follow",
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (
            (candidate.status === 429 || candidate.status >= 500) &&
            attempt < retryDelays.length
          ) {
            await candidate.body?.cancel().catch(() => {});
            await sleep(retryDelays[attempt]!);
            continue;
          }
          res = candidate;
          break;
        } catch (error) {
          lastError = error;
          if (attempt >= retryDelays.length) break;
          await sleep(retryDelays[attempt]!);
        }
      }
      if (!res) throw lastError ?? new Error("fetch fallito");

      if (res.status === 304) {
        await res.body?.cancel().catch(() => {});
        database
          .update(briefingSources)
          .set({
            lastFetchAt: now,
            etag: res.headers.get("etag") ?? source.etag,
            lastModified:
              res.headers.get("last-modified") ?? source.lastModified,
            // Un fetch riuscito azzera l'errore precedente (ticket 187).
            lastError: null,
            lastErrorAt: null,
          })
          .where(
            and(
              eq(briefingSources.id, source.id),
              eq(briefingSources.instanceId, options.instanceId),
            ),
          )
          .run();
        report.status = "not_modified";
        report.httpStatus = 304;
        sourceReports.push(report);
        continue;
      }

      report.httpStatus = res.status;
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => {});
        report.status = "error";
        report.error = `HTTP ${res.status}`;
        recordSourceError(database, options.instanceId, source.id, report.error, now);
        sourceReports.push(report);
        continue;
      }

      const xml = await res.text();
      const parsed = parseFeed(xml, { baseUrl: source.url });
      if (parsed.format === "unknown") {
        report.status = "error";
        report.error = "Formato feed non riconosciuto";
        recordSourceError(database, options.instanceId, source.id, report.error, now);
        sourceReports.push(report);
        continue;
      }

      report.parsed = parsed.items.length;

      for (const item of parsed.items) {
        // Data illeggibile o assente: come la skill, si tratta come "adesso" (in finestra).
        const publishedAt = item.publishedAt ?? now;
        if (publishedAt.getTime() < windowStart.getTime()) {
          report.outOfWindow += 1;
          continue;
        }
        report.inWindow += 1;

        const inserted = database
          .insert(briefingItems)
          .values({
            id: crypto.randomUUID(),
            instanceId: options.instanceId,
            sourceId: source.id,
            guid: item.guid,
            url: item.url,
            title: item.title,
            summary: item.summary || null,
            publishedAt,
            fetchedAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: briefingItems.id })
          .get();
        if (inserted) report.inserted += 1;
        else report.duplicates += 1;
      }

      // Fetch riuscito: lo stato della fonte (ETag compreso) avanza qui.
      database
        .update(briefingSources)
        .set({
          lastFetchAt: now,
          etag: res.headers.get("etag") ?? null,
          lastModified: res.headers.get("last-modified") ?? null,
          lastError: null,
          lastErrorAt: null,
        })
        .where(
          and(
            eq(briefingSources.id, source.id),
            eq(briefingSources.instanceId, options.instanceId),
          ),
        )
        .run();
      report.status = "ok";
    } catch (error) {
      report.status = "error";
      report.error = errorMessage(error);
      recordSourceError(database, options.instanceId, source.id, report.error, now);
    }

    sourceReports.push(report);
  }

  return {
    instanceId: options.instanceId,
    fetchedAt: now.toISOString(),
    sources: sourceReports,
    totalParsed: sourceReports.reduce((sum, entry) => sum + entry.parsed, 0),
    totalInserted: sourceReports.reduce((sum, entry) => sum + entry.inserted, 0),
    errors: sourceReports.filter((entry) => entry.status === "error").length,
  };
}
