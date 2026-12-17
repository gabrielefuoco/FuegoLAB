import path from "node:path";
import { parseWebAccessEnv, type WebAccessOptions } from "./pi/webAccess";
import { parsePlacesEnv, type PlacesEnvOptions } from "./places/env";
import { parseVapidEnv, type VapidKeys } from "./push/vapid";
import { parseSecretsKey } from "./secrets/crypto";

export type SignupMode = "invite" | "closed" | "open";

/**
 * La porta locale (ticket 151): route `/api/v1/*` per cron, hook di git e script bash.
 *
 * **Spenta di default.** `AUTOMATION=on` significa «mi fido di ogni processo di questo
 * utente OS»: chi legge un token API può far parlare gli agenti. L'allowlist è una scelta
 * di deployment, non di singolo agente: un agente non può aprirsi la porta da solo.
 */
export interface AutomationEnv {
  enabled: boolean;
  /** Allowlist `app/agent`. `null` = nessuna allowlist (tutti gli agenti del registry). */
  agents: string[] | null;
  /** Tetto di richieste/ora per token; le letture (`GET`) non consumano quota. */
  requestsPerHour: number;
}

export interface Env {
  port: number;
  dataDir: string;
  dbPath: string;
  /** Cartella dei file statici (SPA). `undefined` = default `<repo>/public`. */
  publicDir?: string;
  puid: number;
  pgid: number;
  betterAuthUrl: string;
  trustedOrigins: string[];
  betterAuthSecret: string;
  signupMode: SignupMode;
  inviteCode?: string;
  llmProvider: string;
  llmModel: string;
  opencodeApiKey: string;
  googleBooksApiKey: string;
  /**
   * Tetto ai turni contemporanei (`MAX_CONCURRENT_TURNS`, default 4 lato host).
   * Senza pool la RAM cresce con i turni attivi: oltre il tetto si risponde
   * `PROVIDER_BUSY` in chat, non 503.
   */
  maxConcurrentTurns?: number;
  /** Porta locale per script (ticket 151). Default: spenta. */
  automation: AutomationEnv;
  /**
   * Chi esegue gli agenti (`AGENT_PROVIDER`, default `"pi"`). Lo risolve il registro dei
   * provider all'avvio: qui resta la stringa, la validazione sta in
   * `providers/registry.ts` (un solo elenco di id ammessi).
   */
  agentProvider?: string;
  /**
   * Accesso al web per gli agenti (ticket 212): SearXNG, chiavi Brave/Tavily in rotazione.
   * Le chiavi restano qui (lette da `.env`) e non vengono mai stampate né messe in config.
   */
  webAccess: WebAccessOptions;
  /**
   * Motore geo lato server (ticket 213): Places API (New) con la Maps Demo Key e il freno
   * giornaliero `GEO_DAILY_CAP`. La chiave resta qui, non viene mai stampata né loggata.
   */
  places: PlacesEnvOptions;
  /**
   * **Chiave dei segreti delle istanze** (ticket 208): `SECRETS_KEY`, 32 byte in hex
   * (`openssl rand -hex 32`) o base64. Cifra con AES-256-GCM i valori di
   * `instance_secrets`. **Opzionale**: senza chiave il Core parte lo stesso, ma scrivere o
   * leggere un segreto risponde con un errore chiaro (`SecretNotConfiguredError`). Se
   * c'è ma non è di 32 byte, l'avvio si ferma qui. Perderla o cambiarla rende illeggibili
   * i segreti già scritti: vanno ricaricati a mano dal titolare.
   */
  secretsKey?: string;
  /**
   * **Chiavi VAPID del Web Push** (ticket 193): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
   * `VAPID_SUBJECT`. Opzionali: senza, il push è **spento** (l'inbox resta identica) e
   * `GET /api/push/public-key` risponde `enabled: false`. Se ci sono ma sono storte (una
   * sola delle due, formato sbagliato, coppia che non corrisponde) l'avvio si ferma qui.
   */
  push?: VapidKeys;
}

export type EnvParseResult =
  | { ok: true; value: Env }
  | { ok: false; errors: string[] };

const VALID_SIGNUP_MODES: readonly SignupMode[] = ["invite", "closed", "open"];

function parseIntOrDefault(
  raw: string | undefined,
  fallback: number,
  name: string,
  errors: string[],
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    errors.push(`${name}: deve essere un intero positivo (ricevuto "${raw}")`);
    return fallback;
  }
  return parsed;
}

function requireNonEmpty(
  source: Record<string, string | undefined>,
  name: string,
  errors: string[],
): string {
  const val = source[name]?.trim();
  if (!val) {
    errors.push(`${name}: variabile obbligatoria mancante o vuota`);
    return "";
  }
  return val;
}

/**
 * Parsing **puro** della configurazione: non chiama mai `process.exit()`, non scrive su
 * stderr e non tocca il filesystem. La decisione di uscire spetta al composition root
 * (`main()` in `index.ts`, via `loadEnv`).
 */
export function parseEnv(
  source: Record<string, string | undefined> = process.env,
): EnvParseResult {
  const errors: string[] = [];

  const port = parseIntOrDefault(source.PORT, 3000, "PORT", errors);
  if (port > 65535) {
    errors.push(`PORT: deve essere <= 65535 (ricevuto ${port})`);
  }

  const defaultDataDir = path.resolve(import.meta.dir, "..", "..", "..", "data");
  const dataDir = source.DATA_DIR?.trim() || defaultDataDir;
  const dbPath = source.DB_PATH?.trim() || path.join(dataDir, "app.db");
  const publicDir = source.PUBLIC_DIR?.trim() || undefined;

  const puid = parseIntOrDefault(source.PUID, 1000, "PUID", errors);
  const pgid = parseIntOrDefault(source.PGID, 1000, "PGID", errors);

  const rawAuthUrl = source.BETTER_AUTH_URL?.trim();
  if (source.NODE_ENV === "production" && !rawAuthUrl) {
    errors.push("BETTER_AUTH_URL: obbligatoria in produzione");
  }
  const betterAuthUrl = rawAuthUrl || `http://127.0.0.1:${port}`;
  try {
    new URL(betterAuthUrl);
  } catch {
    errors.push(`BETTER_AUTH_URL: URL non valido ("${betterAuthUrl}")`);
  }

  const rawTrusted = source.TRUSTED_ORIGINS?.trim();
  const trustedOrigins = rawTrusted
    ? rawTrusted
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [betterAuthUrl];

  const betterAuthSecret = source.BETTER_AUTH_SECRET?.trim() ?? "";
  if (!betterAuthSecret) {
    errors.push("BETTER_AUTH_SECRET: variabile obbligatoria mancante");
  } else if (Buffer.byteLength(betterAuthSecret, "utf8") < 32) {
    errors.push(
      "BETTER_AUTH_SECRET: deve essere lungo almeno 32 byte",
    );
  }

  const rawSignupMode = (source.SIGNUP_MODE?.trim() || "invite").toLowerCase();
  if (!VALID_SIGNUP_MODES.includes(rawSignupMode as SignupMode)) {
    errors.push(
      `SIGNUP_MODE: valore non valido "${rawSignupMode}" (attesi: invite | closed | open)`,
    );
  }
  const signupMode = (
    VALID_SIGNUP_MODES.includes(rawSignupMode as SignupMode)
      ? rawSignupMode
      : "invite"
  ) as SignupMode;

  const inviteCode = source.INVITE_CODE?.trim();
  if (signupMode === "invite") {
    if (!inviteCode) {
      errors.push("INVITE_CODE: obbligatorio quando SIGNUP_MODE=invite");
    } else if (inviteCode.length < 12) {
      errors.push(
        "INVITE_CODE: deve avere almeno 12 caratteri quando SIGNUP_MODE=invite",
      );
    }
  }

  const llmProvider = requireNonEmpty(source, "LLM_PROVIDER", errors);
  const llmModel = requireNonEmpty(source, "LLM_MODEL", errors);
  const opencodeApiKey = requireNonEmpty(source, "OPENCODE_API_KEY", errors);
  // **Opzionale di proposito.** È il segreto di un plugin (Libri), che se lo legge da
  // `process.env` quando gli serve — e se manca risponde con un errore chiaro al primo uso.
  // Renderlo obbligatorio qui significava: il Core non parte per un plugin che magari non
  // usi, e una quarta app con un segreto proprio non potrebbe esistere senza toccare il Core.
  const googleBooksApiKey = source.GOOGLE_BOOKS_API_KEY?.trim() ?? "";
  const maxConcurrentTurns = source.MAX_CONCURRENT_TURNS?.trim()
    ? parseIntOrDefault(
        source.MAX_CONCURRENT_TURNS,
        4,
        "MAX_CONCURRENT_TURNS",
        errors,
      )
    : undefined;
  const agentProvider = source.AGENT_PROVIDER?.trim() || undefined;

  const automation = parseAutomation(source, errors);

  // Accesso al web (ticket 212). Opzionale: senza variabili si accende solo Exa (keyless).
  const webAccessParsed = parseWebAccessEnv(source);
  const webAccess: WebAccessOptions = webAccessParsed.ok
    ? webAccessParsed.value
    : { braveApiKeys: [], tavilyApiKeys: [], ssrfAllowRanges: [] };
  if (!webAccessParsed.ok) errors.push(...webAccessParsed.errors);

  // Motore geo (ticket 213). Opzionale: senza chiave il client Places risponde con un
  // errore tipizzato al primo uso, il Core parte lo stesso.
  const placesParsed = parsePlacesEnv(source);
  const places: PlacesEnvOptions = placesParsed.ok
    ? placesParsed.value
    : { apiKey: "", dailyCap: 100 };
  if (!placesParsed.ok) errors.push(...placesParsed.errors);

  // Segreti delle istanze (ticket 208). Opzionale come Places: senza `SECRETS_KEY` il Core
  // parte, e solo chi prova a scrivere/leggere un segreto riceve l'errore chiaro. Se c'è,
  // deve essere una chiave di 32 byte: un valore storpiato si scopre all'avvio, non al primo
  // uso. Il messaggio d'errore non riporta mai il valore.
  const rawSecretsKey = source.SECRETS_KEY?.trim();
  let secretsKey: string | undefined;
  if (rawSecretsKey) {
    const parsedSecretsKey = parseSecretsKey(rawSecretsKey);
    if (!parsedSecretsKey.ok) errors.push(parsedSecretsKey.error);
    else secretsKey = rawSecretsKey;
  }

  // Web Push (ticket 193). Opzionale come i segreti: senza chiavi VAPID il push è spento
  // con un log chiaro, il resto delle notifiche funziona. Una configurazione a metà o una
  // coppia che non corrisponde si scopre qui, non al primo invio.
  const pushParsed = parseVapidEnv(source);
  let push: VapidKeys | undefined;
  if (pushParsed.ok) push = pushParsed.value;
  else errors.push(...pushParsed.errors);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      port,
      dataDir,
      dbPath,
      publicDir,
      puid,
      pgid,
      betterAuthUrl,
      trustedOrigins,
      betterAuthSecret,
      signupMode,
      inviteCode,
      llmProvider,
      llmModel,
      opencodeApiKey,
      googleBooksApiKey,
      maxConcurrentTurns,
      automation,
      ...(agentProvider !== undefined ? { agentProvider } : {}),
      webAccess,
      places,
      ...(secretsKey !== undefined ? { secretsKey } : {}),
      ...(push !== undefined ? { push } : {}),
    },
  };
}

/**
 * `AUTOMATION=off|on` (default `off`), `AUTOMATION_AGENTS` = allowlist `app/agent`
 * separata da virgole (vuota o `*` = tutti), `AUTOMATION_REQUESTS_PER_HOUR` (default 30).
 */
function parseAutomation(
  source: Record<string, string | undefined>,
  errors: string[],
): AutomationEnv {
  const rawMode = (source.AUTOMATION?.trim() || "off").toLowerCase();
  if (rawMode !== "on" && rawMode !== "off") {
    errors.push(
      `AUTOMATION: valore non valido "${rawMode}" (attesi: on | off)`,
    );
  }
  const enabled = rawMode === "on";

  const rawAgents = source.AUTOMATION_AGENTS?.trim() ?? "";
  let agents: string[] | null = null;
  if (rawAgents && rawAgents !== "*") {
    const parsed = rawAgents
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    for (const entry of parsed) {
      const [appId, agentId, ...rest] = entry.split("/");
      if (!appId || !agentId || rest.length > 0) {
        errors.push(
          `AUTOMATION_AGENTS: voce non valida "${entry}" (atteso app/agente)`,
        );
      }
    }
    agents = parsed;
  }

  const requestsPerHour = parseIntOrDefault(
    source.AUTOMATION_REQUESTS_PER_HOUR,
    30,
    "AUTOMATION_REQUESTS_PER_HOUR",
    errors,
  );

  return { enabled, agents, requestsPerHour };
}

/**
 * Unico punto in cui una configurazione non valida termina il processo.
 * Da chiamare **solo** da `main()`: i test e `createCore` usano `parseEnv`.
 */
export function loadEnv(
  source: Record<string, string | undefined> = process.env,
): Env {
  const result = parseEnv(source);
  if (!result.ok) {
    console.error("[env] Configurazione ambiente non valida:");
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  return result.value;
}

let currentEnv: Env | null = null;

/** Registra la config corrente per gli accessi legacy (`getEnv`, export `env`). */
export function setEnv(next: Env | null): void {
  currentEnv = next;
}

export function getEnv(): Env {
  if (!currentEnv) {
    throw new Error(
      "[core/env] Configurazione non inizializzata: crea il core con createCore(config) " +
        "oppure passa `config.env` esplicitamente (nessun accesso implicito a process.env).",
    );
  }
  return currentEnv;
}

/**
 * @deprecated Export storico, risolto pigramente per non avere side-effect all'import.
 * Preferisci `createCore(config)` e la sua `config.env`.
 */
export const env: Env = new Proxy({} as Env, {
  get: (_target, prop) => Reflect.get(getEnv(), prop),
  has: (_target, prop) => prop in getEnv(),
});
