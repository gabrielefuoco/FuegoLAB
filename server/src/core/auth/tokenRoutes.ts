import { Hono, type MiddlewareHandler } from "hono";
import { db as defaultDb } from "../db/client";
import { jsonError } from "../http/errors";
import {
  createApiToken,
  listApiTokens,
  normalizeRequestedScopes,
  revokeApiToken,
  type TokenDatabase,
} from "./tokens";
import type { AppEnv } from "./types";

const MAX_TOKEN_NAME_CHARS = 100;
const MAX_EXPIRES_IN_DAYS = 3650;
const ALLOWED_CREATE_KEYS = new Set(["name", "scopes", "expiresInDays"]);

export interface TokenRoutesDeps {
  db?: TokenDatabase;
  now?: () => Date;
}

const requireSessionOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("authMethod") !== "session") {
    return jsonError(
      c,
      "FORBIDDEN",
      "Autenticazione tramite sessione richiesta per gestire i token API",
      403,
    );
  }
  await next();
};

/**
 * Crea il router `/api/tokens` (creazione, lista, revoca).
 * Tutte le rotte richiedono una sessione utente autenticata via cookie (mai token API).
 */
export function createTokenRoutes(deps: TokenRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const router = new Hono<AppEnv>();

  router.use("/tokens", requireSessionOnly);
  router.use("/tokens/*", requireSessionOnly);

  // POST /api/tokens
  router.post("/tokens", async (c) => {
    const user = c.get("user");
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
    }

    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return jsonError(c, "VALIDATION", "Corpo della richiesta non valido", 400);
    }

    const body = raw as Record<string, unknown>;
    for (const key of Object.keys(body)) {
      if (!ALLOWED_CREATE_KEYS.has(key)) {
        return jsonError(
          c,
          "VALIDATION",
          `Campo non ammesso: '${key}'`,
          400,
        );
      }
    }

    if (typeof body.name !== "string") {
      return jsonError(c, "VALIDATION", "Campo 'name' obbligatorio", 400);
    }
    const name = body.name.trim();
    if (name.length === 0 || name.length > MAX_TOKEN_NAME_CHARS) {
      return jsonError(
        c,
        "VALIDATION",
        `Campo 'name' deve essere lungo tra 1 e ${MAX_TOKEN_NAME_CHARS} caratteri`,
        400,
      );
    }

    const scopesCheck = normalizeRequestedScopes(body.scopes);
    if (!scopesCheck.ok) {
      return jsonError(c, "VALIDATION", scopesCheck.message, 400);
    }

    let expiresInDays: number | undefined;
    if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
      if (
        typeof body.expiresInDays !== "number" ||
        !Number.isInteger(body.expiresInDays) ||
        body.expiresInDays < 1 ||
        body.expiresInDays > MAX_EXPIRES_IN_DAYS
      ) {
        return jsonError(
          c,
          "VALIDATION",
          `Campo 'expiresInDays' deve essere un intero tra 1 e ${MAX_EXPIRES_IN_DAYS}`,
          400,
        );
      }
      expiresInDays = body.expiresInDays;
    }

    const created = createApiToken(db, {
      userId: user.id,
      name,
      scopes: scopesCheck.scopes,
      expiresInDays,
      now: deps.now?.(),
    });

    return c.json(created, 201);
  });

  // GET /api/tokens
  router.get("/tokens", (c) => {
    const user = c.get("user");
    const tokens = listApiTokens(db, user.id);
    return c.json(tokens, 200);
  });

  // DELETE /api/tokens/:id
  router.delete("/tokens/:id", (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const revoked = revokeApiToken(db, {
      id,
      userId: user.id,
      now: deps.now?.(),
    });
    if (!revoked) {
      return jsonError(c, "NOT_FOUND", "Token non trovato", 404);
    }
    return c.json(
      {
        ok: true,
        id: revoked.id,
        revokedAt: revoked.revokedAt.toISOString(),
      },
      200,
    );
  });

  return router;
}

export const tokenRoutes = createTokenRoutes();
