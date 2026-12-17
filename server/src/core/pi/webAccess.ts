import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import dns from "node:dns/promises";
import { createRequire } from "node:module";

/**
 * Accesso al web per gli agenti (ticket 212): l'estensione `pi-web-access` caricata nelle
 * sessioni Pi del Core, con la configurazione del server in `<agentDir>/web-search.json`.
 *
 * Perché un modulo a parte: la configurazione ha **tre** sorgenti che devono restare
 * allineate — il file JSON dell'estensione (fornitori, SSRF, niente comandi), le variabili
 * d'ambiente che l'estensione legge a ogni richiesta (pool Tavily, `PI_CODING_AGENT_DIR`) e
 * la rotazione delle chiavi Brave (che l'estensione non ha: un solo `braveApiKey`). Qui
 * vivono tutte e tre, senza toccare il resto del Core.
 *
 * Regola dura: **le chiavi non finiscono mai nel file di config, nei log o nel prompt.**
 * Stanno solo in memoria (env del processo / key ring) e viaggiano solo verso il fornitore.
 */

/** File di configurazione dell'estensione, dentro l'`agentDir` del server (`data/pi-home`). */
export const WEB_SEARCH_CONFIG_FILE = "web-search.json";

/** Ordine dei fornitori deciso nel grilling: SearXNG → Brave → Tavily → Exa (keyless). */
export const WEB_ACCESS_PROVIDERS = ["searxng", "brave", "tavily", "exa"] as const;

/** Tipi di errore su cui ha senso passare al fornitore successivo. */
export const WEB_ACCESS_FALLBACK_ON = [
  "transient",
  "quota",
  "network",
  "invalid-response",
] as const;

/** Come nell'harness: il loopback è esentato dal guardiano SSRF (SearXNG su 127.0.0.1). */
export const DEFAULT_SSRF_ALLOW_RANGES = ["127.0.0.0/8"] as const;

/** Segnaposto non segreto: l'estensione lo invia, il relay lo sostituisce con la chiave vera. */
export const BRAVE_RELAY_SENTINEL = "fuegolab-rotating";

export const BRAVE_UPSTREAM_BASE_URL = "https://api.search.brave.com/res/v1";

/** Quante chiavi Tavily l'estensione sa leggere dalla pool (`TAVILY_API_KEY_1..20`). */
const TAVILY_POOL_SLOTS = 20;

/** Stato HTTP su cui vale la pena passare alla chiave successiva (429/quota/credito). */
const BRAVE_KEY_RETRY_STATUSES = new Set([401, 402, 403, 429, 432]);

export interface WebAccessOptions {
  searxngBaseUrl?: string;
  braveApiKeys: readonly string[];
  tavilyApiKeys: readonly string[];
  /** CIDR extra esentati dal guardiano SSRF (`WEB_ACCESS_SSRF_ALLOW_RANGES`). */
  ssrfAllowRanges: readonly string[];
  /** Test seam: base URL dell'upstream Brave (default: api.search.brave.com). */
  braveUpstreamBaseUrl?: string;
  /** Test seam: porta del relay Brave (default: effimera). */
  braveRelayPort?: number;
  /** Test seam: `fetch` iniettato per il relay (niente rete nei test). */
  fetchImpl?: typeof fetch;
}

export function parseKeyList(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const entry of raw.split(/[\s,]+/)) {
    const value = entry.trim();
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

function normalizeBaseUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    url.search = "";
    url.hash = "";
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * Parsing **puro** di `.env` per l'accesso al web. Nessun valore segreto compare negli
 * errori: si dice *quale* variabile è sbagliata, mai *cosa* conteneva.
 */
export function parseWebAccessEnv(
  source: Record<string, string | undefined> = process.env,
): { ok: true; value: WebAccessOptions } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  const rawSearxng = source.SEARXNG_BASE_URL?.trim();
  let searxngBaseUrl: string | undefined;
  if (rawSearxng) {
    if (rawSearxng.includes("@")) {
      errors.push("SEARXNG_BASE_URL: non deve contenere credenziali");
    } else {
      const normalized = normalizeBaseUrl(rawSearxng);
      if (!normalized) {
        errors.push("SEARXNG_BASE_URL: deve essere un URL http(s) valido");
      } else {
        searxngBaseUrl = normalized;
      }
    }
  }

  const braveApiKeys = parseKeyList(
    source.BRAVE_API_KEYS ?? source.BRAVE_API_KEY,
  );
  const tavilyApiKeys = parseKeyList(
    source.TAVILY_API_KEYS ?? source.TAVILY_API_KEY,
  );
  const ssrfAllowRanges = parseKeyList(source.WEB_ACCESS_SSRF_ALLOW_RANGES);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      ...(searxngBaseUrl ? { searxngBaseUrl } : {}),
      braveApiKeys,
      tavilyApiKeys,
      ssrfAllowRanges,
    },
  };
}

/** `true` se l'URL è `http://` e l'host non è loopback (serve `allowHttpBaseUrls`). */
function isHttpNonLoopback(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:") return false;
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return !(
      host === "localhost" ||
      host === "::1" ||
      host === "127.0.0.1" ||
      host.startsWith("127.")
    );
  } catch {
    return false;
  }
}

function uniqueStrings(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const clean = value.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

/**
 * La configurazione scritta in `<agentDir>/web-search.json`. **Nessuna chiave** dentro:
 * Brave passa dal relay locale, Tavily dalla pool in `process.env`, Exa è keyless.
 *
 * - `commands.*.enabled: false`: l'estensione porta anche i comandi slash (`/websearch`,
 *   `/curator`, `/search`, `/google-account`) — nelle sessioni del Core non ci servono.
 * - `toolActivation: "eager"`: i quattro tool sono subito attivi, senza il tool-caricatore
 *   `web_enable` né il prompt delle capability dinamiche.
 * - `workflow: "none"`, `autoOpenBrowser: false`: nessun curator/browser in headless.
 */
export function buildWebSearchConfig(params: {
  webAccess: WebAccessOptions;
  /** CIDR delle istanze raggiunte via DNS (es. il container SearXNG del mate). */
  searxngAllowRanges?: readonly string[];
  /** Base URL del relay Brave locale (`http://127.0.0.1:<porta>/res/v1`). */
  braveBaseUrl?: string;
}): Record<string, unknown> {
  const ssrfAllowRanges = uniqueStrings([
    ...DEFAULT_SSRF_ALLOW_RANGES,
    ...params.webAccess.ssrfAllowRanges,
    ...(params.searxngAllowRanges ?? []),
  ]);

  const config: Record<string, unknown> = {
    searchRouting: {
      providers: [...WEB_ACCESS_PROVIDERS],
      fallbackOn: [...WEB_ACCESS_FALLBACK_ON],
    },
    ssrf: { allowRanges: ssrfAllowRanges },
    workflow: "none",
    autoOpenBrowser: false,
    toolActivation: "eager",
    commands: {
      websearch: { enabled: false },
      curator: { enabled: false },
      search: { enabled: false },
      "google-account": { enabled: false },
    },
  };

  if (params.webAccess.searxngBaseUrl) {
    config.searxngBaseUrl = params.webAccess.searxngBaseUrl;
    if (isHttpNonLoopback(params.webAccess.searxngBaseUrl)) {
      config.allowHttpBaseUrls = true;
    }
  }
  if (params.braveBaseUrl) {
    config.braveBaseUrl = params.braveBaseUrl;
    config.braveApiKey = BRAVE_RELAY_SENTINEL;
  }
  return config;
}

/**
 * Scrive `<agentDir>/web-search.json` solo se il contenuto è cambiato (niente rewrite
 * inutili a ogni turno). Il file non contiene segreti: può stare con permessi ordinari.
 */
export function writeWebSearchConfig(
  agentDir: string,
  config: Record<string, unknown>,
): { path: string; written: boolean } {
  fs.mkdirSync(agentDir, { recursive: true });
  const configPath = path.join(agentDir, WEB_SEARCH_CONFIG_FILE);
  const next = `${JSON.stringify(config, null, 2)}\n`;
  let current: string | null = null;
  try {
    current = fs.readFileSync(configPath, "utf8");
  } catch {
    current = null;
  }
  if (current === next) return { path: configPath, written: false };
  fs.writeFileSync(configPath, next, "utf8");
  return { path: configPath, written: true };
}

/**
 * Allinea l'ambiente del processo a quel che l'estensione legge a ogni richiesta:
 * `PI_CODING_AGENT_DIR` (da cui ricava `<agentDir>/web-search.json`), e la pool Tavily
 * (`TAVILY_API_KEY_1..20`, che l'estensione fa ruotare da sé su 429/quota).
 *
 * Le chiavi Brave **non** passano da qui: vivono nel key ring del relay locale.
 */
export function applyWebAccessEnv(
  agentDir: string,
  webAccess: WebAccessOptions,
): void {
  process.env.PI_CODING_AGENT_DIR = agentDir;

  for (let slot = 1; slot <= TAVILY_POOL_SLOTS; slot++) {
    const name = `TAVILY_API_KEY_${slot}`;
    const key = webAccess.tavilyApiKeys[slot - 1];
    if (key) process.env[name] = key;
    else delete process.env[name];
  }
}

/**
 * Risolve la cartella del pacchetto `pi-web-access` installato come dipendenza del server.
 * Si passa la **radice** del pacchetto: è il loader di Pi a leggere `pi.extensions`
 * (`["./dist"]`) dal `package.json`. `null` = estensione non installata: in quel caso i
 * tool del web non entrano nella policy (fail-closed, nessuna sessione rotta).
 */
export function resolvePiWebAccessExtensionPath(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const manifestPath = require.resolve("pi-web-access/package.json");
    const packageRoot = path.dirname(manifestPath);
    const manifest = JSON.parse(
      fs.readFileSync(manifestPath, "utf8"),
    ) as { pi?: { extensions?: unknown } };
    const declared = Array.isArray(manifest.pi?.extensions)
      ? manifest.pi!.extensions.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [];
    if (declared.length === 0) return null;
    const entry = path.resolve(packageRoot, declared[0]!);
    if (!fs.existsSync(entry)) return null;
    return packageRoot;
  } catch {
    return null;
  }
}

/**
 * Se `searxngBaseUrl` punta a un hostname (es. `searxng` sulla rete Docker) e non al
 * loopback, il guardiano SSRF dell'estensione bloccherebbe l'IP privato risolto: qui si
 * risolve il nome **una volta** e si esenta solo quell'indirizzo (`/32` o `/128`).
 * Niente resolution = niente esenzione (SearXNG cadrà in fallback, non si allarga la rete).
 */
export async function resolveHostAllowRanges(
  baseUrl: string | undefined,
): Promise<string[]> {
  if (!baseUrl) return [];
  let hostname: string;
  try {
    hostname = new URL(baseUrl).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return [];
  }
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "::1" ||
    lower === "127.0.0.1" ||
    lower.startsWith("127.")
  ) {
    return [];
  }
  try {
    const addresses = await dns.lookup(hostname, { all: true });
    return uniqueStrings(
      addresses.map((entry) =>
        entry.family === 6 ? `${entry.address}/128` : `${entry.address}/32`,
      ),
    );
  } catch {
    return [];
  }
}

/**
 * Le chiavi di un fornitore a rotazione: si usa la corrente finché risponde, su
 * 429/quota si passa alla prossima e la prima resta a riposo per un cooldown.
 * Semplice di proposito: niente thread, niente timer — solo un indice e le scadenze.
 */
export class KeyRing {
  private cursor = 0;
  private readonly blockedUntil: number[];
  private readonly now: () => number;
  private readonly cooldownMs: number;

  constructor(
    private readonly keys: readonly string[],
    options: { cooldownMs?: number; now?: () => number } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.blockedUntil = keys.map(() => 0);
  }

  get size(): number {
    return this.keys.length;
  }

  /** Indici tentabili adesso, in ordine: dalla chiave corrente in avanti. */
  candidates(): number[] {
    const now = this.now();
    const out: number[] = [];
    for (let offset = 0; offset < this.keys.length; offset++) {
      const index = (this.cursor + offset) % this.keys.length;
      if (this.blockedUntil[index]! <= now) out.push(index);
    }
    return out;
  }

  keyAt(index: number): string {
    return this.keys[index]!;
  }

  /** La chiave ha risposto: diventa (o resta) la corrente. */
  use(index: number): void {
    this.cursor = index;
  }

  /** La chiave è a secco: cooldown e cursore sulla prossima. */
  markExhausted(index: number): void {
    this.blockedUntil[index] = this.now() + this.cooldownMs;
    if (this.keys.length > 0) {
      this.cursor = (index + 1) % this.keys.length;
    }
  }
}

/**
 * Relay HTTP su loopback davanti all'API Brave: l'estensione conosce un solo
 * `braveApiKey`, quindi la rotazione della lista di chiavi (e il failover su 429/quota)
 * vive qui. La chiave vera non attraversa mai il confine del processo.
 */
export class BraveKeyRelay {
  private server: http.Server | null = null;
  private baseUrl: string | null = null;
  private starting: Promise<string> | null = null;
  readonly ring: KeyRing;

  constructor(
    private readonly options: {
      keys: readonly string[];
      upstreamBaseUrl?: string;
      fetchImpl?: typeof fetch;
      cooldownMs?: number;
      now?: () => number;
      port?: number;
      host?: string;
    },
  ) {
    this.ring = new KeyRing(options.keys, {
      ...(options.cooldownMs !== undefined ? { cooldownMs: options.cooldownMs } : {}),
      ...(options.now !== undefined ? { now: options.now } : {}),
    });
  }

  /** Avvia (idempotente) il relay e restituisce la base URL per l'estensione. */
  async start(): Promise<string> {
    if (this.baseUrl) return this.baseUrl;
    if (this.starting) return this.starting;
    this.starting = new Promise<string>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handle(req, res);
      });
      server.once("error", (error) => {
        this.starting = null;
        reject(error);
      });
      server.listen(
        this.options.port ?? 0,
        this.options.host ?? "127.0.0.1",
        () => {
          // Non tiene vivo il processo (shutdown/test): il relay è un servizio del server.
          server.unref?.();
          const address = server.address();
          const port =
            typeof address === "object" && address ? address.port : 0;
          this.server = server;
          this.baseUrl = `http://127.0.0.1:${port}/res/v1`;
          resolve(this.baseUrl);
        },
      );
    });
    return this.starting;
  }

  async close(): Promise<void> {
    this.starting = null;
    this.baseUrl = null;
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end('{"error":"method not allowed"}');
      return;
    }

    const upstreamBase = (
      this.options.upstreamBaseUrl ?? BRAVE_UPSTREAM_BASE_URL
    ).replace(/\/+$/, "");
    let target: string;
    try {
      const incoming = new URL(req.url ?? "/", "http://127.0.0.1");
      const suffix = incoming.pathname.startsWith("/res/v1")
        ? incoming.pathname.slice("/res/v1".length)
        : incoming.pathname;
      target = `${upstreamBase}${suffix}${incoming.search}`;
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end('{"error":"bad request"}');
      return;
    }

    const fetchImpl = this.options.fetchImpl ?? globalThis.fetch;
    const candidates = this.ring.candidates();
    if (candidates.length === 0) {
      // Tutte le chiavi a riposo: 429 secco, così l'estensione ricade sul fornitore dopo.
      res.writeHead(429, {
        "content-type": "application/json",
        "retry-after": "1",
      });
      res.end('{"error":"all brave api keys are exhausted"}');
      return;
    }

    let lastStatus = 429;
    let lastBody: Buffer = Buffer.from("{}");
    let lastHeaders: http.OutgoingHttpHeaders = {
      "content-type": "application/json",
    };

    for (let attempt = 0; attempt < candidates.length; attempt++) {
      const index = candidates[attempt]!;
      const apiKey = this.ring.keyAt(index);
      let upstream: Response;
      try {
        upstream = await fetchImpl(target, {
          method,
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": apiKey,
          },
        });
      } catch {
        // Errore di rete: la chiave non è "a secco", ma non c'è risposta da inoltrare.
        res.writeHead(502, { "content-type": "application/json" });
        res.end('{"error":"brave upstream unreachable"}');
        return;
      }

      const bodyBuffer =
        method === "HEAD" ? Buffer.alloc(0) : Buffer.from(await upstream.arrayBuffer());
      const exhausted = BRAVE_KEY_RETRY_STATUSES.has(upstream.status);

      if (exhausted) {
        this.ring.markExhausted(index);
      } else if (upstream.ok) {
        this.ring.use(index);
      }

      lastStatus = upstream.status;
      lastBody = bodyBuffer;
      lastHeaders = responseHeaders(upstream.headers, bodyBuffer.length);

      // 429/quota con altre chiavi disponibili: la prossima, senza nemmeno rispondere.
      if (exhausted && attempt + 1 < candidates.length) continue;

      res.writeHead(upstream.status, lastHeaders);
      res.end(lastBody);
      return;
    }

    res.writeHead(lastStatus, lastHeaders);
    res.end(lastBody);
  }
}

/** Header inoltrati dall'upstream: niente hop-by-hop, niente content-encoding (già decodificato). */
function responseHeaders(
  source: Headers,
  bodyLength: number,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {
    "content-length": String(bodyLength),
  };
  const contentType = source.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  const retryAfter = source.get("retry-after");
  if (retryAfter) headers["retry-after"] = retryAfter;
  for (const [name, value] of source.entries()) {
    if (name.toLowerCase().startsWith("x-ratelimit-")) headers[name] = value;
  }
  return headers;
}

/** Stato runtime dell'accesso al web per un host di sessioni (config + relay). */
export interface WebAccessRuntime {
  /** Radice del pacchetto `pi-web-access`, o `null` se non installato. */
  extensionPath: string | null;
  configPath?: string;
  braveBaseUrl?: string;
  close(): Promise<void>;
}

/**
 * Prepara tutto ciò che serve **prima** che l'estensione venga caricata: relay Brave (se
 * ci sono chiavi), configurazione su disco, ambiente del processo.
 */
export async function prepareWebAccess(params: {
  agentDir: string;
  webAccess: WebAccessOptions;
}): Promise<WebAccessRuntime> {
  const extensionPath = resolvePiWebAccessExtensionPath();
  if (!extensionPath) {
    return { extensionPath: null, close: async () => {} };
  }

  let relay: BraveKeyRelay | null = null;
  let braveBaseUrl: string | undefined;
  if (params.webAccess.braveApiKeys.length > 0) {
    relay = new BraveKeyRelay({
      keys: params.webAccess.braveApiKeys,
      ...(params.webAccess.braveUpstreamBaseUrl
        ? { upstreamBaseUrl: params.webAccess.braveUpstreamBaseUrl }
        : {}),
      ...(params.webAccess.fetchImpl ? { fetchImpl: params.webAccess.fetchImpl } : {}),
      ...(params.webAccess.braveRelayPort !== undefined
        ? { port: params.webAccess.braveRelayPort }
        : {}),
    });
    braveBaseUrl = await relay.start();
  }

  const searxngAllowRanges = await resolveHostAllowRanges(
    params.webAccess.searxngBaseUrl,
  );
  const config = buildWebSearchConfig({
    webAccess: params.webAccess,
    searxngAllowRanges,
    ...(braveBaseUrl ? { braveBaseUrl } : {}),
  });
  const { path: configPath } = writeWebSearchConfig(params.agentDir, config);
  applyWebAccessEnv(params.agentDir, params.webAccess);

  return {
    extensionPath,
    configPath,
    ...(braveBaseUrl ? { braveBaseUrl } : {}),
    close: async () => {
      if (relay) await relay.close();
    },
  };
}
