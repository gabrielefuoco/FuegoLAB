import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { db as defaultDb } from "../db/client";
import { apiTokens, user } from "../db/schema";
import type { SessionUser } from "./createAuth";

/** Prefisso dei token emessi da FuegoLAB. */
export const TOKEN_PREFIX = "fuego_";
/**
 * Prefisso dei token emessi prima della rinomina (Personal OS): restano validi
 * finché non scadono o vengono revocati, così CLI e agenti configurati non si rompono.
 */
export const LEGACY_TOKEN_PREFIX = "pos_";
export const TOKEN_PREFIXES = [TOKEN_PREFIX, LEGACY_TOKEN_PREFIX] as const;
export const TOKEN_RANDOM_BYTES = 32;
export const MAX_TOKEN_LENGTH = 256;
export const VALID_TOKEN_SCOPES = ["read", "write"] as const;

export type TokenScope = (typeof VALID_TOKEN_SCOPES)[number];
export type TokenDatabase = typeof defaultDb;

export interface ApiTokenDto {
  id: string;
  name: string;
  scopes: TokenScope[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiTokenDto extends ApiTokenDto {
  token: string;
}

export type TokenAuthResult =
  | {
      ok: true;
      tokenId: string;
      user: SessionUser;
      scopes: TokenScope[];
    }
  | {
      ok: false;
      reason: "invalid" | "revoked" | "expired";
    };

/**
 * Calcola l'hash SHA-256 esadecimale del token in chiaro.
 */
export function hashApiToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/**
 * Confronta due hash esadecimali in tempo costante usando `timingSafeEqual`.
 */
export function constantTimeHashEqual(hashA: string, hashB: string): boolean {
  const bufA = Buffer.from(hashA, "utf8");
  const bufB = Buffer.from(hashB, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Genera un token casuale >= 32 byte con prefisso `fuego_` e il relativo hash SHA-256.
 */
export function generateApiToken(): { token: string; tokenHash: string } {
  const secret = randomBytes(TOKEN_RANDOM_BYTES).toString("base64url");
  const token = `${TOKEN_PREFIX}${secret}`;
  return {
    token,
    tokenHash: hashApiToken(token),
  };
}

/**
 * Il token ha un prefisso riconosciuto (`fuego_`, o `pos_` per i token legacy) ed è
 * abbastanza lungo da contenere un segreto?
 */
export function hasKnownTokenPrefix(rawToken: string): boolean {
  const prefix = TOKEN_PREFIXES.find((candidate) => rawToken.startsWith(candidate));
  return (
    prefix !== undefined &&
    rawToken.length > prefix.length &&
    rawToken.length <= MAX_TOKEN_LENGTH
  );
}

/**
 * Estrae e valida sintatticamente il token Bearer dall'header `Authorization`.
 * Restituisce `null` per schemi non-Bearer, token privi di un prefisso riconosciuto
 * (`fuego_` o il legacy `pos_`) o header malformati.
 */
export function parseBearerHeader(authHeader: string): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) return null;
  const rawToken = match[1]!;
  if (!hasKnownTokenPrefix(rawToken) || rawToken.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  return rawToken;
}

/**
 * Valida e normalizza gli scope richiesti in fase di creazione del token.
 */
export function normalizeRequestedScopes(
  raw: unknown,
): { ok: true; scopes: TokenScope[] } | { ok: false; message: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      message: "Il campo 'scopes' deve essere un array non vuoto (read, write)",
    };
  }

  const seen = new Set<TokenScope>();
  for (const item of raw) {
    if (
      typeof item !== "string" ||
      !(VALID_TOKEN_SCOPES as readonly string[]).includes(item)
    ) {
      return {
        ok: false,
        message: "Scope non valido: valori ammessi sono 'read' e 'write'",
      };
    }
    seen.add(item as TokenScope);
  }

  const ordered = VALID_TOKEN_SCOPES.filter((s) => seen.has(s));
  return { ok: true, scopes: ordered };
}

/**
 * Decodifica in modo sicuro la colonna JSON `scopes` dal database.
 */
export function parseTokenScopes(rawJson: string): TokenScope[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is TokenScope =>
        typeof s === "string" &&
        (VALID_TOKEN_SCOPES as readonly string[]).includes(s),
    );
  } catch {
    return [];
  }
}

/**
 * Determina lo scope minimo richiesto in base al metodo HTTP.
 */
export function requiredScopeForMethod(method: string): TokenScope {
  const upper = method.toUpperCase();
  return upper === "GET" || upper === "HEAD" ? "read" : "write";
}

function serializeTokenRow(row: {
  id: string;
  name: string;
  scopes: string;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}): ApiTokenDto {
  return {
    id: row.id,
    name: row.name,
    scopes: parseTokenScopes(row.scopes),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Crea un nuovo API token per l'utente salvando solo l'hash SHA-256 nel DB.
 * Il token in chiaro viene restituito una sola volta.
 */
export function createApiToken(
  db: TokenDatabase,
  params: {
    userId: string;
    name: string;
    scopes: TokenScope[];
    expiresInDays?: number;
    now?: Date;
  },
): CreatedApiTokenDto {
  const now = params.now ?? new Date();
  const id = crypto.randomUUID();
  const { token, tokenHash } = generateApiToken();
  const expiresAt =
    params.expiresInDays !== undefined
      ? new Date(now.getTime() + params.expiresInDays * 86_400_000)
      : null;

  const scopesJson = JSON.stringify(params.scopes);

  db.insert(apiTokens)
    .values({
      id,
      userId: params.userId,
      name: params.name,
      tokenHash,
      scopes: scopesJson,
      lastUsedAt: null,
      expiresAt,
      revokedAt: null,
      createdAt: now,
    })
    .run();

  return {
    ...serializeTokenRow({
      id,
      name: params.name,
      scopes: scopesJson,
      lastUsedAt: null,
      expiresAt,
      revokedAt: null,
      createdAt: now,
    }),
    token,
  };
}

/**
 * Elenca i token dell'utente senza mai esporre il token né il suo hash.
 */
export function listApiTokens(
  db: TokenDatabase,
  userId: string,
): ApiTokenDto[] {
  const rows = db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      lastUsedAt: apiTokens.lastUsedAt,
      expiresAt: apiTokens.expiresAt,
      revokedAt: apiTokens.revokedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt))
    .all();

  return rows.map(serializeTokenRow);
}

/**
 * Revoca un token appartenente a `userId` (idempotente).
 * Restituisce `null` se il token non esiste o appartiene a un altro utente.
 */
export function revokeApiToken(
  db: TokenDatabase,
  params: { id: string; userId: string; now?: Date },
): { id: string; revokedAt: Date } | null {
  const [existing] = db
    .select({
      id: apiTokens.id,
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(and(eq(apiTokens.id, params.id), eq(apiTokens.userId, params.userId)))
    .all();

  if (!existing) {
    return null;
  }

  if (existing.revokedAt) {
    return { id: existing.id, revokedAt: existing.revokedAt };
  }

  const revokedAt = params.now ?? new Date();
  db.update(apiTokens)
    .set({ revokedAt })
    .where(
      and(
        eq(apiTokens.id, params.id),
        eq(apiTokens.userId, params.userId),
        isNull(apiTokens.revokedAt),
      ),
    )
    .run();

  return { id: existing.id, revokedAt };
}

/**
 * Verifica un token Bearer contro il DB (hash in tempo costante, revoca, scadenza),
 * aggiorna `lastUsedAt` e restituisce l'utente e gli scope associati.
 */
export function authenticateApiToken(
  db: TokenDatabase,
  rawToken: string,
  now: Date = new Date(),
): TokenAuthResult {
  if (!hasKnownTokenPrefix(rawToken)) {
    return { ok: false, reason: "invalid" };
  }

  const candidateHash = hashApiToken(rawToken);
  const [row] = db
    .select({
      token: apiTokens,
      user,
    })
    .from(apiTokens)
    .innerJoin(user, eq(apiTokens.userId, user.id))
    .where(eq(apiTokens.tokenHash, candidateHash))
    .all();

  if (!row || !constantTimeHashEqual(candidateHash, row.token.tokenHash)) {
    return { ok: false, reason: "invalid" };
  }

  if (row.token.revokedAt !== null) {
    return { ok: false, reason: "revoked" };
  }

  if (
    row.token.expiresAt !== null &&
    row.token.expiresAt.getTime() <= now.getTime()
  ) {
    return { ok: false, reason: "expired" };
  }

  db.update(apiTokens)
    .set({ lastUsedAt: now })
    .where(eq(apiTokens.id, row.token.id))
    .run();

  return {
    ok: true,
    tokenId: row.token.id,
    user: row.user as SessionUser,
    scopes: parseTokenScopes(row.token.scopes),
  };
}
