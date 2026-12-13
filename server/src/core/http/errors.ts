import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "../auth/types";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "FORBIDDEN_SCOPE"
  | "NOT_FOUND"
  | "CHAT_BUSY"
  | "RATE_LIMITED"
  | "VALIDATION"
  | "AGENT_ERROR"
  /** Ticket 154: l'id c'è ma l'attesa no (chiusa, o di un altro agente/routine). */
  | "WAIT_NOT_OPEN"
  | "INTERNAL";

export const ERROR_STATUS_MAP: Record<ErrorCode, ContentfulStatusCode> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  FORBIDDEN_SCOPE: 403,
  NOT_FOUND: 404,
  CHAT_BUSY: 409,
  RATE_LIMITED: 429,
  VALIDATION: 400,
  AGENT_ERROR: 502,
  WAIT_NOT_OPEN: 409,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: ContentfulStatusCode;

  constructor(
    code: ErrorCode,
    message: string,
    status?: ContentfulStatusCode,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status ?? ERROR_STATUS_MAP[code];
  }
}

export function getRequestId(c: Context<AppEnv>): string {
  const existing = c.get("requestId");
  if (existing) return existing;
  const generated = crypto.randomUUID();
  c.set("requestId", generated);
  return generated;
}

export function jsonError(
  c: Context<AppEnv>,
  code: ErrorCode,
  message: string,
  status?: ContentfulStatusCode,
  /** Dettagli opzionali (es. errori per campo della validazione di `defineRoute`). */
  details?: unknown,
): Response {
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);
  return c.json(
    details === undefined
      ? { code, message, requestId }
      : { code, message, requestId, details },
    status ?? ERROR_STATUS_MAP[code],
  );
}

function mapHttpStatusToCode(status: number): ErrorCode {
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CHAT_BUSY";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 400 && status < 500) return "VALIDATION";
  return "INTERNAL";
}

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = getRequestId(c);

  if (err instanceof AppError) {
    return jsonError(c, err.code, err.message, err.status);
  }

  if (err instanceof HTTPException) {
    const code = mapHttpStatusToCode(err.status);
    const status = (
      err.status >= 400 && err.status < 600 ? err.status : 500
    ) as ContentfulStatusCode;
    const message =
      status >= 500 && process.env.NODE_ENV === "production"
        ? "Errore interno del server"
        : err.message || "Richiesta non valida";
    return jsonError(c, code, message, status);
  }

  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      requestId,
      method: c.req.method,
      path: c.req.path,
      errorName: err instanceof Error ? err.name : "UnknownError",
      errorMessage: err instanceof Error ? err.message : String(err),
      ...(process.env.NODE_ENV !== "production" && err instanceof Error
        ? { stack: err.stack }
        : {}),
    }),
  );

  return jsonError(c, "INTERNAL", "Errore interno del server", 500);
};

export const notFoundHandler: NotFoundHandler<AppEnv> = (c) =>
  jsonError(c, "NOT_FOUND", "Risorsa non trovata", 404);
