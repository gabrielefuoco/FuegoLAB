import { Database } from "bun:sqlite";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { FORM_ACTION_TYPE, type FormModulePayload } from "@fuegolab/shared/forms";
import * as coreSchema from "../../db/schema";
import { pendingActions } from "../../db/schema";
import {
  defineBackendApp,
  type BackendAppConfig,
} from "../../registry/defineBackendApp";
import { HITL_TOOL_LABELS, HITL_TOOL_NAMES, PROPOSE_FORM_TOOL, createHitlTools } from "../tools";
import { confirmAction, rejectAction } from "../service";
import type { HitlDatabase } from "../propose";

/**
 * I moduli del Core (ticket 228): il tool `propose_form` propone un'azione `core.form`,
 * l'handler del Core la conferma restituendo i valori compilati come `result.values`.
 */

const schema = { ...coreSchema };
const migrationsFolder = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

interface TestEnv {
  sqlite: Database;
  db: HitlDatabase;
}

function createTestEnv(): TestEnv {
  const sqlite = new Database(":memory:");
  cleanups.push(() => sqlite.close());
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const database = drizzle(sqlite, { schema });
  migrate(database, { migrationsFolder });

  const now = new Date();
  database
    .insert(coreSchema.user)
    .values({
      id: "user-a",
      name: "Alice",
      email: "alice@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  database
    .insert(coreSchema.instances)
    .values({ id: "inst-test-a", appId: "prova", name: "Prova", createdAt: now })
    .run();
  database
    .insert(coreSchema.instanceMembers)
    .values({ instanceId: "inst-test-a", userId: "user-a", role: "owner" })
    .run();
  database
    .insert(coreSchema.chatSessions)
    .values({
      id: "chat-a",
      userId: "user-a",
      instanceId: "inst-test-a",
      appId: "prova",
      agentId: "agente",
      title: "Chat A",
      piSessionPath: "sessions/user-a/prova/agente/chat-a",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { sqlite, db: database as unknown as HitlDatabase };
}

const UI = [
  'root = Form("profilo", btns, [f1])',
  'f1 = FormControl("Altezza", Input("heightCm", "178", "number"))',
  'btns = Buttons([Button("Continua", @ToAssistant("Profilo compilato"))])',
].join("\n");

function proposta(opts: { title?: string; subtitle?: string; ui?: string } = {}) {
  const env = createTestEnv();
  const emitted: unknown[] = [];
  const tools = createHitlTools({
    database: env.db,
    ctx: {
      userId: "user-a",
      instanceId: "inst-test-a",
      chatInstanceId: "inst-test-a",
      authorId: "user-a",
      appId: "prova",
      agentId: "agente",
      chatId: "chat-a",
      turnId: "turn-1",
      assistantMessageId: "asst-1",
      emitHitlProposed: (action) => emitted.push(action),
    },
  });
  const tool = tools.find((t) => t.name === PROPOSE_FORM_TOOL);
  if (!tool) throw new Error("tool propose_form mancante");
  return { env, tool, emitted };
}

async function proponi(opts: { title?: string; subtitle?: string; ui?: string } = {}) {
  const ctx = proposta(opts);
  const result = await ctx.tool.execute(
    "call-1",
    {
      title: opts.title ?? "Il tuo profilo",
      ...(opts.subtitle !== undefined ? { subtitle: opts.subtitle } : {}),
      ui: opts.ui ?? UI,
    } as never,
    undefined,
    undefined,
    undefined as never,
  );
  const text = (result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "";
  const row = ctx.env.sqlite
    .query("select * from pending_actions where id = ?")
    .get((JSON.parse(text) as { createdActionId: string }).createdActionId) as {
    id: string;
    action_type: string;
    payload_json: string;
    status: string;
  };
  return { ...ctx, text, row };
}

/** Un'app minima per `confirmAction`: basta l'handler dei moduli del Core. */
function coreApp() {
  const config: BackendAppConfig = {
    id: "prova",
    capabilities: { tablePrefix: "prova_", routePrefix: "/prova" },
    agents: {
      agente: {
        id: "agente",
        name: "Agente",
        systemPrompt: "Sei un agente di prova",
        createTools: () => [],
      },
    },
    hitlHandlers: {},
  };
  const app = defineBackendApp(config);
  const getApp = ((id: string) => (id === app.id ? app : undefined)) as never;
  return { app, getApp };
}

describe("Core: moduli (core.form, ticket 228)", () => {
  test("propose_form crea una proposta core.form con title, subtitle, ui e la emette", async () => {
    expect(HITL_TOOL_LABELS[PROPOSE_FORM_TOOL]).toBeTruthy();
    const { emitted, text, row } = await proponi({ subtitle: "6 numeri" });
    const payload = JSON.parse(row.payload_json) as FormModulePayload;
    expect(row.action_type).toBe(FORM_ACTION_TYPE);
    expect(row.status).toBe("pending");
    expect(payload.title).toBe("Il tuo profilo");
    expect(payload.subtitle).toBe("6 numeri");
    expect(payload.ui).toBe(UI);
    expect(payload.values).toBeUndefined();
    expect(emitted).toHaveLength(1);
    expect(JSON.parse(text).status).toBe("pending_user_confirmation");
    expect(JSON.parse(text).instruction).toContain("result.values");
  });

  test("propose_form senza ui o title non propone niente e lo dice", async () => {
    const { env, tool, emitted } = proposta();
    const missingUi = await tool.execute(
      "call-1",
      { title: "Titolo" } as never,
      undefined,
      undefined,
      undefined as never,
    );
    expect((missingUi as { content: Array<{ text: string }> }).content[0]!.text).toContain(
      "Modulo incompleto",
    );
    expect(emitted).toHaveLength(0);
    expect(
      env.sqlite.query("select count(*) as c from pending_actions").get(),
    ).toEqual({ c: 0 });
  });

  test("conferma: i valori finiscono in payload.values e tornano in result.values", async () => {
    const { env, row } = await proponi();
    const { getApp } = coreApp();
    const payload = JSON.parse(row.payload_json) as FormModulePayload;
    const confirmed = await confirmAction(
      {
        userId: "user-a",
        actionId: row.id,
        editedPayload: { ...payload, values: { heightCm: 178 } },
      },
      { database: env.db, getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect((confirmed.result as { values: Record<string, unknown> }).values).toEqual({
      heightCm: 178,
    });
    // Il payload confermato conserva i valori letti.
    const stored = env.sqlite
      .query("select payload_json from pending_actions where id = ?")
      .get(row.id) as { payload_json: string };
    expect(JSON.parse(stored.payload_json).values).toEqual({ heightCm: 178 });
  });

  test("conferma senza valori: result.values è un oggetto vuoto (il modulo si può anche lasciare vuoto)", async () => {
    const { env, row } = await proponi();
    const { getApp } = coreApp();
    const payload = JSON.parse(row.payload_json) as FormModulePayload;
    const confirmed = await confirmAction(
      { userId: "user-a", actionId: row.id, editedPayload: payload },
      { database: env.db, getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect((confirmed.result as { values: Record<string, unknown> }).values).toEqual({});
  });

  test("annulla: rejected, nessun risultato", async () => {
    const { env, row } = await proponi();
    const { getApp } = coreApp();
    const rejected = await rejectAction(
      { userId: "user-a", actionId: row.id },
      { database: env.db, getApp },
    );
    expect(rejected.status).toBe("rejected");
    expect(rejected.result ?? null).toBeNull();
  });

  test("il payload con valori non-stringa (slider, chip multiple) è valido", async () => {
    const { env, row } = await proponi();
    const { getApp } = coreApp();
    const payload = JSON.parse(row.payload_json) as FormModulePayload;
    const values = {
      energyLevel: [4],
      excluded: ["lattosio", "glutine"],
      consent: { privacy: true },
      note: "ok",
    };
    const confirmed = await confirmAction(
      { userId: "user-a", actionId: row.id, editedPayload: { ...payload, values } },
      { database: env.db, getApp },
    );
    expect(confirmed.status).toBe("confirmed");
    expect((confirmed.result as { values: Record<string, unknown> }).values).toEqual(
      values,
    );
  });

  test("defineBackendApp monta l'handler core.form su ogni app e non lascia sovrascriverlo", () => {
    const { app } = coreApp();
    expect(app.hitlHandlers[FORM_ACTION_TYPE]).toBeTruthy();

    expect(() =>
      defineBackendApp({
        id: "prova",
        capabilities: { tablePrefix: "prova_", routePrefix: "/prova" },
        agents: {
          agente: {
            id: "agente",
            name: "Agente",
            systemPrompt: "Sei un agente di prova",
            createTools: () => [],
          },
        },
        hitlHandlers: { [FORM_ACTION_TYPE]: app.hitlHandlers[FORM_ACTION_TYPE]! },
      }),
    ).toThrow(/non si sovrascrive/);
  });

  test("il tool è nei tool del Core (disponibile a tutti gli agenti)", () => {
    expect(HITL_TOOL_NAMES).toContain(PROPOSE_FORM_TOOL);
    const { tool } = proposta();
    expect(tool.name).toBe(PROPOSE_FORM_TOOL);
    expect(typeof tool.execute).toBe("function");
  });
});
