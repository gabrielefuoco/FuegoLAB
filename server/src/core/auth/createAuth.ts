import { createHash, timingSafeEqual } from "node:crypto";
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { MiddlewareHandler } from "hono";
import type { db as defaultDb } from "../db/client";
import * as coreSchema from "../db/schema";
import type { SignupMode } from "../env";
import { jsonError } from "../http/errors";
import {
  authenticateApiToken,
  parseBearerHeader,
  requiredScopeForMethod,
  type TokenDatabase,
} from "./tokens";
import type { AppEnv } from "./types";

export interface CreateAuthOptions {
  db: typeof defaultDb | any;
  schema?: Record<string, unknown>;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  signupMode: SignupMode;
  inviteCode?: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

/**
 * Factory side-effect-free di Better Auth (usata da `auth.ts` in produzione e
 * dai test per verificare `signupGate`, cookie e sessioni su DB isolati).
 */
export function createAuth(options: CreateAuthOptions) {
  return betterAuth({
    database: drizzleAdapter(options.db, {
      provider: "sqlite",
      schema: options.schema ?? coreSchema,
    }),
    secret: options.secret,
    baseURL: options.baseURL,
    trustedOrigins: options.trustedOrigins,
    emailAndPassword: {
      enabled: true,
      // Handoff accesso, §3.4: senza 2FA la password è l'unica serratura.
      minPasswordLength: 12,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 giorni
      updateAge: 60 * 60 * 24, // 1 giorno (sliding)
    },
    advanced: {
      useSecureCookies: options.baseURL.startsWith("https://"),
    },
    user: {
      additionalFields: {
        // Legacy (D4): resta in lettura per la migrazione una tantum verso `appearance`.
        accentColor: {
          type: "string",
          required: false,
          defaultValue: "fuego",
        },
        // L'aspetto (D9): stringa JSON di `{ bgStop, hue, mono, systemOn, lightStop, darkStop }`.
        // Il client la parsa nel DTO (`AppUser.appearance`); `null` = mai scelto.
        appearance: {
          type: "string",
          required: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Gate d'invito in databaseHooks (scelta da ticket 006): intercetta ogni creazione
          // utente indipendentemente dalla rotta/plugin, riceve ctx.headers e lancia
          // APIError("FORBIDDEN") anziché `return false` (che produrrebbe 400 generico).
          before: async (user, ctx) => {
            if (options.signupMode === "closed") {
              throw new APIError("FORBIDDEN", {
                message: "Registrazioni disabilitate su questo server.",
              });
            }

            if (options.signupMode === "invite") {
              const expected = options.inviteCode;
              const provided = ctx?.headers?.get("x-invite-code")?.trim();
              if (
                !expected ||
                !provided ||
                !constantTimeEqual(provided, expected)
              ) {
                throw new APIError("FORBIDDEN", {
                  message: "Codice invito non valido.",
                });
              }
            }

            return { data: user };
          },
        },
      },
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
export type SessionUser = AuthInstance["$Infer"]["Session"]["user"];

export interface CreateRequireAuthOptions {
  db?: TokenDatabase;
  now?: () => Date;
}

export function createRequireAuth(
  authInstance: Pick<AuthInstance, "api">,
  options: CreateRequireAuthOptions = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const authHeader = c.req.header("authorization");

    // Se l'header Authorization è presente, non fare mai fallback silenzioso al cookie.
    if (authHeader !== undefined) {
      const rawToken = parseBearerHeader(authHeader);
      if (!rawToken || !options.db) {
        return jsonError(c, "UNAUTHENTICATED", "Token API non valido", 401);
      }

      const authResult = authenticateApiToken(
        options.db,
        rawToken,
        options.now?.() ?? new Date(),
      );
      if (!authResult.ok) {
        const message =
          authResult.reason === "revoked"
            ? "Token API revocato"
            : authResult.reason === "expired"
              ? "Token API scaduto"
              : "Token API non valido";
        return jsonError(c, "UNAUTHENTICATED", message, 401);
      }

      c.set("user", authResult.user);
      c.set("authMethod", "token");
      c.set("tokenScopes", authResult.scopes);
      c.set("tokenId", authResult.tokenId);

      const requiredScope = requiredScopeForMethod(c.req.method);
      if (!authResult.scopes.includes(requiredScope)) {
        return jsonError(
          c,
          "FORBIDDEN_SCOPE",
          `Scope '${requiredScope}' richiesto per questa operazione`,
          403,
        );
      }

      await next();
      return;
    }

    const session = await authInstance.api.getSession({
      headers: c.req.raw.headers,
    });

    if (!session) {
      return jsonError(c, "UNAUTHENTICATED", "Autenticazione richiesta", 401);
    }

    c.set("user", session.user);
    c.set("authMethod", "session");
    await next();
  };
}
