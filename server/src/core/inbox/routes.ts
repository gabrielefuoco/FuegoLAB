import {
  INBOX_DEFAULT_LIMIT,
  INBOX_MAX_LIMIT,
  type InboxDto,
} from "@fuegolab/shared/inbox";
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import type { HitlAppLookup } from "../hitl/nature";
import { getBackendApp as defaultGetBackendApp } from "../registry";
import { listPendingHitlForUser, listRecentRoutineRunsForUser } from "./store";

/**
 * `GET /api/inbox` (ticket 168) — l'unica rotta aggregata del launcher.
 *
 * | query              | default | cosa fa                                      |
 * | ------------------ | ------- | -------------------------------------------- |
 * | `limit`            | 20      | righe per sezione (1…50)                    |
 * | `hitlOffset`       | 0       | pagina delle azioni in attesa                |
 * | `routineRunsOffset`| 0       | pagina dei run di routine                     |
 *
 * Risponde con i **soli dati dell'utente della sessione** (nessun `userId` in query: non
 * è un parametro, è chi chiede). La rotta non decide niente: legge e serializza. Conferma
 * e scarto restano `POST /api/actions/:id/confirm|reject` — qui non si approva nulla.
 *
 * Un parametro di paginazione non numerico ricade sul default invece di essere un `400`:
 * un URL scritto a mano non deve rompere il riepilogo.
 */
export interface InboxRoutesDeps {
  db?: ChatDb;
  /**
   * Risoluzione app → handler: serve al TTL 24h lazy (la natura `confirm`/`post` vive
   * sull'handler, non in tabella). Default: il registry vero.
   */
  getApp?: HitlAppLookup;
  /** Orologio iniettabile (test del TTL senza `sleep`). */
  now?: () => Date;
}

function intQuery(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function createInboxRoutes(deps: InboxRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const getApp = deps.getApp ?? defaultGetBackendApp;
  const router = new Hono<AppEnv>();

  router.get("/inbox", (c) => {
    const user = c.get("user");
    const limit = intQuery(
      c.req.query("limit"),
      INBOX_DEFAULT_LIMIT,
      1,
      INBOX_MAX_LIMIT,
    );
    const hitlOffset = intQuery(c.req.query("hitlOffset"), 0, 0, Number.MAX_SAFE_INTEGER);
    const routineRunsOffset = intQuery(
      c.req.query("routineRunsOffset"),
      0,
      0,
      Number.MAX_SAFE_INTEGER,
    );

    const hitl = listPendingHitlForUser(db, {
      userId: user.id,
      limit,
      offset: hitlOffset,
      getApp,
      ...(deps.now ? { now: deps.now } : {}),
    });
    const runs = listRecentRoutineRunsForUser(db, {
      userId: user.id,
      limit,
      offset: routineRunsOffset,
    });

    const body: InboxDto = {
      hitl: hitl.items,
      routineRuns: runs.runs,
      counts: { hitl: hitl.total, routineRuns: runs.total },
      page: { limit, hitlOffset, routineRunsOffset },
    };
    return c.json(body);
  });

  return router;
}
