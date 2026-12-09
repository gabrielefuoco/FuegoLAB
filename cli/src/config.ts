import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appError, usageError } from "./errors";

export const DEFAULT_POS_URL = "https://mate.hyena-alphard.ts.net:8444";

export interface Credentials {
  url: string;
  token: string;
}

export function getCredentialsPath(): string {
  const override = process.env.POS_CREDENTIALS_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".config", "pos", "credentials.json");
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
  if (!token.startsWith("pos_") || token.length <= 4) {
    throw usageError("Il token deve iniziare con 'pos_' e non essere vuoto.");
  }
  return token;
}

export function loadCredentials(filePath = getCredentialsPath()): Credentials | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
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
      `File credenziali corrotto (${filePath}): esegui \`pos auth login\`.`,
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
      `File credenziali non valido (${filePath}): esegui \`pos auth login\`.`,
    );
  }

  return {
    url: (parsed as Credentials).url,
    token: (parsed as Credentials).token,
  };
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
  const envToken = process.env.POS_TOKEN?.trim();
  const token = envToken || creds?.token;
  if (!token) {
    throw appError(
      "Non autenticato: esegui `pos auth login --token pos_...` (o imposta POS_TOKEN).",
    );
  }

  const rawUrl =
    options.urlFlag?.trim() ||
    process.env.POS_URL?.trim() ||
    creds?.url ||
    DEFAULT_POS_URL;

  return {
    url: normalizeBaseUrl(rawUrl),
    token,
  };
}
