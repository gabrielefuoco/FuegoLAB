import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDataDir, safeResolveUnder } from "@core/pi/paths";
import type { PluginSecretReader } from "@core/secrets/service";
import {
  cleanSubtitleText,
  transcriptToMarkdown,
} from "./subtitles";
import { buildYoutubeCookieJar } from "./youtubeCookies";
import { parseYtmSessionSecret } from "./ytm";

/**
 * Wrapper di `yt-dlp` per il lato **video** del plugin Media (ticket 199).
 *
 * Tutto è pubblico: niente sessione, niente cookie. `yt-dlp` serve per tre cose:
 * 1. risolvere/validare un canale (URL o handle → `channel_id` + nome proposto);
 * 2. il catalogo leggero di un canale (solo `id` + `titolo`, `--flat-playlist`);
 * 3. i **soli sottotitoli** (`it`/`en`), mai audio o video.
 *
 * Come `yt_sub.py`: si sonda prima il video (una richiesta), si scaricano solo le lingue
 * che esistono, e fra una chiamata e l'altra si aspetta un delay (`minIntervalMs`) per non
 * farsi bloccare. Le chiamate sono serializzate: mai due processi `yt-dlp` insieme.
 *
 * Se YouTube blocca o ritarda (429, gating anti-bot) si solleva `YtDlpRateLimitError` e
 * il tool lo dice all'agente, che si ferma: nessun retry in loop.
 */

export interface YtDlpProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type YtDlpRunner = (
  args: string[],
  opts: { signal?: AbortSignal },
) => Promise<YtDlpProcessResult>;

export class YtDlpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YtDlpError";
  }
}

/** YouTube ha bloccato o ritardato la richiesta (429 / gating anti-bot): fermarsi. */
export class YtDlpRateLimitError extends YtDlpError {
  constructor(
    message = "YouTube sta bloccando o ritardando le richieste (429/gating). Mi fermo qui: riprova più tardi.",
  ) {
    super(message);
    this.name = "YtDlpRateLimitError";
  }
}

/**
 * `yt-dlp` non è eseguibile in questo processo (binario assente / non nel PATH): la
 * trascrizione non può partire. Errore tipizzato, distinto da un fallimento di YouTube.
 */
export class YtDlpUnavailableError extends YtDlpError {
  constructor(
    message = "yt-dlp non è disponibile sul server: la trascrizione non può partire.",
  ) {
    super(message);
    this.name = "YtDlpUnavailableError";
  }
}

/**
 * La sessione Google/YouTube non c'è (`assente`) o i cookie non sono più validi
 * (`morta`). È lo stesso segreto `session` di YouTube Music: non si ripara da sola.
 */
export class YtDlpSessionDeadError extends YtDlpError {
  readonly state: "morta" | "assente";

  constructor(
    message = "Sessione YouTube non valida o assente: rinnovala con `bun run ytm-login`.",
    state: "morta" | "assente" = "morta",
  ) {
    super(message);
    this.name = "YtDlpSessionDeadError";
    this.state = state;
  }
}

/** Il video non ha sottotitoli (né manuali né automatici) in nessuna delle lingue chieste. */
export class YtDlpNoSubtitlesError extends YtDlpError {
  constructor(message = "Il video non ha sottotitoli in italiano o inglese.") {
    super(message);
    this.name = "YtDlpNoSubtitlesError";
  }
}

/** Testo che YouTube usa quando limita o chiede di autenticarsi (gating). */
const RATE_LIMIT_RE =
  /(http error 429|429:\s*too many requests|too many requests|sign in to confirm you.?re not a bot|sign in to confirm your age|not a bot|rate.?limit)/i;

/** Testo che YouTube usa quando i cookie non bastano più (playlist privata/login). */
const AUTH_RE = /(login required|please sign in|cookies are no longer valid|private playlist|this playlist is private)/i;

export function isYtDlpRateLimitText(text: string): boolean {
  return RATE_LIMIT_RE.test(text);
}

export function isYtDlpAuthText(text: string): boolean {
  return AUTH_RE.test(text);
}

function tail(text: string, max = 300): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(clean.length - max) : clean;
}

function classifyFailure(result: YtDlpProcessResult): YtDlpError {
  const text = `${result.stderr}\n${result.stdout}`;
  if (isYtDlpRateLimitText(text)) return new YtDlpRateLimitError();
  if (isYtDlpAuthText(text)) return new YtDlpSessionDeadError();
  const detail = tail(result.stderr) || tail(result.stdout) || "nessun dettaglio";
  return new YtDlpError(
    `yt-dlp ha fallito (codice ${result.exitCode}): ${detail}`,
  );
}

/** Runner di default: processo `yt-dlp` vero (o il comando passato, es. finto nei test). */
export function spawnYtDlpRunner(
  command: readonly string[],
): YtDlpRunner {
  const [bin, ...prefix] = command;
  if (!bin) throw new YtDlpError("Comando yt-dlp mancante.");
  return (args, { signal } = {}) =>
    new Promise<YtDlpProcessResult>((resolve, reject) => {
      const child = spawn(bin, [...prefix, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
        ...(signal ? { signal } : {}),
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", (err) => {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "EACCES") {
          reject(
            new YtDlpUnavailableError(
              `yt-dlp non è disponibile sul server (comando "${bin}" non eseguibile: ${code}).`,
            ),
          );
          return;
        }
        reject(
          new YtDlpError(`yt-dlp non è partito: ${err.message}`),
        );
      });
      child.on("close", (code) => {
        resolve({ exitCode: code ?? 1, stdout, stderr });
      });
    });
}

export interface YtDlpOptions {
  /**
   * Comando da eseguire (default: `YT_DLP_BIN` o `yt-dlp` nel PATH). Nei test si passa
   * `[process.execPath, "fake-yt-dlp.ts"]` — niente shebang, cross-platform.
   */
  command?: readonly string[];
  /** Attesa minima fra due invocazioni (anti-ban), default 3000 ms come `yt_sub.py --delay 3`. */
  minIntervalMs?: number;
  /** Runner alternativo (test): di default si lancia il processo. */
  runner?: YtDlpRunner;
  /** Orologio e attesa iniettabili (test del pacing). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Cartella base dei file temporanei dei sottotitoli (default: tmpdir di sistema). */
  tmpDir?: string;
  /** Lettore dei segreti d'istanza (stesso segreto `session` di YouTube Music). */
  getSecret?: PluginSecretReader;
  /** Cartella dati: lo cookie jar temporaneo vive in `<dataDir>/private/media/<instance>/`. */
  dataDir?: string;
  /** Cache breve delle letture account (default 30 s, 0 = nessuna cache). */
  cacheTtlMs?: number;
}

export interface ResolvedChannel {
  channelId: string;
  name: string;
  url: string;
}

export interface ChannelVideoEntry {
  videoId: string;
  title: string;
}

export interface VideoProbe {
  videoId: string;
  title: string;
  channelTitle: string | null;
  availableLangs: string[];
}

export interface TranscribedVideo {
  videoId: string;
  title: string;
  channelTitle: string | null;
  lang: string;
  lines: number;
  chars: number;
  markdown: string;
}

export interface TranscribeOptions {
  /** Lingue chieste, in ordine di preferenza. Default `["it", "en"]`. */
  langs?: readonly string[];
  signal?: AbortSignal;
}

export interface YtDlpAccountItem {
  videoId: string;
  title: string;
  thumbUrl: string | null;
  channelTitle: string | null;
}

export interface YtDlpAccountStatus {
  connected: boolean;
  state: "viva" | "morta" | "assente";
}

export interface YtDlpTranscriptService {
  resolveChannel(input: string, signal?: AbortSignal): Promise<ResolvedChannel>;
  listChannelVideos(
    channelUrl: string,
    limit?: number,
    signal?: AbortSignal,
  ): Promise<ChannelVideoEntry[]>;
  probeVideo(videoId: string, signal?: AbortSignal): Promise<VideoProbe>;
  transcribe(
    videoId: string,
    opts?: TranscribeOptions,
  ): Promise<TranscribedVideo>;
  accountPlaylist(
    instanceId: string,
    list: "WL" | "LL",
    opts?: { limit?: number; signal?: AbortSignal },
  ): Promise<YtDlpAccountItem[]>;
  videoAccountStatus(instanceId: string): Promise<YtDlpAccountStatus>;
}

const YOUTUBE_CHANNEL_PREFIX = "https://www.youtube.com/channel/";
const YOUTUBE_HANDLE_PREFIX = "https://www.youtube.com/";
const DEFAULT_LANGS = ["it", "en"] as const;

/** Id di un video YouTube: `[A-Za-z0-9_-]`, niente separatori di path. */
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function assertVideoId(videoId: string): string {
  const trimmed = videoId.trim();
  if (!VIDEO_ID_RE.test(trimmed)) {
    throw new YtDlpError(
      `videoId non valido: "${videoId}" (attesi lettere, numeri, - e _).`,
    );
  }
  return trimmed;
}

function watchUrl(videoId: string): string {
  return `https://youtu.be/${videoId}`;
}

/**
 * Normalizza l'input del canale in URL YouTube: handle (`@nome` o `nome`), URL completo
 * (anche senza schema) o `channel_id` (`UC…`). Restituisce anche il `channel_id` quando
 * si legge già dall'URL (poi la validazione vera la fa `yt-dlp`).
 */
export function normalizeChannelInput(input: string): {
  url: string;
  channelId: string | null;
} {
  const raw = input.trim();
  if (!raw) {
    throw new YtDlpError("Serve l'URL o l'handle del canale.");
  }
  if (/^UC[A-Za-z0-9_-]{10,}$/.test(raw)) {
    return { url: `${YOUTUBE_CHANNEL_PREFIX}${raw}`, channelId: raw };
  }
  if (raw.startsWith("@")) {
    if (!/^@[A-Za-z0-9._-]+$/.test(raw)) {
      throw new YtDlpError(`Handle non valido: "${raw}".`);
    }
    return { url: `${YOUTUBE_HANDLE_PREFIX}${raw}`, channelId: null };
  }

  let url: string | null = null;
  if (/^https?:\/\//i.test(raw)) {
    url = raw;
  } else if (/^(www\.)?youtube\.com\//i.test(raw)) {
    url = `https://${raw}`;
  } else if (/^youtu\.be\//i.test(raw)) {
    url = `https://${raw}`;
  }
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new YtDlpError(`URL del canale non valido: "${raw}".`);
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "youtube.com" && host !== "m.youtube.com" && host !== "youtu.be") {
      throw new YtDlpError(`Non è un URL YouTube: "${raw}".`);
    }
    const fromPath = parsed.pathname.match(/\/channel\/(UC[A-Za-z0-9_-]+)/);
    const fromQuery = parsed.searchParams.get("channel_id");
    const channelId =
      fromPath?.[1] ?? (fromQuery && /^UC[A-Za-z0-9_-]+$/.test(fromQuery) ? fromQuery : null);
    return { url, channelId };
  }

  // Handle nudo (`nome`): su YouTube è `@nome`.
  if (/^[A-Za-z0-9._-]+$/.test(raw)) {
    return { url: `${YOUTUBE_HANDLE_PREFIX}@${raw}`, channelId: null };
  }
  throw new YtDlpError(`URL o handle del canale non riconosciuto: "${raw}".`);
}

/**
 * La tab `/videos` del canale: la URL nuda di un canale dà solo l'elenco delle tab
 * (skill `youtube-transcribe`), quindi per il catalogo si punta a `/videos`.
 */
export function channelVideosUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (/\/(videos|shorts|streams|playlists)$/i.test(trimmed)) return trimmed;
  return `${trimmed}/videos`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function pickChannelId(data: Record<string, unknown> | null): string | null {
  if (!data) return null;
  const direct = firstNonEmptyString(data.channel_id, data.channelId);
  if (direct && /^UC[A-Za-z0-9_-]+$/.test(direct)) return direct;
  const id = firstNonEmptyString(data.id);
  if (id && /^UC[A-Za-z0-9_-]+$/.test(id)) return id;
  const entries = Array.isArray(data.entries) ? data.entries : [];
  for (const entry of entries) {
    const record = asRecord(entry);
    const fromEntry = firstNonEmptyString(record?.channel_id, record?.channelId);
    if (fromEntry && /^UC[A-Za-z0-9_-]+$/.test(fromEntry)) return fromEntry;
  }
  return null;
}

function subtitleLangKeys(data: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  for (const field of ["subtitles", "automatic_captions"]) {
    const record = asRecord(data[field]);
    if (!record) continue;
    for (const key of Object.keys(record)) {
      if (/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(key)) keys.add(key);
    }
  }
  return [...keys];
}

export function createYtDlp(options: YtDlpOptions = {}): YtDlpTranscriptService {
  const envBin = process.env.YT_DLP_BIN?.trim();
  const command = options.command ?? (envBin ? [envBin] : ["yt-dlp"]);
  const runner = options.runner ?? spawnYtDlpRunner(command);
  const minIntervalMs = Math.max(0, options.minIntervalMs ?? 3000);
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const tmpBase = options.tmpDir ?? os.tmpdir();
  const cacheTtlMs = Math.max(0, Math.trunc(options.cacheTtlMs ?? 30_000));
  const accountCache = new Map<string, { at: number; value: unknown }>();
  /** Istanze in cui yt-dlp ha visto cookie non più validi (finché non rinnovati). */
  const deadInstances = new Set<string>();

  function loadCookieHeader(
    instanceId: string,
  ): { ok: true; cookie: string } | { ok: false; state: "morta" | "assente"; message: string } {
    if (!options.getSecret) {
      return {
        ok: false,
        state: "assente",
        message:
          "Sessione YouTube assente: il titolare deve caricarla dal pannello con `bun run ytm-login`.",
      };
    }
    let raw: string;
    try {
      raw = options.getSecret(instanceId, "session");
    } catch {
      return {
        ok: false,
        state: "assente",
        message:
          "Sessione YouTube assente: il titolare deve caricarla dal pannello con `bun run ytm-login`.",
      };
    }
    try {
      const payload = parseYtmSessionSecret(raw);
      return { ok: true, cookie: payload.cookie };
    } catch {
      return {
        ok: false,
        state: "morta",
        message:
          "Sessione YouTube non valida: rinnovala dal pannello con `bun run ytm-login`.",
      };
    }
  }

  function privateDirFor(instanceId: string): string {
    return safeResolveUnder(
      getDataDir(options.dataDir),
      "private",
      "media",
      instanceId,
    );
  }

  /** File Netscape 0600 nella cartella privata; restituisce anche il cleanup. */
  function materializeCookieJar(instanceId: string, cookieHeader: string): {
    file: string;
    cleanup: () => void;
  } {
    const dir = privateDirFor(instanceId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Windows: permessi POSIX non applicabili allo stesso modo.
    }
    const file = path.join(dir, `yt-dlp-cookies-${randomUUID()}.txt`);
    fs.writeFileSync(file, buildYoutubeCookieJar(cookieHeader), {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      // Windows
    }
    return {
      file,
      cleanup: () => {
        try {
          fs.rmSync(file, { force: true });
        } catch {
          // best-effort
        }
      },
    };
  }

  // Coda serializzata + delay minimo fra l'inizio di due invocazioni (come `yt_sub.py`).
  let lastStart: number | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  function invoke(
    args: string[],
    signal?: AbortSignal,
  ): Promise<YtDlpProcessResult> {
    const task = queue.then(async () => {
      if (minIntervalMs > 0 && lastStart !== null) {
        const wait = minIntervalMs - (now() - lastStart);
        if (wait > 0) await sleep(wait);
      }
      lastStart = now();
      return runner(args, { signal });
    });
    queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  function jsonFromResult(result: YtDlpProcessResult, what: string): unknown {
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw new YtDlpError(
        `yt-dlp non ha restituito JSON valido per ${what}: ${tail(result.stdout, 120)}`,
      );
    }
  }

  async function resolveChannel(
    input: string,
    signal?: AbortSignal,
  ): Promise<ResolvedChannel> {
    const normalized = normalizeChannelInput(input);
    const result = await invoke(
      [
        "--flat-playlist",
        "--dump-single-json",
        "--playlist-end",
        "1",
        normalized.url,
      ],
      signal,
    );
    if (result.exitCode !== 0) throw classifyFailure(result);

    const data = asRecord(jsonFromResult(result, "il canale"));
    const channelId = pickChannelId(data) ?? normalized.channelId;
    if (!channelId) {
      throw new YtDlpError(
        `Canale non riconosciuto: "${input}" non espone un channel_id.`,
      );
    }
    const name =
      firstNonEmptyString(
        data?.channel,
        data?.uploader,
        data?.channel_name,
        data?.title,
      ) ?? channelId;
    return {
      channelId,
      name,
      url: `${YOUTUBE_CHANNEL_PREFIX}${channelId}`,
    };
  }

  async function listChannelVideos(
    channelUrl: string,
    limit = 20,
    signal?: AbortSignal,
  ): Promise<ChannelVideoEntry[]> {
    const capped = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
    const result = await invoke(
      [
        "--flat-playlist",
        "--playlist-end",
        String(capped),
        "--print",
        "%(id)s\t%(title)s",
        channelVideosUrl(channelUrl),
      ],
      signal,
    );
    if (result.exitCode !== 0) throw classifyFailure(result);

    const seen = new Set<string>();
    const videos: ChannelVideoEntry[] = [];
    for (const rawLine of result.stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const tab = line.indexOf("\t");
      const id = (tab >= 0 ? line.slice(0, tab) : line).trim();
      const rawTitle = tab >= 0 ? line.slice(tab + 1).trim() : "";
      if (!VIDEO_ID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      const title =
        rawTitle && rawTitle !== "NA" && rawTitle !== "None"
          ? rawTitle
          : id;
      videos.push({ videoId: id, title });
    }
    return videos;
  }

  async function probeVideo(
    videoId: string,
    signal?: AbortSignal,
  ): Promise<VideoProbe> {
    const id = assertVideoId(videoId);
    const result = await invoke(
      ["--skip-download", "--dump-single-json", watchUrl(id)],
      signal,
    );
    if (result.exitCode !== 0) throw classifyFailure(result);

    const data = asRecord(jsonFromResult(result, `il video ${id}`));
    const title = firstNonEmptyString(data?.title) ?? id;
    const channelTitle = firstNonEmptyString(
      data?.channel,
      data?.uploader,
      data?.channel_title,
    );
    return {
      videoId: id,
      title,
      channelTitle,
      availableLangs: subtitleLangKeys(data ?? {}),
    };
  }

  /** Una lingua richiesta è disponibile? Anche come `<lang>-orig` (auto su manuale). */
  function matchLang(want: string, available: readonly string[]): string | null {
    const lower = want.toLowerCase();
    if (available.includes(lower)) return lower;
    const auto = available.find((code) => code.toLowerCase() === `${lower}-orig`);
    return auto ?? null;
  }

  async function downloadSubtitles(
    videoId: string,
    langs: readonly string[],
    outDir: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const result = await invoke(
      [
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        langs.join(","),
        "--sub-format",
        "vtt",
        "-o",
        path.join(outDir, "%(id)s"),
        watchUrl(videoId),
      ],
      signal,
    );
    if (result.exitCode !== 0) throw classifyFailure(result);
  }

  function readDownloadedSubtitles(
    outDir: string,
    videoId: string,
  ): Map<string, string> {
    const found = new Map<string, string>();
    let files: string[] = [];
    try {
      files = fs.readdirSync(outDir);
    } catch {
      return found;
    }
    for (const file of files) {
      if (!file.startsWith(`${videoId}.`)) continue;
      const ext = path.extname(file).toLowerCase();
      if (ext !== ".vtt" && ext !== ".srt") continue;
      const lang = file.slice(videoId.length + 1, file.length - ext.length);
      if (!lang) continue;
      try {
        found.set(lang, fs.readFileSync(path.join(outDir, file), "utf8"));
      } catch {
        // file illeggibile: si ignora
      }
    }
    return found;
  }

  async function transcribe(
    videoId: string,
    opts: TranscribeOptions = {},
  ): Promise<TranscribedVideo> {
    const id = assertVideoId(videoId);
    const wanted = (opts.langs ?? DEFAULT_LANGS)
      .map((lang) => lang.trim().toLowerCase())
      .filter((lang) => lang.length > 0);
    const langs = wanted.length > 0 ? wanted : [...DEFAULT_LANGS];

    const probe = await probeVideo(id, opts.signal);
    const requested: string[] = [];
    const preferences: Array<{ prefer: string; actual: string }> = [];
    for (const want of langs) {
      const actual = matchLang(want, probe.availableLangs);
      if (!actual) continue;
      preferences.push({ prefer: want, actual });
      if (!requested.includes(actual)) requested.push(actual);
    }
    if (requested.length === 0) {
      // Nessuna lingua disponibile: il video si salta, nessun download inutile.
      throw new YtDlpNoSubtitlesError();
    }

    const dir = fs.mkdtempSync(path.join(tmpBase, "fuegolab-media-subs-"));
    try {
      // Una lingua alla volta: YouTube può rispondere 429 su una traduzione automatica
      // (es. \`it\`) mentre l'originale (\`en\`) si scarica — e una sola chiamata con
      // \`--sub-langs it,en\` faceva fallire tutto (QA giro 3, D2).
      let firstError: unknown = null;
      for (const lang of requested) {
        try {
          await downloadSubtitles(id, [lang], dir, opts.signal);
        } catch (error) {
          if (!firstError) firstError = error;
          if (opts.signal?.aborted) throw error;
          continue;
        }
        if (readDownloadedSubtitles(dir, id).size > 0) break;
      }
      const downloaded = readDownloadedSubtitles(dir, id);
      if (downloaded.size === 0) {
        if (firstError) throw firstError;
        throw new YtDlpNoSubtitlesError();
      }

      let chosen: { lang: string; raw: string } | null = null;
      for (const { prefer, actual } of preferences) {
        const raw =
          downloaded.get(actual) ??
          downloaded.get(prefer) ??
          downloaded.get(`${prefer}-orig`);
        if (raw !== undefined) {
          chosen = { lang: prefer, raw };
          break;
        }
      }
      if (!chosen) {
        // Ha scaricato altro (es. lingua non richiesta): si prende il primo file.
        const [lang, raw] = [...downloaded.entries()][0]!;
        chosen = { lang, raw };
      }

      const lines = cleanSubtitleText(chosen.raw);
      if (lines.length === 0) throw new YtDlpNoSubtitlesError();

      const markdown = transcriptToMarkdown({
        videoId: id,
        title: probe.title,
        channelTitle: probe.channelTitle,
        lang: chosen.lang,
        lines,
      });
      return {
        videoId: id,
        title: probe.title,
        channelTitle: probe.channelTitle,
        lang: chosen.lang,
        lines: lines.length,
        chars: markdown.length,
        markdown,
      };
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort
      }
    }
  }

  function cleanField(raw: string): string | null {
    const value = raw.trim();
    if (!value || value === "NA" || value === "None" || value === "null") {
      return null;
    }
    return value;
  }

  async function accountPlaylist(
    instanceId: string,
    list: "WL" | "LL",
    opts: { limit?: number; signal?: AbortSignal } = {},
  ): Promise<YtDlpAccountItem[]> {
    if (deadInstances.has(instanceId)) {
      throw new YtDlpSessionDeadError();
    }
    const loaded = loadCookieHeader(instanceId);
    if (!loaded.ok) {
      throw new YtDlpSessionDeadError(loaded.message, loaded.state);
    }
    const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50) || 50, 1), 100);
    const cacheKey = `${instanceId}:${list}:${limit}`;
    if (cacheTtlMs > 0) {
      const hit = accountCache.get(cacheKey);
      if (hit && now() - hit.at <= cacheTtlMs) {
        return hit.value as YtDlpAccountItem[];
      }
    }

    const jar = materializeCookieJar(instanceId, loaded.cookie);
    let result: YtDlpProcessResult;
    try {
      result = await invoke(
        [
          "--cookies",
          jar.file,
          "--flat-playlist",
          "--playlist-end",
          String(limit),
          "--print",
          "%(id)s\t%(title)s\t%(channel)s\t%(thumbnail)s",
          `https://www.youtube.com/playlist?list=${list}`,
        ],
        opts.signal,
      );
    } finally {
      jar.cleanup();
    }

    if (result.exitCode !== 0) {
      const text = `${result.stderr}\n${result.stdout}`;
      if (isYtDlpAuthText(text)) {
        deadInstances.add(instanceId);
        throw new YtDlpSessionDeadError();
      }
      throw classifyFailure(result);
    }
    deadInstances.delete(instanceId);

    const items: YtDlpAccountItem[] = [];
    const seen = new Set<string>();
    for (const rawLine of result.stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const parts = line.split("\t");
      const videoId = (parts[0] ?? "").trim();
      if (!VIDEO_ID_RE.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);
      const title = cleanField(parts[1] ?? "") ?? videoId;
      const channelTitle = cleanField(parts[2] ?? "");
      const thumb = cleanField(parts[3] ?? "");
      items.push({
        videoId,
        title,
        channelTitle,
        thumbUrl: thumb ?? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      });
      if (items.length >= limit) break;
    }
    if (cacheTtlMs > 0) {
      accountCache.set(cacheKey, { at: now(), value: items });
    }
    return items;
  }

  async function videoAccountStatus(
    instanceId: string,
  ): Promise<YtDlpAccountStatus> {
    if (deadInstances.has(instanceId)) {
      return { connected: false, state: "morta" };
    }
    const loaded = loadCookieHeader(instanceId);
    if (!loaded.ok) {
      return { connected: false, state: loaded.state };
    }
    return { connected: true, state: "viva" };
  }

  return {
    resolveChannel,
    listChannelVideos,
    probeVideo,
    transcribe,
    accountPlaylist,
    videoAccountStatus,
  };
}
