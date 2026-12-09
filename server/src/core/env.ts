import path from "node:path";

export type SignupMode = "invite" | "closed" | "open";

export interface Env {
  port: number;
  dataDir: string;
  dbPath: string;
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
}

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

export function parseEnv(
  source: Record<string, string | undefined> = process.env,
): Env {
  const errors: string[] = [];

  const port = parseIntOrDefault(source.PORT, 3000, "PORT", errors);
  if (port > 65535) {
    errors.push(`PORT: deve essere <= 65535 (ricevuto ${port})`);
  }

  const defaultDataDir = path.resolve(import.meta.dir, "..", "..", "..", "data");
  const dataDir = source.DATA_DIR?.trim() || defaultDataDir;
  const dbPath = source.DB_PATH?.trim() || path.join(dataDir, "app.db");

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
  const googleBooksApiKey = requireNonEmpty(source, "GOOGLE_BOOKS_API_KEY", errors);

  if (errors.length > 0) {
    console.error("[env] Configurazione ambiente non valida:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  return {
    port,
    dataDir,
    dbPath,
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
  };
}

export const env: Env = parseEnv();
