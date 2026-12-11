import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appError, usageError } from "./errors";

export const DEFAULT_FUEGO_URL = "https://mate.hyena-alphard.ts.net:8444";

/** Prefisso dei token emessi da FuegoLAB. */
export const TOKEN_PREFIX = "fuego_";
/** Prefisso dei token emessi prima della rinomina (Personal OS): restano validi. */
export const LEGACY_TOKEN_PREFIX = "pos_";

/** Directory di configurazione della CLI (brand corrente). */
export const CONFIG_DIR = "fuegolab";
/** Directory del brand precedente: si legge solo per migrare le credenziali. */
export const LEGACY_CONFIG_DIR = "pos";

export interface Credentials {
  url: string;
  token: string;
}

export function getCredentialsPath(): string {
  const override =
    process.env.FUEGO_CREDENTIALS_PATH?.trim() ||
    process.env.POS_CREDENTIALS_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".config", CONFIG_DIR, "credentials.json");
}

/** Percorso delle credenziali del brand precedente, letto solo se il nuovo file manca. */
export function getLegacyCredentialsPath(): string {
  const override = process.env.FUEGO_LEGACY_CREDENTIALS_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".config", LEGACY_CONFIG_DIR, "credentials.json");
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw usageError(`URL non valido: '${rawUrl}'`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw usageError(`Protocollo URL non supportato: '${parsed.protocol}'`);
  }
  return trimmed.replace(/\/+$/, "");
}

export function validateTokenFormat(rawToken: string): string {
  const token = rawToken.trim();
  const prefix = [TOKEN_PREFIX, LEGACY_TOKEN_PREFIX].find((candidate) =>
    token.startsWith(candidate),
  );
  if (!prefix || token.length <= prefix.length) {
    throw usageError(
      "Il token deve iniziare con 'fuego_' (o 'pos_' per i token emessi prima della rinomina) e non essere vuoto.",
    );
  }
  return token;
}

function readCredentialsFile(filePath: string): Credentials {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw appError(`Impossibile leggere le credenziali (${filePath}): ${msg}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw appError(
      `File credenziali corrotto (${filePath}): esegui \`fuego auth login\`.`,
    );
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    typeof (parsed as Credentials).token !== "string" ||
    typeof (parsed as Credentials).url !== "string"
  ) {
    throw appError(
      `File credenziali non valido (${filePath}): esegui \`fuego auth login\`.`,
    );
  }

  return {
    url: (parsed as Credentials).url,
    token: (parsed as Credentials).token,
  };
}

/**
 * Legge le credenziali dal percorso corrente; se il file non esiste, ripiega su
 * `~/.config/pos/credentials.json` (migrazione dal brand precedente).
 */
export function loadCredentials(filePath = getCredentialsPath()): Credentials | null {
  if (fs.existsSync(filePath)) {
    return readCredentialsFile(filePath);
  }
  const legacyPath = getLegacyCredentialsPath();
  if (legacyPath !== filePath && fs.existsSync(legacyPath)) {
    return readCredentialsFile(legacyPath);
  }
  return null;
}

export function saveCredentials(
  creds: Credentials,
  filePath = getCredentialsPath(),
): string {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Su Windows i permessi POSIX non sono applicati allo stesso modo: non fallire.
  }

  const content = `${JSON.stringify(creds, null, 2)}\n`;
  fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Su Windows chmod 600 può non avere effetto sui permessi ACL NTFS: ignora.
  }
  return filePath;
}

export function deleteCredentials(filePath = getCredentialsPath()): boolean {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  fs.unlinkSync(filePath);
  return true;
}

export function resolveClientConfig(options: {
  urlFlag?: string;
  credentialsPath?: string;
}): Credentials {
  const creds = loadCredentials(options.credentialsPath);
  const envToken =
    process.env.FUEGO_TOKEN?.trim() || process.env.POS_TOKEN?.trim();
  const token = envToken || creds?.token;
  if (!token) {
    throw appError(
      "Non autenticato: esegui `fuego auth login --token fuego_...` (o imposta FUEGO_TOKEN).",
    );
  }

  const rawUrl =
    options.urlFlag?.trim() ||
    process.env.FUEGO_URL?.trim() ||
    process.env.POS_URL?.trim() ||
    creds?.url ||
    DEFAULT_FUEGO_URL;

  return {
    url: normalizeBaseUrl(rawUrl),
    token,
  };
}
