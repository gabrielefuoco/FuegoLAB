import type { Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Static, TSchema } from "typebox";
import Value from "typebox/value";
import type { SessionUser } from "../auth/createAuth";
import type { AppEnv } from "../auth/types";
import { jsonError } from "./errors";

/**
 * Wrapper tipizzato attorno a Hono (ticket 135 / review Q15).
 *
 * Un endpoint dichiara gli schemi TypeBox di `params`, `query` e `body`; `defineRoute`
 * valida prima di entrare nell'handler e passa i valori già tipizzati (`Static<>`).
 * La validazione fallita risponde sempre `400 VALIDATION` con `details` per campo.
 */
type MaybeSchema = TSchema | undefined;

type InferOrUndefined<S extends MaybeSchema> = S extends TSchema
  ? Static<S>
  : undefined;

export interface PlainValidationDetail {
  /** Percorso JSON del campo fallito (`/limit`, `/ingredients/0/grams`). */
  path: string;
  message: string;
}

export interface RouteHandlerContext<
  TParams extends MaybeSchema,
  TQuery extends MaybeSchema,
  TBody extends MaybeSchema,
> {
  c: Context<AppEnv>;
  /** Utente autenticato: garantito dal middleware, non va riletto dall'handler. */
  user: SessionUser;
  params: InferOrUndefined<TParams>;
  query: InferOrUndefined<TQuery>;
  body: InferOrUndefined<TBody>;
}

export interface DefineRouteSpec<
  TParams extends MaybeSchema,
  TQuery extends MaybeSchema,
  TBody extends MaybeSchema,
  TResponse,
> {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  params?: TParams;
  query?: TQuery;
  body?: TBody;
  /** Status di default della risposta JSON (default 200). */
  status?: ContentfulStatusCode;
  /** Mapper opzionale per errori di dominio (es. OpenFoodFactsError). */
  mapError?: (err: unknown, c: Context<AppEnv>) => Response | null;
  handler: (
    ctx: RouteHandlerContext<TParams, TQuery, TBody>,
  ) => Promise<TResponse> | TResponse;
}

const VALIDATION_MESSAGE = "Dati richiesta non validi";

/** Primo errore per ogni campo, con il percorso del campo nel messaggio finale. */
export function validationDetails(
  schema: TSchema,
  value: unknown,
): PlainValidationDetail[] {
  const details: PlainValidationDetail[] = [];
  const seen = new Set<string>();
  for (const err of Value.Errors(schema, value)) {
    const path = err.instancePath || "/";
    if (seen.has(path)) continue;
    seen.add(path);
    details.push({ path, message: err.message });
  }
  return details.length > 0 ? details : [{ path: "/", message: VALIDATION_MESSAGE }];
}

/**
 * I query param arrivano sempre come stringhe: `Value.Convert` li porta nei tipi
 * dichiarati dallo schema (number/boolean) prima del controllo.
 */
function parseQuery(
  c: Context<AppEnv>,
  schema: TSchema,
):
  | { ok: true; data: unknown }
  | { ok: false; details: PlainValidationDetail[] } {
  const raw: Record<string, string> = {};
  for (const [key, value] of Object.entries(c.req.query())) {
    // I param vuoti si scartano: `?q=` non deve sovrascrivere un default dello schema.
    if (typeof value === "string" && value !== "") raw[key] = value;
  }
  const converted = Value.Convert(schema, Value.Default(schema, raw));
  if (!Value.Check(schema, converted)) {
    return { ok: false, details: validationDetails(schema, converted) };
  }
  return { ok: true, data: converted };
}

export function defineRoute<
  TParams extends MaybeSchema = undefined,
  TQuery extends MaybeSchema = undefined,
  TBody extends MaybeSchema = undefined,
  TResponse = unknown,
>(
  router: Hono<AppEnv>,
  spec: DefineRouteSpec<TParams, TQuery, TBody, TResponse>,
): void {
  const handler = async (c: Context<AppEnv>): Promise<Response> => {
    const user = c.get("user");

    let paramsValue: unknown;
    if (spec.params) {
      const rawParams = c.req.param();
      if (!Value.Check(spec.params, rawParams)) {
        return jsonError(
          c,
          "VALIDATION",
          VALIDATION_MESSAGE,
          400,
          validationDetails(spec.params, rawParams),
        );
      }
      paramsValue = rawParams;
    }

    let queryValue: unknown;
    if (spec.query) {
      const parsed = parseQuery(c, spec.query);
      if (!parsed.ok) {
        return jsonError(
          c,
          "VALIDATION",
          VALIDATION_MESSAGE,
          400,
          parsed.details,
        );
      }
      queryValue = parsed.data;
    }

    let bodyValue: unknown;
    if (spec.body) {
      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
      }
      if (!Value.Check(spec.body, rawBody)) {
        return jsonError(
          c,
          "VALIDATION",
          VALIDATION_MESSAGE,
          400,
          validationDetails(spec.body, rawBody),
        );
      }
      bodyValue = rawBody;
    }

    try {
      const out = await spec.handler({
        c,
        user,
        params: paramsValue as InferOrUndefined<TParams>,
        query: queryValue as InferOrUndefined<TQuery>,
        body: bodyValue as InferOrUndefined<TBody>,
      });
      if (out instanceof Response) return out;
      return c.json(out as never, spec.status ?? 200);
    } catch (err) {
      const mapped = spec.mapError?.(err, c);
      if (mapped) return mapped;
      // AppError / HTTPException / imprevisti: gestiti dall'errorHandler centrale.
      throw err;
    }
  };

  switch (spec.method) {
    case "get":
      router.get(spec.path, handler);
      return;
    case "post":
      router.post(spec.path, handler);
      return;
    case "put":
      router.put(spec.path, handler);
      return;
    case "patch":
      router.patch(spec.path, handler);
      return;
    case "delete":
      router.delete(spec.path, handler);
      return;
  }
}
