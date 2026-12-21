import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import { db as defaultDb } from "../db/client";
import { appPins } from "../db/schema";
import { jsonError } from "../http/errors";
import { getBackendApp } from "../registry";

/**
 * Le rotte delle **app fissate in Home** (D11 / T09), sotto `/api`:
 *
 * | metodo   | percorso                 | cosa fa                                        |
 * | -------- | ------------------------ | ---------------------------------------------- |
 * | `GET`    | `/api/me/pins`           | gli id delle app fissate, per `created_at`     |
 * | `PUT`    | `/api/me/pins/:appId`    | fissa l'app (idempotente)                      |
 * | `DELETE` | `/api/me/pins/:appId`    | toglie il pin (idempotente)                    |
 *
 * Lo scope è la sessione: il pin è **per utente**, mai un parametro. Tutte e tre le
 * risposte sono la **lista ordinata** aggiornata (`string[]`), così il client non deve
 * rifare la GET dopo una mutazione. `appId` deve essere un plugin registrato: uno
 * sconosciuto è un `404`, come sulle rotte delle app. Non c'è cap lato server: il 4 è
 * solo il layout del telefono.
 */
export interface PinRoutesDeps {
  db?: typeof defaultDb;
  /** Validazione di `appId`. Default: il registry dei plugin del Core. */
  getApp?: (appId: string) => unknown;
  /** Orologio iniettabile (test). */
  now?: () => Date;
}

/** Le app fissate dell'utente, nell'ordine in cui le ha fissate. */
export function listPinnedAppIds(
  db: typeof defaultDb,
  userId: string,
): string[] {
  return db
    .select({ appId: appPins.appId })
    .from(appPins)
    .where(eq(appPins.userId, userId))
    .orderBy(asc(appPins.createdAt), asc(appPins.appId))
    .all()
    .map((row) => row.appId);
}

/** Fissa l'app per l'utente. Idempotente: un pin già presente non cambia data né ordine. */
export function pinApp(
  db: typeof defaultDb,
  input: { userId: string; appId: string; now: Date },
): void {
  db.insert(appPins)
    .values({
      userId: input.userId,
      appId: input.appId,
      createdAt: input.now,
    })
    .onConflictDoNothing()
    .run();
}

/** Toglie il pin. Idempotente: se non c'era, non è un errore. */
export function unpinApp(
  db: typeof defaultDb,
  input: { userId: string; appId: string },
): void {
  db.delete(appPins)
    .where(and(eq(appPins.userId, input.userId), eq(appPins.appId, input.appId)))
    .run();
}

export function createPinRoutes(deps: PinRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const getApp = deps.getApp ?? getBackendApp;
  const router = new Hono<AppEnv>();

  router.get("/me/pins", (c) => {
    const user = c.get("user");
    return c.json(listPinnedAppIds(db, user.id));
  });

  router.put("/me/pins/:appId", (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    if (!appId || !getApp(appId)) {
      return jsonError(c, "NOT_FOUND", "App non trovata", 404);
    }
    pinApp(db, { userId: user.id, appId, now: now() });
    return c.json(listPinnedAppIds(db, user.id));
  });

  router.delete("/me/pins/:appId", (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    if (!appId || !getApp(appId)) {
      return jsonError(c, "NOT_FOUND", "App non trovata", 404);
    }
    unpinApp(db, { userId: user.id, appId });
    return c.json(listPinnedAppIds(db, user.id));
  });

  return router;
}
