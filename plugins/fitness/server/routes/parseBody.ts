import type { Context } from "hono";
import type { TSchema } from "typebox";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import { jsonError } from "@core/http/errors";

/**
 * Validazione body "storica" delle rotte fitness non ancora migrate a `defineRoute`.
 * Comportamento invariato rispetto al monolite: `Value.Check` senza conversione e
 * messaggio generico. Le rotte migrate usano `defineRoute` (ticket 135).
 */
export async function parseBody<T>(
  c: Context<AppEnv>,
  schema: TSchema,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: jsonError(c, "VALIDATION", "Corpo JSON non valido", 400),
    };
  }
  if (!Value.Check(schema, raw)) {
    return {
      ok: false,
      response: jsonError(c, "VALIDATION", "Dati richiesta non validi", 400),
    };
  }
  return { ok: true, data: raw as T };
}
