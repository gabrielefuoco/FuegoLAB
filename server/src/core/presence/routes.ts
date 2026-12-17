import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import { jsonError } from "../http/errors";
import type { PresenceBeat, PresenceStore } from "./store";

/**
 * La rotta della **presenza** (ticket 190), sotto `/api` e **protetta** come le altre:
 * chi batte è la sessione, non un parametro.
 *
 * | metodo | percorso       | cosa fa                                             |
 * | ------ | -------------- | --------------------------------------------------- |
 * | `POST` | `/api/presence` | registra l'ultimo battito dell'utente; risponde `{ ok, ttlMs }` |
 *
 * Il corpo è il battito: `{ appId, instanceId?, chatId?, artifactId? }`. La risposta è
 * minuscola di proposito: il client non la usa (il battito è *best effort*), ma dice il
 * TTL a chi vuole tarare il proprio ritmo.
 */
export interface PresenceRoutesDeps {
  presence: PresenceStore;
}

/** `POST /api/presence` — l'esito del battito: registrato, e per quanto vale. */
export interface PresenceBeatAckDto {
  ok: true;
  ttlMs: number;
}

export function createPresenceRoutes(deps: PresenceRoutesDeps): Hono<AppEnv> {
  const { presence } = deps;
  const router = new Hono<AppEnv>();

  router.post("/presence", async (c) => {
    const user = c.get("user");

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
    }

    const parsed = parseBeat(raw);
    if (!parsed.ok) {
      return jsonError(c, "VALIDATION", parsed.message, 400);
    }

    presence.beat(user.id, parsed.beat);
    const body: PresenceBeatAckDto = { ok: true, ttlMs: presence.ttlMs };
    return c.json(body);
  });

  return router;
}

type ParseBeatResult =
  | { ok: true; beat: PresenceBeat }
  | { ok: false; message: string };

const OPTIONAL_FIELDS = ["instanceId", "chatId", "artifactId"] as const;

/**
 * Valida il corpo del battito. Un campo opzionale assente, `null` o vuoto è «non sto
 * guardando niente di così preciso» (non è un errore); un campo presente ma non stringa
 * sì. Gli id si conservano così come arrivano: sono opachi, e tagliarli potrebbe farli
 * divergere dagli id delle notifiche.
 */
function parseBeat(raw: unknown): ParseBeatResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Battito non valido: serve un oggetto JSON" };
  }
  const input = raw as Record<string, unknown>;

  const appId = input.appId;
  if (typeof appId !== "string" || appId.trim() === "") {
    return { ok: false, message: "Campo 'appId' (stringa non vuota) obbligatorio" };
  }

  const beat: PresenceBeat = { appId };
  for (const field of OPTIONAL_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string") {
      return { ok: false, message: `Campo '${field}' deve essere una stringa` };
    }
    if (value.trim() === "") continue;
    beat[field] = value;
  }
  return { ok: true, beat };
}
