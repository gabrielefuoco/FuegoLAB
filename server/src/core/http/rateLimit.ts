import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";
import { jsonError } from "./errors";

export const MESSAGE_RATE_LIMIT_BURST = 3;
export const MESSAGE_RATE_LIMIT_PER_MINUTE = 10;
export const MAX_MESSAGE_CHARS = 8000;
const MAX_MESSAGE_BODY_BYTES = 64 * 1024;
const STALE_BUCKET_TTL_MS = 10 * 60 * 1000;

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

export interface TokenBucketOptions {
  capacity: number;
  refillPerMinute: number;
}

export function createUserTokenBucketLimiter(
  options: TokenBucketOptions = {
    capacity: MESSAGE_RATE_LIMIT_BURST,
    refillPerMinute: MESSAGE_RATE_LIMIT_PER_MINUTE,
  },
): MiddlewareHandler<AppEnv> {
  const buckets = new Map<string, Bucket>();
  const refillPerMs = options.refillPerMinute / 60_000;

  return async (c, next) => {
    if (c.req.method !== "POST") {
      return next();
    }

    const user = c.get("user");
    const key = user?.id ?? "anonymous";
    const now = Date.now();

    if (buckets.size > 1000) {
      for (const [k, b] of buckets) {
        if (now - b.lastRefillMs > STALE_BUCKET_TTL_MS) {
          buckets.delete(k);
        }
      }
    }

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { tokens: options.capacity, lastRefillMs: now };
      buckets.set(key, bucket);
    } else {
      const elapsed = Math.max(0, now - bucket.lastRefillMs);
      bucket.tokens = Math.min(
        options.capacity,
        bucket.tokens + elapsed * refillPerMs,
      );
      bucket.lastRefillMs = now;
    }

    if (bucket.tokens < 1) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((1 - bucket.tokens) / refillPerMs / 1000),
      );
      c.header("Retry-After", String(retryAfterSec));
      return jsonError(
        c,
        "RATE_LIMITED",
        "Troppi messaggi inviati. Riprova tra poco.",
        429,
      );
    }

    bucket.tokens -= 1;
    await next();
  };
}

export const rateLimitMessages = createUserTokenBucketLimiter();

export function createMessageLengthCap(
  maxChars: number = MAX_MESSAGE_CHARS,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method !== "POST") {
      return next();
    }

    const rawLength = c.req.header("content-length");
    if (rawLength) {
      const bytes = Number(rawLength);
      if (Number.isFinite(bytes) && bytes > MAX_MESSAGE_BODY_BYTES) {
        return jsonError(
          c,
          "VALIDATION",
          `Payload troppo grande (massimo ${maxChars} caratteri)`,
          413,
        );
      }
    }

    const body = await c.req.raw
      .clone()
      .json()
      .catch(() => null);

    if (body && typeof body === "object") {
      const record = body as Record<string, unknown>;
      const text =
        typeof record.content === "string"
          ? record.content
          : typeof record.message === "string"
            ? record.message
            : typeof record.text === "string"
              ? record.text
              : null;

      if (text !== null && text.length > maxChars) {
        return jsonError(
          c,
          "VALIDATION",
          `Messaggio troppo lungo (massimo ${maxChars} caratteri)`,
          413,
        );
      }
    }

    await next();
  };
}

export const enforceMessageLengthCap = createMessageLengthCap();
