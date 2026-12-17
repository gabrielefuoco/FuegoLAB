import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import { jsonError } from "../http/errors";
import {
  deletePushSubscriptionForUser,
  upsertPushSubscription,
} from "./store";
import { decodeBase64Url, type VapidKeys } from "./vapid";
import { isPushEndpoint } from "./webPush";

/**
 * Le rotte del **Web Push** (ticket 193), sotto `/api`:
 *
 * | metodo   | percorso                    | cosa fa                                       |
 * | -------- | --------------------------- | --------------------------------------------- |
 * | `GET`    | `/api/push/public-key`      | la chiave pubblica VAPID (`enabled: false` se il push è spento) |
 * | `POST`   | `/api/push/subscriptions`   | registra l'abbonamento di **questo** dispositivo |
 * | `DELETE` | `/api/push/subscriptions`   | disiscrive: `?endpoint=...` o `{ endpoint }`   |
 *
 * Lo scope è la sessione: `user_id` è sempre quello della sessione, mai un parametro.
 * L'endpoint identifica il dispositivo (browser + push service): lo stesso endpoint
 * riabbonato da un altro utente passa a lui (upsert), gli abbonamenti degli altri non si
 * vedono e non si cancellano (`removed: false`, non un 403: non si rivela nulla).
 *
 * Se il push è **spento** (VAPID non configurate) la chiave pubblica risponde
 * `enabled: false` e il client non prova nemmeno a iscriversi; l'abbonamento si può
 * comunque registrare o cancellare (è solo una riga: quando le chiavi arrivano, funziona).
 */

export interface PushConfigDto {
  /** `true` = il server ha le chiavi VAPID e può firmare gli invii. */
  enabled: boolean;
  /** Chiave pubblica VAPID (base64url, 65 byte), `null` se il push è spento. */
  publicKey: string | null;
}

export interface PushSubscriptionDto {
  id: string;
  endpoint: string;
  createdAt: string;
  userAgent: string | null;
}

export interface RegisterPushSubscriptionDto {
  subscription: PushSubscriptionDto;
}

export interface UnregisterPushSubscriptionDto {
  removed: boolean;
}

export interface PushRoutesDeps {
  db?: ChatDb;
  /** Le chiavi VAPID (`env.push`). `undefined` = push spento. */
  vapid?: VapidKeys;
  now?: () => Date;
  newId?: () => string;
}

const MAX_USER_AGENT_LENGTH = 512;

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function createPushRoutes(deps: PushRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const router = new Hono<AppEnv>();

  router.get("/push/public-key", (c) => {
    const body: PushConfigDto = deps.vapid
      ? { enabled: true, publicKey: deps.vapid.publicKey }
      : { enabled: false, publicKey: null };
    return c.json(body);
  });

  router.post("/push/subscriptions", async (c) => {
    const user = c.get("user");
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
    }
    const body = parseJsonObject(raw);
    if (!body) return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);

    const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
    if (!endpoint || !isPushEndpoint(endpoint)) {
      return jsonError(
        c,
        "VALIDATION",
        "Campo 'endpoint' (URL https del push service) obbligatorio",
        400,
      );
    }
    const keys = parseJsonObject(body.keys);
    const p256dh = keys && typeof keys.p256dh === "string" ? keys.p256dh.trim() : "";
    const auth = keys && typeof keys.auth === "string" ? keys.auth.trim() : "";
    try {
      const p256dhRaw = decodeBase64Url(p256dh, "p256dh");
      if (p256dhRaw.length !== 65 || p256dhRaw[0] !== 0x04) {
        throw new Error("p256dh: atteso un punto P-256 non compresso (65 byte)");
      }
      const authRaw = decodeBase64Url(auth, "auth");
      if (authRaw.length !== 16) throw new Error("auth: attesi 16 byte");
    } catch (err) {
      return jsonError(
        c,
        "VALIDATION",
        `Chiavi dell'abbonamento non valide — ${err instanceof Error ? err.message : String(err)}`,
        400,
      );
    }
    const rawUserAgent =
      typeof body.userAgent === "string" ? body.userAgent.trim() : "";
    const userAgent = rawUserAgent
      ? rawUserAgent.slice(0, MAX_USER_AGENT_LENGTH)
      : null;

    const record = upsertPushSubscription(db, {
      id: newId(),
      userId: user.id,
      endpoint,
      p256dh,
      auth,
      userAgent,
      now: now(),
    });
    const response: RegisterPushSubscriptionDto = {
      subscription: {
        id: record.id,
        endpoint: record.endpoint,
        createdAt: record.createdAt.toISOString(),
        userAgent: record.userAgent,
      },
    };
    return c.json(response, 201);
  });

  router.delete("/push/subscriptions", async (c) => {
    const user = c.get("user");
    // L'endpoint può arrivare in query (più comodo per il browser) o nel corpo JSON.
    let endpoint = c.req.query("endpoint")?.trim() ?? "";
    if (!endpoint) {
      try {
        const raw = parseJsonObject(await c.req.json());
        if (raw && typeof raw.endpoint === "string") endpoint = raw.endpoint.trim();
      } catch {
        // Nessun corpo: resta l'endpoint mancante → validazione sotto.
      }
    }
    if (!endpoint) {
      return jsonError(c, "VALIDATION", "Campo 'endpoint' obbligatorio", 400);
    }
    const removed = deletePushSubscriptionForUser(db, { userId: user.id, endpoint });
    const response: UnregisterPushSubscriptionDto = { removed };
    return c.json(response);
  });

  return router;
}
