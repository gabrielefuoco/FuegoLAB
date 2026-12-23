import {
  SecretDecryptionError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "@core/secrets/errors";
import type { PluginSecretReader } from "@core/secrets/service";

/**
 * Client HTTP verso l'API YACA e il login Stremio (ticket 01).
 *
 * Regole di sicurezza:
 * - Nessuna password, `stremioAuthKey` o token Bearer viene mai loggato né incluso nei
 *   messaggi d'errore.
 * - Il token Bearer si legge solo dal segreto d'istanza del Core tramite `getSecret`
 *   (`key: "token"`): il plugin non custodisce né scrive mai la tabella `instance_secrets`.
 */

export const DEFAULT_YACA_BASE_URL = "https://mate.hyena-alphard.ts.net";
export const DEFAULT_STREMIO_LOGIN_URL = "https://api.strem.io/api/login";
export const DEFAULT_YACA_TIMEOUT_MS = 10_000;
/** Etichetta del token inviata a YACA (`/api/agent/v1/auth` limita a 80 caratteri). */
const YACA_TOKEN_LABEL_MAX = 80;
export const FILM_TOKEN_SECRET_KEY = "token";

export type YacaProfileTipo = "generale" | "anime" | "bambini";

export interface YacaProfile {
  id: string;
  name: string;
  tipo: YacaProfileTipo;
  emoji?: string;
  attivo: boolean;
}

export interface YacaAuthResponse {
  token: string;
  userId: string;
  profiles: YacaProfile[];
  activeProfileId: string | null;
}

export interface YacaProfilesResult {
  profiles: YacaProfile[];
  activeProfileId: string | null;
}

export type YacaErrorKind =
  | "auth"
  | "credentials"
  | "no_account"
  | "api_disabled"
  | "unreachable"
  | "timeout"
  | "secret_missing"
  | "secret_unavailable"
  | "http";

export class YacaApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly kind: YacaErrorKind;

  constructor(options: {
    code: string;
    message: string;
    status: number;
    kind: YacaErrorKind;
  }) {
    super(options.message);
    this.name = "YacaApiError";
    this.code = options.code;
    this.status = options.status;
    this.kind = options.kind;
  }
}

export interface YacaClientOptions {
  baseUrl?: string;
  stremioLoginUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  getSecret?: PluginSecretReader;
}

export type TokenReadResult =
  | { ok: true; token: string }
  | { ok: false; reason: "missing" | "unavailable"; code: string; message: string };

/** Normalizza l'URL base di YACA togliendo gli slash finali. */
export function resolveYacaBaseUrl(raw?: string): string {
  const candidate = (raw ?? process.env.YACA_BASE_URL ?? "").trim();
  const base = candidate || DEFAULT_YACA_BASE_URL;
  return base.replace(/\/+$/, "");
}

function normalizeTipo(raw: unknown): YacaProfileTipo {
  if (raw === "anime" || raw === "bambini") return raw;
  return "generale";
}

function normalizeProfile(raw: unknown, activeProfileId: string | null): YacaProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id =
    record.id !== undefined && record.id !== null
      ? String(record.id).trim()
      : record._id !== undefined && record._id !== null
        ? String(record._id).trim()
        : "";
  if (!id) return null;
  const rawName = record.name ?? record.nome;
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : id;
  const tipo = normalizeTipo(record.tipo);
  const emoji = typeof record.emoji === "string" && record.emoji.trim() ? record.emoji.trim() : undefined;
  const attivo =
    typeof record.attivo === "boolean"
      ? record.attivo
      : activeProfileId !== null && id === activeProfileId;
  return {
    id,
    name,
    tipo,
    ...(emoji ? { emoji } : {}),
    attivo,
  };
}

/**
 * Estrae `{ error: { code, message } }` dal contratto d'errore di YACA (e dalla forma
 * piatta `{ error, code, message }` usata da Stremio), senza mai riflettere il corpo intero.
 */
function parseRemoteError(body: unknown): { code?: string; message?: string } {
  if (!body || typeof body !== "object") return {};
  const record = body as Record<string, unknown>;
  const err = record.error;
  if (err && typeof err === "object") {
    const nested = err as Record<string, unknown>;
    return {
      code: typeof nested.code === "string" ? nested.code : undefined,
      message: typeof nested.message === "string" ? nested.message : undefined,
    };
  }
  if (typeof err === "string" && err.trim()) {
    return {
      code: typeof record.code === "string" ? record.code : undefined,
      message: err.trim(),
    };
  }
  return {
    code: typeof record.code === "string" ? record.code : undefined,
    message: typeof record.message === "string" ? record.message : undefined,
  };
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.name === "TimeoutError")
  );
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  serviceName: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (isAbortError(err)) {
      throw new YacaApiError({
        code: "timeout",
        message: `${serviceName} non ha risposto entro ${Math.round(timeoutMs / 1000)} secondi.`,
        status: 503,
        kind: "timeout",
      });
    }
    throw new YacaApiError({
      code: "motore_giu",
      message: `${serviceName} non è raggiungibile in questo momento.`,
      status: 503,
      kind: "unreachable",
    });
  } finally {
    clearTimeout(timer);
  }
}

async function safeReadJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function buildYacaTokenLabel(instanceId: string): string {
  return `fuegolab-${instanceId}`.slice(0, YACA_TOKEN_LABEL_MAX);
}

export function createYacaClient(options: YacaClientOptions = {}) {
  const baseUrl = resolveYacaBaseUrl(options.baseUrl);
  const stremioLoginUrl = options.stremioLoginUrl ?? DEFAULT_STREMIO_LOGIN_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_YACA_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  /**
   * Legge il token Bearer dal segreto dell'istanza senza lanciare: separa il caso
   * fisiologico «non collegato» dagli errori di configurazione (`SECRETS_KEY`).
   */
  const readToken = (instanceId: string): TokenReadResult => {
    if (!options.getSecret) {
      return {
        ok: false,
        reason: "missing",
        code: "secret_missing",
        message: "Token YACA non configurato.",
      };
    }
    try {
      const token = options.getSecret(instanceId, FILM_TOKEN_SECRET_KEY).trim();
      if (!token) {
        return {
          ok: false,
          reason: "missing",
          code: "secret_missing",
          message: "Token YACA non impostato.",
        };
      }
      return { ok: true, token };
    } catch (err) {
      if (err instanceof SecretNotSetError) {
        return {
          ok: false,
          reason: "missing",
          code: "secret_missing",
          message: "Token YACA non impostato.",
        };
      }
      if (err instanceof SecretNotConfiguredError) {
        return {
          ok: false,
          reason: "unavailable",
          code: "secrets_not_configured",
          message: err.message,
        };
      }
      if (err instanceof SecretDecryptionError) {
        return {
          ok: false,
          reason: "unavailable",
          code: "secret_decryption_failed",
          message: err.message,
        };
      }
      return {
        ok: false,
        reason: "unavailable",
        code: "secret_error",
        message: "Impossibile leggere il token YACA salvato.",
      };
    }
  };

  /**
   * Esegue il login su Stremio solo lato server per ottenere una `authKey` usa e getta.
   * Né email, né password, né `authKey` vengono salvate o loggate.
   */
  const loginStremio = async (email: string, password: string): Promise<string> => {
    const res = await fetchWithTimeout(
      fetchImpl,
      stremioLoginUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      },
      timeoutMs,
      "Stremio",
    );

    const payload = await safeReadJson(res);
    const parsedErr = parseRemoteError(payload);
    if (!res.ok) {
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new YacaApiError({
          code: "credenziali_stremio_non_valide",
          message: "Credenziali Stremio non valide. Controlla email e password.",
          status: 401,
          kind: "credentials",
        });
      }
      if (res.status >= 500) {
        throw new YacaApiError({
          code: "stremio_non_disponibile",
          message: "Stremio non è disponibile in questo momento. Riprova più tardi.",
          status: 503,
          kind: "unreachable",
        });
      }
      throw new YacaApiError({
        code: parsedErr.code ?? "stremio_errore",
        message: parsedErr.message ?? "Impossibile verificare le credenziali Stremio.",
        status: res.status,
        kind: "http",
      });
    }

    // L'API Stremio risponde spesso HTTP 200 anche su credenziali errate con `{ error: ... }`.
    if (parsedErr.message || parsedErr.code) {
      throw new YacaApiError({
        code: "credenziali_stremio_non_valide",
        message: "Credenziali Stremio non valide. Controlla email e password.",
        status: 401,
        kind: "credentials",
      });
    }

    const result =
      payload && typeof payload === "object"
        ? (payload as { result?: { authKey?: unknown } }).result
        : undefined;
    const authKey = typeof result?.authKey === "string" ? result.authKey.trim() : "";
    if (!authKey) {
      throw new YacaApiError({
        code: "credenziali_stremio_non_valide",
        message: "Stremio non ha restituito una chiave di accesso valida.",
        status: 401,
        kind: "credentials",
      });
    }
    return authKey;
  };

  /** Esegue una chiamata JSON verso YACA e normalizza `{ error: { code, message } }`. */
  const requestJson = async (
    pathname: string,
    init: RequestInit & { token?: string } = {},
  ): Promise<unknown> => {
    const { token, headers, ...rest } = init;
    const mergedHeaders = new Headers(headers);
    if (token) mergedHeaders.set("Authorization", `Bearer ${token}`);
    if (rest.body !== undefined && !mergedHeaders.has("Content-Type")) {
      mergedHeaders.set("Content-Type", "application/json");
    }

    const res = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}${pathname}`,
      { ...rest, headers: mergedHeaders },
      timeoutMs,
      "YACA",
    );

    const payload = await safeReadJson(res);
    if (!res.ok) {
      const parsedErr = parseRemoteError(payload);
      const code = parsedErr.code ?? (res.status === 401 ? "non_autenticato" : "errore_yaca");
      if (res.status === 401) {
        throw new YacaApiError({
          code,
          message:
            parsedErr.message ??
            "Token YACA rifiutato o scaduto. Scollega e ricollega l'account.",
          status: 401,
          kind: "auth",
        });
      }
      if (res.status >= 500) {
        throw new YacaApiError({
          code: parsedErr.code ?? "motore_giu",
          message: parsedErr.message ?? "YACA ha risposto con un errore interno.",
          status: 503,
          kind: "unreachable",
        });
      }
      throw new YacaApiError({
        code,
        message: parsedErr.message ?? `Errore YACA (HTTP ${res.status}).`,
        status: res.status,
        kind: "http",
      });
    }

    return payload;
  };

  /**
   * Scambia una `stremioAuthKey` con un token proprietario revocabile su YACA.
   * La risposta 401 qui indica che la chiave è già stata verificata da Stremio ma non
   * esiste ancora nessun account YACA associato.
   */
  const authenticateWithStremioKey = async (
    stremioAuthKey: string,
    label: string,
  ): Promise<YacaAuthResponse> => {
    let payload: unknown;
    try {
      payload = await requestJson("/api/agent/v1/auth", {
        method: "POST",
        body: JSON.stringify({ stremioAuthKey, label }),
      });
    } catch (err) {
      if (err instanceof YacaApiError && err.status === 401) {
        throw new YacaApiError({
          code: err.code || "account_yaca_mancante",
          message:
            "Nessun account YACA trovato per questo account Stremio. Crea prima l'account su YACA e riprova.",
          status: 401,
          kind: "no_account",
        });
      }
      if (err instanceof YacaApiError && err.status === 404) {
        throw new YacaApiError({
          code: "agent_api_spenta",
          message: "L'API agente di YACA non è attiva sul server.",
          status: 503,
          kind: "api_disabled",
        });
      }
      throw err;
    }

    const record = (payload ?? {}) as Record<string, unknown>;
    const token = typeof record.token === "string" ? record.token.trim() : "";
    const userId = typeof record.userId === "string" ? record.userId.trim() : "";
    if (!token) {
      throw new YacaApiError({
        code: "risposta_non_valida",
        message: "YACA non ha restituito un token valido.",
        status: 502,
        kind: "http",
      });
    }

    const activeProfileId =
      typeof record.activeProfileId === "string" && record.activeProfileId.trim()
        ? record.activeProfileId.trim()
        : null;
    const rawProfiles = Array.isArray(record.profiles) ? record.profiles : [];
    const profiles = rawProfiles
      .map((entry) => normalizeProfile(entry, activeProfileId))
      .filter((entry): entry is YacaProfile => entry !== null);

    return { token, userId, profiles, activeProfileId };
  };

  /** Legge i profili-persona dell'account YACA (`GET /api/profilo/profili`). */
  const listProfiles = async (token: string): Promise<YacaProfilesResult> => {
    const payload = await requestJson("/api/profilo/profili", {
      method: "GET",
      token,
    });
    const record = (payload ?? {}) as Record<string, unknown>;
    const activeProfileId =
      typeof record.attivo === "string" && record.attivo.trim()
        ? record.attivo.trim()
        : typeof record.activeProfileId === "string" && record.activeProfileId.trim()
          ? record.activeProfileId.trim()
          : null;
    const rawProfiles = Array.isArray(record.profili)
      ? record.profili
      : Array.isArray(record.profiles)
        ? record.profiles
        : [];
    const profiles = rawProfiles
      .map((entry) => normalizeProfile(entry, activeProfileId))
      .filter((entry): entry is YacaProfile => entry !== null);

    return { profiles, activeProfileId };
  };

  /** Revoca il token Bearer corrente su YACA (`POST /api/agent/v1/auth/revoke`). */
  const revokeToken = async (token: string): Promise<void> => {
    await requestJson("/api/agent/v1/auth/revoke", {
      method: "POST",
      token,
    });
  };

  /**
   * Wrapper comodo per i ticket 02+: legge il Bearer dal segreto dell'istanza e chiama
   * una rotta di YACA. Lancia `YacaApiError` se il segreto manca o non è leggibile.
   */
  const requestForInstance = async (
    instanceId: string,
    pathname: string,
    init: RequestInit = {},
  ): Promise<unknown> => {
    const read = readToken(instanceId);
    if (!read.ok) {
      throw new YacaApiError({
        code: read.code,
        message: read.message,
        status: read.reason === "missing" ? 409 : 500,
        kind: read.reason === "missing" ? "secret_missing" : "secret_unavailable",
      });
    }
    return requestJson(pathname, { ...init, token: read.token });
  };

  return {
    baseUrl,
    readToken,
    loginStremio,
    authenticateWithStremioKey,
    listProfiles,
    revokeToken,
    requestJson,
    requestForInstance,
  };
}

export type YacaClient = ReturnType<typeof createYacaClient>;
