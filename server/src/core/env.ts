import path from "node:path";

export type SignupMode = "invite" | "closed" | "open";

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
    },
  };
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
