import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDataDir, safeResolveUnder } from "@core/pi/paths";
import type { PluginSecretReader } from "@core/secrets/service";

/**
 * Wrapper del CLI `ytm` vendorizzato (ticket 197).
 *
 * Il plugin non riscrive YouTube Music: lancia `plugins/media/server/ytm/ytm.py`
 * (copia pinnata della skill `youtube-music`, unico override `YTM_DATA_DIR` in
 * `ytmlib/config.py`) e tratta **i codici di uscita come contratto**:
 *
 * | codice | esito             |
 * | ------ | ----------------- |
 * | 0      | ok (JSON)         |
 * | 1      | sessione morta    |
 * | 2      | errore d'uso      |
 * | 3      | rate limit/gating |
 *
 * Regole non negoziabili:
 * - **una chiamata alla volta** (coda di modulo): InnerTube in parallelo risponde 429;
 * - il segreto d'istanza `session` viene materializzato in
 *   `<DATA>/private/media/<instanceId>/browser.json` (0600, fuori dal workspace) e
 *   `YTM_DATA_DIR` punta lì; il file non compare **mai** in log, errori o risposte;
 * - timeout su ogni processo: un `ytm` appeso non blocca la coda per sempre;
 * - nessun comando `auth` è raggiungibile dal wrapper: la sessione arriva dal segreto.
 */

export type YtmErrorOutcome =
  | "sessione_morta"
  | "uso"
  | "rate_limit"
  | "non_disponibile"
  | "timeout"
  | "errore";

export class YtmError extends Error {
  readonly outcome: YtmErrorOutcome;
  readonly exitCode: number | null;

  constructor(
    message: string,
    outcome: YtmErrorOutcome,
    exitCode: number | null = null,
  ) {
    super(message);
    this.name = "YtmError";
    this.outcome = outcome;
    this.exitCode = exitCode;
  }
}

/** Codice 1: la sessione non c'è, è scaduta o non è valida. Non si ripara da sola. */
export class YtmSessionDeadError extends YtmError {
  constructor(message: string) {
    super(message, "sessione_morta", 1);
    this.name = "YtmSessionDeadError";
  }
}

/** Codice 2: comando o argomenti sbagliati. */
export class YtmUsageError extends YtmError {
  constructor(message: string) {
    super(message, "uso", 2);
    this.name = "YtmUsageError";
  }
}

/** Codice 3: rate limit o gating anti-bot. Fermarsi, non ritentare in loop. */
export class YtmRateLimitError extends YtmError {
  constructor(message: string) {
    super(message, "rate_limit", 3);
    this.name = "YtmRateLimitError";
  }
}

/**
 * Codice 4: azione applicativa non disponibile per il brano richiesto (es. un
 * video musicale da salvare in libreria). Non e un rate limit: non serve aspettare.
 */
export class YtmUnavailableError extends YtmError {
  constructor(message: string) {
    super(message, "non_disponibile", 4);
    this.name = "YtmUnavailableError";
  }
}

/** Il processo non ha risposto entro il timeout. */
export class YtmTimeoutError extends YtmError {
  constructor(message: string) {
    super(message, "timeout", null);
    this.name = "YtmTimeoutError";
  }
}

export interface YtmProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export interface YtmRunnerOptions {
  /** Variabili d'ambiente aggiuntive (oggi solo `YTM_DATA_DIR`). */
  env: Record<string, string>;
  timeoutMs: number;
  signal?: AbortSignal;
}

export type YtmRunner = (
  args: string[],
  opts: YtmRunnerOptions,
) => Promise<YtmProcessResult>;

export interface YtmSessionPayload {
  cookie: string;
  authorization?: string;
  "x-goog-authuser"?: string;
  origin?: string;
  dataSyncId?: string;
  authUser?: string;
  visitorData?: string;
  clientVersion?: string;
  capturedAt?: string;
}

export interface YtmSessionStatus {
  state: "viva" | "morta" | "assente" | "sconosciuta";
  live: boolean;
  /** Data di cattura della sessione (`capturedAt` del segreto), ISO 8601 o `null`. */
  updatedAt: string | null;
  /** Quando è stata fatta questa verifica. */
  checkedAt: string;
  /** Comando da copiare per rinnovare la sessione (l'id è sempre accettato). */
  command: string;
  /** Dettaglio leggibile solo per stati non netti (mai contiene il segreto). */
  message?: string;
}

export interface YtmOptions {
  /**
   * Comando base (default: `[YTM_UV_BIN o "uv", "run", plugins/media/server/ytm/ytm.py]`).
   * Nei test si passa `[process.execPath, "fake-ytm.ts"]`, cross-platform.
   */
  command?: readonly string[];
  /** Runner alternativo (test). */
  runner?: YtmRunner;
  dataDir?: string;
  /** Lettore dei segreti d'istanza (`options.getSecret` del Core). */
  getSecret?: PluginSecretReader;
  /** Timeout di un singolo processo `ytm` (default 120 s). */
  timeoutMs?: number;
  now?: () => Date;
  /** Cache breve delle letture account (default 30 s, 0 = nessuna cache). */
  cacheTtlMs?: number;
}

export const YTM_ORIGIN = "https://music.youtube.com";
export const YTM_LOGIN_COMMAND = "bun run ytm-login";
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_PRIVATE_BUCKET = "media";

export function ytmLoginCommand(instanceId: string): string {
  return `${YTM_LOGIN_COMMAND} -- --instance ${instanceId}`;
}

function tail(text: string, max = 400): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(clean.length - max) : clean;
}

function sapisidFromCookie(cookie: string): string | null {
  const match = /(?:^|;\s*)__Secure-3PAPISID=([^;]+)/.exec(cookie);
  return match?.[1]?.trim() || null;
}

/**
 * Redige qualunque cosa assomigli a una sessione o a un header di autenticazione.
 * Usata su stderr/stdout prima di finire in un messaggio d'errore o in un log.
 */
export function redactYtmText(text: string, privateDir?: string): string {
  let out = text;
  if (privateDir) {
    const escaped = privateDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), "[cartella privata]");
  }
  out = out.replace(/SAPISIDHASH\s+\S+/gi, "SAPISIDHASH [redatto]");
  out = out.replace(
    /(__Secure-3PAPISID|__Secure-1PAPISID|__Secure-3PSID|SAPISID|SID|HSID|SSID|APISID|NID)\s*=\s*[^;\s"']+/gi,
    "$1=[redatto]",
  );
  out = out.replace(
    /("?(?:cookie|authorization|x-goog-authuser|origin)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi,
    "$1[redatto]",
  );
  out = out.replace(/\b[A-Za-z0-9_\-]{48,}\b/g, "[token redatto]");
  return out;
}

/**
 * Valida e legge il payload del segreto `session` scritto dall'helper `ytm-login`.
 * Lancia `YtmSessionDeadError` (senza riportare il valore) se manca la parte che serve.
 */
export function parseYtmSessionSecret(raw: string): YtmSessionPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new YtmSessionDeadError(
      "Sessione YouTube Music non valida: il segreto non è JSON. Rinnovala con `bun run ytm-login`.",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new YtmSessionDeadError(
      "Sessione YouTube Music non valida: il segreto non è un oggetto. Rinnovala con `bun run ytm-login`.",
    );
  }
  const record = parsed as Record<string, unknown>;
  const cookie = typeof record.cookie === "string" ? record.cookie.trim() : "";
  if (!cookie || !sapisidFromCookie(cookie)) {
    throw new YtmSessionDeadError(
      "Sessione YouTube Music non valida: manca il cookie __Secure-3PAPISID. Rinnovala con `bun run ytm-login`.",
    );
  }
  const payload: YtmSessionPayload = { cookie };
  const optional = (key: keyof YtmSessionPayload) => {
    const value = record[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const authorization = optional("authorization");
  const authUser = optional("x-goog-authuser");
  const origin = optional("origin");
  const dataSyncId = optional("dataSyncId");
  const authUserIndex = optional("authUser");
  const visitorData = optional("visitorData");
  const clientVersion = optional("clientVersion");
  const capturedAt = optional("capturedAt");
  if (authorization) payload.authorization = authorization;
  if (authUser) payload["x-goog-authuser"] = authUser;
  if (origin) payload.origin = origin;
  if (dataSyncId) payload.dataSyncId = dataSyncId;
  if (authUserIndex) payload.authUser = authUserIndex;
  if (visitorData) payload.visitorData = visitorData;
  if (clientVersion) payload.clientVersion = clientVersion;
  if (capturedAt) payload.capturedAt = capturedAt;
  return payload;
}

/** `SAPISIDHASH <ts>_<sha1(ts sapisid origin)>`, come lo calcola il CLI. */
export function buildSapisidAuthorization(
  sapisid: string,
  origin: string,
  nowSeconds: number,
): string {
  const stamp = String(Math.trunc(nowSeconds));
  const digest = createHash("sha1")
    .update(`${stamp} ${sapisid} ${origin}`)
    .digest("hex");
  return `SAPISIDHASH ${stamp}_${digest}`;
}

function materializeBrowserJson(
  privateDir: string,
  payload: YtmSessionPayload,
  now: () => Date,
): void {
  fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(privateDir, 0o700);
  } catch {
    // Windows: i permessi POSIX non si applicano allo stesso modo.
  }
  const origin = payload.origin?.trim() || YTM_ORIGIN;
  const authorization =
    payload.authorization?.trim() ||
    buildSapisidAuthorization(
      sapisidFromCookie(payload.cookie) ?? "",
      origin,
      Math.floor(now().getTime() / 1000),
    );
  const authFile = {
    authorization,
    cookie: payload.cookie,
    origin,
    "x-origin": origin,
    "x-goog-authuser": payload["x-goog-authuser"]?.trim() || "0",
  };
  const target = path.join(privateDir, "browser.json");
  fs.writeFileSync(target, JSON.stringify(authFile, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    // Windows: vedi sopra.
  }
}

function removeMaterializedSession(privateDir: string): void {
  try {
    fs.rmSync(path.join(privateDir, "browser.json"), { force: true });
  } catch {
    // best-effort: non deve mascherare l'errore vero
  }
}

/** Coda **globale** di modulo: nessun `ytm` in parallelo, nemmeno fra istanze. */
let ytmQueue: Promise<unknown> = Promise.resolve();

function enqueueYtm<T>(task: () => Promise<T>): Promise<T> {
  const run = ytmQueue.then(
    () => task(),
    () => task(),
  );
  ytmQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function spawnYtmRunner(command: readonly string[]): YtmRunner {
  const [bin, ...prefix] = command;
  if (!bin) throw new YtmError("Comando ytm mancante.", "errore");
  return (args, { env, timeoutMs, signal } = { env: {}, timeoutMs: DEFAULT_TIMEOUT_MS }) =>
    new Promise<YtmProcessResult>((resolve, reject) => {
      const child = spawn(bin, [...prefix, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ...env },
        ...(signal ? { signal } : {}),
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGTERM");
        } catch {
          // già uscito
        }
        killTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // già uscito
          }
        }, 500);
        killTimer.unref?.();
      }, Math.max(1, timeoutMs));
      const finish = (fn: () => void) => {
        clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        fn();
      };
      child.on("error", (err) => finish(() => reject(err)));
      child.on("close", (code) => {
        finish(() =>
          resolve({
            exitCode: code ?? (timedOut ? 124 : 1),
            stdout,
            stderr,
            timedOut,
          }),
        );
      });
    });
}

interface LoadedSecret {
  payload: YtmSessionPayload | null;
  reason: "assente" | "invalida" | null;
  capturedAt: string | null;
}

function capturedAtFromRaw(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return typeof parsed?.capturedAt === "string" && parsed.capturedAt.trim()
      ? parsed.capturedAt.trim()
      : null;
  } catch {
    return null;
  }
}

function parseJsonStdout(
  stdout: string,
  privateDir: string,
  what: string,
): unknown {
  const text = stdout.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Difesa: se una riga di progresso è finita su stdout davanti al JSON (es.
    // `like --json`, collaudo dal vivo 2026-12-17), si prende l'ultimo oggetto JSON
    // valido invece di buttare via una scrittura già riuscita.
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!.trim();
      if (!line.startsWith("{") || !line.endsWith("}")) continue;
      try {
        return JSON.parse(line);
      } catch {
        // riga non JSON: si continua a salire
      }
    }
    throw new YtmError(
      `ytm non ha restituito JSON valido per ${what}: ${tail(
        redactYtmText(text, privateDir),
        160,
      )}`,
      "errore",
    );
  }
}

function failureReasonsFromStdout(stdout: string): string[] {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(line) as {
        falliti?: Array<{ errore?: unknown }>;
      };
      if (!Array.isArray(parsed.falliti)) continue;
      return parsed.falliti
        .map((item) => (typeof item?.errore === "string" ? item.errore.trim() : ""))
        .filter(Boolean);
    } catch {
      // riga non JSON: si continua a salire
    }
  }
  return [];
}

function unavailableActionLabel(args: readonly string[]): string {
  if (args[0] === "library" && args[1] === "add") return "salvare questo brano in libreria";
  if (args[0] === "library" && args[1] === "remove") return "togliere questo brano dalla libreria";
  if (args[0] === "library" && args[1] === "subscribe") return "iscrivere questo artista";
  if (args[0] === "library" && args[1] === "unsubscribe") return "disiscrivere questo artista";
  return "completare questa azione su YouTube Music";
}

function interpretFailure(
  result: YtmProcessResult,
  privateDir: string,
  timeoutMs: number,
  args: readonly string[] = [],
): never {
  const detail = tail(
    redactYtmText(`${result.stderr}\n${result.stdout}`, privateDir),
  );
  if (result.timedOut) {
    throw new YtmTimeoutError(
      `ytm non ha risposto entro ${Math.round(timeoutMs / 1000)}s: processo interrotto.`,
    );
  }
  switch (result.exitCode) {
    case 1:
      throw new YtmSessionDeadError(
        `Sessione YouTube Music morta o non valida: rinnovala dal pannello con \`${YTM_LOGIN_COMMAND}\`.${
          detail ? ` (${detail})` : ""
        }`,
      );
    case 2:
      throw new YtmUsageError(
        `ytm ha rifiutato il comando (uso non valido).${detail ? ` ${detail}` : ""}`,
      );
    case 3:
      throw new YtmRateLimitError(
        `YouTube Music ha limitato o bloccato le richieste (rate limit/gating): fermarsi e riprovare più tardi.${
          detail ? ` (${detail})` : ""
        }`,
      );
    case 4: {
      const reasons = failureReasonsFromStdout(result.stdout);
      const reason = reasons.length > 0 ? reasons.join("; ") : detail || "azione non disponibile";
      throw new YtmUnavailableError(
        `Non riesco a ${unavailableActionLabel(args)}: ${reason}`,
      );
    }
    default:
      throw new YtmError(
        `ytm è fallito (codice ${result.exitCode}).${detail ? ` ${detail}` : ""}`,
        "errore",
        result.exitCode,
      );
  }
}

export interface YtmAccountInfo {
  accountName: string | null;
  channelHandle: string | null;
  accountPhotoUrl: string | null;
}

export interface YtmService {
  doctor(instanceId: string): Promise<YtmSessionStatus>;
  accountInfo(instanceId: string, signal?: AbortSignal): Promise<YtmAccountInfo>;
  accountPlaylists(instanceId: string, signal?: AbortSignal): Promise<unknown>;
  likedSongs(
    instanceId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  subscriptions(
    instanceId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  libraryAlbums(
    instanceId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  libraryArtists(
    instanceId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  libraryAdd(
    instanceId: string,
    videoIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  libraryRemove(
    instanceId: string,
    videoIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  subscribeArtists(
    instanceId: string,
    channelIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  unsubscribeArtists(
    instanceId: string,
    channelIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  search(
    instanceId: string,
    query: string,
    options?: { limit?: number; filter?: string; signal?: AbortSignal },
  ): Promise<unknown>;
  library(
    instanceId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  history(
    instanceId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  playlistList(instanceId: string, signal?: AbortSignal): Promise<unknown>;
  playlistShow(
    instanceId: string,
    playlistId: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<unknown>;
  playlistCreate(
    instanceId: string,
    input: { title: string; description?: string; public?: boolean },
    signal?: AbortSignal,
  ): Promise<unknown>;
  playlistAdd(
    instanceId: string,
    playlistId: string,
    videoIds: readonly string[],
    options?: { duplicates?: boolean; signal?: AbortSignal },
  ): Promise<unknown>;
  playlistRemoveItems(
    instanceId: string,
    playlistId: string,
    videoIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ ok: true; output: string }>;
  playlistEdit(
    instanceId: string,
    playlistId: string,
    patch: {
      title?: string;
      description?: string;
      privacy?: "PRIVATE" | "PUBLIC" | "UNLISTED";
    },
    signal?: AbortSignal,
  ): Promise<unknown>;
  playlistDelete(
    instanceId: string,
    playlistId: string,
    signal?: AbortSignal,
  ): Promise<unknown>;
  like(
    instanceId: string,
    videoIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  unlike(
    instanceId: string,
    videoIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
}

export function createYtm(options: YtmOptions = {}): YtmService {
  const uvBin = process.env.YTM_UV_BIN?.trim() || "uv";
  const vendoredScript = path.resolve(import.meta.dir, "ytm", "ytm.py");
  const command = options.command ?? [uvBin, "run", vendoredScript];
  const runner = options.runner ?? spawnYtmRunner(command);
  const timeoutMs = Math.max(1, Math.trunc(options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const now = options.now ?? (() => new Date());
  const cacheTtlMs = Math.max(0, Math.trunc(options.cacheTtlMs ?? 30_000));
  const accountCache = new Map<string, { at: number; value: unknown }>();

  function cacheKey(instanceId: string, name: string, params: unknown): string {
    return `${instanceId}:${name}:${JSON.stringify(params ?? null)}`;
  }

  function invalidateAccountCache(instanceId: string): void {
    const prefix = `${instanceId}:`;
    for (const key of [...accountCache.keys()]) {
      if (key.startsWith(prefix)) accountCache.delete(key);
    }
  }

  async function cachedJson<T>(
    instanceId: string,
    name: string,
    params: unknown,
    args: string[],
    signal?: AbortSignal,
  ): Promise<T> {
    const key = cacheKey(instanceId, name, params);
    if (cacheTtlMs > 0) {
      const hit = accountCache.get(key);
      if (hit && now().getTime() - hit.at <= cacheTtlMs) {
        return hit.value as T;
      }
    }
    const data = await json<T>(instanceId, args, signal);
    if (cacheTtlMs > 0) {
      accountCache.set(key, { at: now().getTime(), value: data });
    }
    return data;
  }

  function privateDirFor(instanceId: string): string {
    return safeResolveUnder(
      getDataDir(options.dataDir),
      "private",
      DEFAULT_PRIVATE_BUCKET,
      instanceId,
    );
  }

  function loadSecret(instanceId: string): LoadedSecret {
    if (!options.getSecret) return { payload: null, reason: "assente", capturedAt: null };
    let raw: string;
    try {
      raw = options.getSecret(instanceId, "session");
    } catch {
      return { payload: null, reason: "assente", capturedAt: null };
    }
    const capturedAt = capturedAtFromRaw(raw);
    try {
      return { payload: parseYtmSessionSecret(raw), reason: null, capturedAt };
    } catch {
      return { payload: null, reason: "invalida", capturedAt };
    }
  }

  /** Esegue il CLI dentro la coda, dopo aver materializzato la sessione dell'istanza. */
  function invoke(
    instanceId: string,
    args: string[],
    opts: { json: boolean; signal?: AbortSignal },
  ): Promise<{ stdout: string; data: unknown }> {
    if (args[0] === "auth") {
      return Promise.reject(
        new YtmUsageError(
          "Il comando auth non è disponibile dal plugin: la sessione si carica con ytm-login.",
        ),
      );
    }
    return enqueueYtm(async () => {
      const privateDir = privateDirFor(instanceId);
      const loaded = loadSecret(instanceId);
      if (!loaded.payload) {
        removeMaterializedSession(privateDir);
        if (loaded.reason === "invalida") {
          throw new YtmSessionDeadError(
            "Sessione YouTube Music non valida: manca __Secure-3PAPISID o il segreto è corrotto. Rinnovala con `bun run ytm-login`.",
          );
        }
        throw new YtmSessionDeadError(
          "Sessione YouTube Music non impostata: il titolare deve caricala dal pannello con `bun run ytm-login`.",
        );
      }
      materializeBrowserJson(privateDir, loaded.payload, now);

      let result: YtmProcessResult;
      try {
        result = await runner(args, {
          env: { YTM_DATA_DIR: privateDir },
          timeoutMs,
          ...(opts.signal ? { signal: opts.signal } : {}),
        });
      } catch (err) {
        const clean = tail(
          redactYtmText(err instanceof Error ? err.message : String(err), privateDir),
          200,
        );
        throw new YtmError(`Impossibile eseguire ytm: ${clean}`, "errore");
      }
      if (result.timedOut || result.exitCode !== 0) {
        interpretFailure(result, privateDir, timeoutMs, args);
      }
      if (!opts.json) {
        return { stdout: result.stdout, data: null };
      }
      return {
        stdout: result.stdout,
        data: parseJsonStdout(result.stdout, privateDir, args.slice(0, 2).join(" ")),
      };
    });
  }

  async function json<T = unknown>(
    instanceId: string,
    args: string[],
    signal?: AbortSignal,
  ): Promise<T> {
    return invokeJson<T>(instanceId, [...args, "--json"], signal);
  }

  /** Come `json`, ma con gli argomenti già completi (le opzioni vanno PRIMA di `--`). */
  async function invokeJson<T = unknown>(
    instanceId: string,
    args: string[],
    signal?: AbortSignal,
  ): Promise<T> {
    const { data } = await invoke(instanceId, args, {
      json: true,
      ...(signal ? { signal } : {}),
    });
    return data as T;
  }

  function withLimit(limit?: number): string[] {
    return limit !== undefined && Number.isFinite(limit)
      ? ["--limit", String(Math.trunc(limit))]
      : [];
  }

  return {
    async doctor(instanceId) {
      const loaded = loadSecret(instanceId);
      const checkedAt = now().toISOString();
      const commandText = ytmLoginCommand(instanceId);
      if (!loaded.payload) {
        return {
          state: loaded.reason === "invalida" ? "morta" : "assente",
          live: false,
          updatedAt: loaded.capturedAt,
          checkedAt,
          command: commandText,
        };
      }
      try {
        const payload = await json<Record<string, unknown>>(instanceId, ["doctor"]);
        const esito =
          typeof payload?.esito === "string" ? payload.esito.toUpperCase() : "";
        const ytLi = payload?.yt_li;
        const live =
          esito === "VIVA" ||
          (esito !== "MORTA" && ytLi !== undefined && String(ytLi) === "1");
        return {
          state: live ? "viva" : "morta",
          live,
          updatedAt: loaded.capturedAt,
          checkedAt,
          command: commandText,
        };
      } catch (err) {
        if (err instanceof YtmSessionDeadError) {
          return {
            state: "morta",
            live: false,
            updatedAt: loaded.capturedAt,
            checkedAt,
            command: commandText,
          };
        }
        if (err instanceof YtmError) {
          return {
            state: "sconosciuta",
            live: false,
            updatedAt: loaded.capturedAt,
            checkedAt,
            command: commandText,
            message: err.message,
          };
        }
        throw err;
      }
    },

    search(instanceId, query, opts = {}) {
      const args = ["search", query, ...withLimit(opts.limit)];
      if (opts.filter?.trim()) args.push("--filter", opts.filter.trim());
      return json(instanceId, args, opts.signal);
    },

    async accountInfo(instanceId, signal) {
      const raw = await cachedJson<Record<string, unknown>>(
        instanceId,
        "accountInfo",
        {},
        ["account", "info"],
        signal,
      );
      const record = raw && typeof raw === "object" ? raw : {};
      const text = (value: unknown) =>
        typeof value === "string" && value.trim() ? value.trim() : null;
      return {
        accountName: text(record.accountName),
        channelHandle: text(record.channelHandle),
        accountPhotoUrl: text(record.accountPhotoUrl),
      };
    },

    accountPlaylists(instanceId, signal) {
      return cachedJson(instanceId, "accountPlaylists", {}, ["playlist", "list"], signal);
    },

    likedSongs(instanceId, opts = {}) {
      return cachedJson(
        instanceId,
        "likedSongs",
        { limit: opts.limit ?? 25 },
        ["library", "liked", ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    subscriptions(instanceId, opts = {}) {
      return cachedJson(
        instanceId,
        "subscriptions",
        { limit: opts.limit ?? 25 },
        ["library", "subscriptions", ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    libraryAlbums(instanceId, opts = {}) {
      return cachedJson(
        instanceId,
        "libraryAlbums",
        { limit: opts.limit ?? 25 },
        ["library", "albums", ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    libraryArtists(instanceId, opts = {}) {
      return cachedJson(
        instanceId,
        "libraryArtists",
        { limit: opts.limit ?? 25 },
        ["library", "artists", ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    async libraryAdd(instanceId, videoIds, signal) {
      if (videoIds.length === 0) {
        throw new YtmUsageError("Nessun brano da salvare in libreria.");
      }
      const data = await invokeJson(
        instanceId,
        ["library", "add", "--json", "--", ...videoIds],
        signal,
      );
      invalidateAccountCache(instanceId);
      return data;
    },

    async libraryRemove(instanceId, videoIds, signal) {
      if (videoIds.length === 0) {
        throw new YtmUsageError("Nessun brano da togliere dalla libreria.");
      }
      const data = await invokeJson(
        instanceId,
        ["library", "remove", "--json", "--", ...videoIds],
        signal,
      );
      invalidateAccountCache(instanceId);
      return data;
    },

    async subscribeArtists(instanceId, channelIds, signal) {
      if (channelIds.length === 0) {
        throw new YtmUsageError("Nessun artista da seguire.");
      }
      const args = ["library", "subscribe", "--json", "--", ...channelIds];
      // subscribe accetta channelId; il separatore protegge id che iniziano con -.
      const data = await invokeJson(instanceId, args, signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    async unsubscribeArtists(instanceId, channelIds, signal) {
      if (channelIds.length === 0) {
        throw new YtmUsageError("Nessun artista da smettere di seguire.");
      }
      const args = ["library", "unsubscribe", "--json", "--", ...channelIds];
      const data = await invokeJson(instanceId, args, signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    library(instanceId, opts = {}) {
      return json(
        instanceId,
        ["library", "songs", ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    history(instanceId, opts = {}) {
      return cachedJson(
        instanceId,
        "history",
        { limit: opts.limit ?? 25 },
        ["history", ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    playlistList(instanceId, signal) {
      return json(instanceId, ["playlist", "list"], signal);
    },

    playlistShow(instanceId, playlistId, opts = {}) {
      return json(
        instanceId,
        ["playlist", "show", playlistId, ...withLimit(opts.limit)],
        opts.signal,
      );
    },

    async playlistCreate(instanceId, input, signal) {
      const args = ["playlist", "create", input.title];
      if (input.description !== undefined) {
        args.push("--description", input.description);
      }
      if (input.public) args.push("--public");
      const data = await json(instanceId, args, signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    async playlistAdd(instanceId, playlistId, videoIds, opts = {}) {
      // `--` prima dei videoId: ~6% degli id inizia con un trattino e per argparse
      // sembrerebbe un'opzione (regola del CLI, vale per add/remove-items/like/unlike).
      // Le opzioni stanno PRIMA di `--`: dopo sono tutte posizionali.
      const args = ["playlist", "add", playlistId, "--json"];
      if (opts.duplicates) args.push("--duplicates");
      args.push("--", ...videoIds);
      const data = await invokeJson(instanceId, args, opts.signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    async playlistRemoveItems(instanceId, playlistId, videoIds, signal) {
      // `remove-items` non ha `--json`: si legge lo stdout (ricevuta) e si redige.
      const { stdout } = await invoke(
        instanceId,
        ["playlist", "remove-items", playlistId, "--", ...videoIds],
        { json: false, ...(signal ? { signal } : {}) },
      );
      invalidateAccountCache(instanceId);
      return {
        ok: true,
        output: redactYtmText(stdout.trim(), privateDirFor(instanceId)),
      };
    },

    async playlistEdit(instanceId, playlistId, patch, signal) {
      const args = ["playlist", "edit", playlistId];
      if (patch.title !== undefined) args.push("--title", patch.title);
      if (patch.description !== undefined) {
        args.push("--description", patch.description);
      }
      if (patch.privacy !== undefined) args.push("--privacy", patch.privacy);
      const data = await json(instanceId, args, signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    async playlistDelete(instanceId, playlistId, signal) {
      const data = await json(instanceId, ["playlist", "delete", playlistId], signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    async like(instanceId, videoIds, signal) {
      const data = await invokeJson(instanceId, ["like", "--json", "--", ...videoIds], signal);
      invalidateAccountCache(instanceId);
      return data;
    },

    async unlike(instanceId, videoIds, signal) {
      const data = await invokeJson(instanceId, ["unlike", "--json", "--", ...videoIds], signal);
      invalidateAccountCache(instanceId);
      return data;
    },
  };
}
