import path from "node:path";
import { asc, eq } from "drizzle-orm";
import type { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb, type CoreDb } from "@core/db/client";
import { jsonError } from "@core/http/errors";
import {
  createInstanceResolver,
  requestInstanceId,
  type InstanceResolver,
} from "@core/instances";
import { defineBackendApp, type RegisteredBackendApp } from "@core/registry/defineBackendApp";
import { journalCapabilities } from "../capabilities";
import { journalEntries, journalSchema } from "./schema";

/**
 * Gate `instance` (ticket 180): un plugin **nuovo** che
 *
 * - dichiara la **sua istanza di default** (`defaultInstanceName: "Il mio diario"`) — e la
 *   dichiara anche nel manifest web, per la cornice;
 * - usa `instanceId` per lo scope di dati, rotte e tool (`requestInstanceId`, `ctx.instanceId`).
 *
 * Tutto questo **senza toccare `server/src/core/` né `web/src/core/`**: il gate lo verifica
 * su una copia temporanea del repo. Questo file vive in `scripts/fixtures/gate-instance/` e
 * viene materializzato in `plugins/journal/` dal gate; la suite normale non lo importa.
 */
const WRITER_PROMPT = `Sei lo Scrittore: tieni il diario dell'istanza.

Leggi le voci con list_entries. Rispondi in italiano, conciso.`;

export function createJournalBackendApp(
  options: { db?: CoreDb; resolveInstance?: InstanceResolver } = {},
): RegisteredBackendApp {
  const database = options.db ?? defaultDb;
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(options.db ?? defaultDb);

  return defineBackendApp({
    id: "journal",
    capabilities: journalCapabilities,
    schema: journalSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    // La dichiarazione che prima del ticket 180 mancava: senza toccare il core, l'app ha la
    // sua istanza di default (creata al primo uso, col nome qui e con gli agenti sotto).
    defaultInstanceName: "Il mio diario",
    agents: {
      writer: {
        id: "writer",
        name: "Scrittore",
        systemPrompt: WRITER_PROMPT,
        thinkingLevel: "low",
        toolLabels: { list_entries: "Leggo il diario..." },
        createTools: (ctx) => [
          {
            name: "list_entries",
            label: "Leggo il diario...",
            description: "Elenca le voci del diario dell'istanza",
            parameters: Type.Object({}),
            async execute() {
              const rows = database
                .select()
                .from(journalEntries)
                .where(eq(journalEntries.instanceId, ctx.instanceId ?? ""))
                .all();
              return {
                content: [{ type: "text" as const, text: JSON.stringify(rows) }],
                details: {},
              };
            },
          },
        ],
      },
    },
    hitlHandlers: {},
    mountRoutes(router: Hono<AppEnv>) {
      // Il core monta questo sub-router sotto `/api`: le rotte finali sono `/api/journal/...`.
      router.get("/journal/entries", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "journal",
          resolveInstance,
        );
        const rows = database
          .select()
          .from(journalEntries)
          .where(eq(journalEntries.instanceId, instanceId))
          .orderBy(asc(journalEntries.createdAt), asc(journalEntries.id))
          .all();
        return c.json(rows);
      });

      router.post("/journal/entries", async (c) => {
        const user = c.get("user");
        const body = (await c.req.json().catch(() => null)) as {
          title?: unknown;
          body?: unknown;
          instanceId?: unknown;
        } | null;
        if (!body || typeof body.title !== "string" || !body.title.trim()) {
          return jsonError(c, "VALIDATION", "Titolo della voce mancante", 400);
        }
        const instanceId = requestInstanceId(
          c,
          user,
          "journal",
          resolveInstance,
          body,
        );
        const now = new Date();
        const row = {
          id: crypto.randomUUID(),
          instanceId,
          title: body.title.trim(),
          body: typeof body.body === "string" ? body.body : "",
          createdAt: now,
          updatedAt: now,
        };
        database.insert(journalEntries).values(row).run();
        return c.json(row, 201);
      });
    },
  });
}

export const journalBackendApp: RegisteredBackendApp = createJournalBackendApp();

export default journalBackendApp;
