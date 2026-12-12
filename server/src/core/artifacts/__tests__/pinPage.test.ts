import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createParser } from "@openuidev/react-lang";
import {
  PIN_PAGE_ACTION_TYPE,
  type ArtifactDto,
  type PinPagePayload,
} from "@fuegolab/shared/artifacts";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { eq } from "drizzle-orm";
import { artifacts, chatSessions, pendingActions } from "../../db/schema";
import { confirmAction } from "../../hitl/service";
import { FakeAgentSession } from "../../pi/fakeSession";
import { PROPOSE_PAGE_TOOL, createProposePageTool } from "../../pi/proposePageTool";
import { findFrozenNumbers } from "../pinPage";
import { PiSessionHost } from "../../pi/sessionHost";
import { defineBackendApp } from "../../registry/defineBackendApp";
import type { BackendAgentDefinition, ToolContext } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";

/**
 * `pin_page`: l'agente propone, la persona conferma, la riga nasce solo allora.
 *
 * Il percorso è quello vero — tool del core → `pending_actions` → `confirmAction` →
 * `artifacts` — non una simulazione: la conferma passa dal motore HITL e dal suo handler
 * (`defineBackendApp` lo aggiunge alle app con `ui`, senza che il plugin lo dichiari).
 */

const USER_ID = "user-a";
const CHAT_ID = "chat-pin";

/** Una spec che **legge** (contiene `Query(`) e parsa con lo schema di produzione. */
const SPEC_VIVA = [
  "root = Card([head, tbl])",
  'head = CardHeader("Libreria", "Dati letti adesso")',
  'lib = Query("library", {}, {})',
  'tbl = Table([Col("Titolo", lib.title)])',
].join("\n");

/** La stessa pagina, ma con i numeri dentro: è quella che va rifiutata. */
const SPEC_FREDDA = [
  "root = Card([head])",
  'head = CardHeader("Libreria", "12 libri letti")',
].join("\n");

let tdb: TempTestDb;

beforeEach(() => {
  tdb = createTempTestDb();
  tdb.seedUsers([{ id: USER_ID, name: "Alice", email: "alice@example.com" }]);

  const now = new Date();
  tdb.db
    .insert(chatSessions)
    .values({
      id: CHAT_ID,
      userId: USER_ID,
      appId: "demo",
      agentId: "assistente",
      title: "Chat",
      piSessionPath: `sessions/${USER_ID}/demo/assistente/${CHAT_ID}`,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
});

afterEach(() => tdb.cleanup());

const assistente: BackendAgentDefinition = {
  id: "assistente",
  name: "Assistente",
  systemPrompt: "Disegna widget.",
  createTools: () => [],
};

/** L'app di prova: dichiara `ui`, non dichiara **nessun** handler. */
function demoApp(options: { ui?: boolean } = {}) {
  return defineBackendApp({
    id: "demo",
    capabilities: {
      tablePrefix: "demo_",
      routePrefix: "/demo",
      ...(options.ui === false
        ? { ui: false as const }
        : {
            ui: {
              library: "chat" as const,
              queries: [
                {
                  name: "library",
                  route: "/demo/library",
                  description: "I libri dell'utente.",
                },
              ],
            },
          }),
    },
    agents: { assistente },
    hitlHandlers: {},
    mountRoutes: () => {},
  });
}

function toolContext(emitted: PendingAction[] = []): ToolContext {
  return {
    userId: USER_ID,
    appId: "demo",
    agentId: "assistente",
    chatId: CHAT_ID,
    turnId: "turn-1",
    emitHitlProposed: (action) => emitted.push(action),
  };
}

function proposePageTool(emitted: PendingAction[] = []) {
  const tools = createProposePageTool({
    ctx: toolContext(emitted),
    database: tdb.hitlDb,
  });
  const tool = tools.find((entry) => entry.name === PROPOSE_PAGE_TOOL);
  if (!tool) throw new Error(`tool ${PROPOSE_PAGE_TOOL} non costruito`);
  return tool;
}

/** Esegue il tool e restituisce il JSON che il modello leggerebbe. */
async function runTool(
  args: { title: string; spec: string },
  emitted: PendingAction[] = [],
): Promise<{ status: string; message?: string; createdActionIds?: string[] }> {
  const tool = proposePageTool(emitted);
  const result = (await tool.execute(
    "tc-pin",
    args,
    undefined,
    undefined,
    {} as never,
  )) as { content: Array<{ type: string; text: string }> };
  return JSON.parse(result.content[0]!.text);
}

function artifactRows() {
  return tdb.db.select().from(artifacts).all();
}

function pendingRows() {
  return tdb.db.select().from(pendingActions).all();
}

describe("tool propose_page", () => {
  test("rifiuta una spec senza Query( e dice come rimediare", async () => {
    const emitted: PendingAction[] = [];
    const out = await runTool(
      { title: "Libreria", spec: SPEC_FREDDA },
      emitted,
    );

    expect(out.status).toBe("error");
    expect(out.message).toContain("Query(");
    // Non basta «rifiutato»: il messaggio spiega il perché e la via d'uscita.
    expect(out.message).toContain("vive oltre questo turno");
    expect(out.message).toContain("Riscrivila");

    // Niente card, niente riga: il rifiuto è prima di tutto.
    expect(pendingRows()).toHaveLength(0);
    expect(artifactRows()).toHaveLength(0);
    expect(emitted).toHaveLength(0);
  });

  test("rifiuta titolo vuoto", async () => {
    const out = await runTool({ title: "   ", spec: SPEC_VIVA });
    expect(out.status).toBe("error");
    expect(pendingRows()).toHaveLength(0);
  });

  test("crea una pending_action e **non** scrive in artifacts", async () => {
    const emitted: PendingAction[] = [];
    const out = await runTool(
      { title: "Libreria", spec: SPEC_VIVA },
      emitted,
    );

    expect(out.status).toBe("pending_user_confirmation");
    expect(out.createdActionIds).toHaveLength(1);

    const rows = pendingRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actionType).toBe(PIN_PAGE_ACTION_TYPE);
    expect(rows[0]!.status).toBe("pending");
    const payload = JSON.parse(rows[0]!.payloadJson) as PinPagePayload;
    expect(payload.title).toBe("Libreria");
    expect(payload.spec).toContain("Query(");

    // La pagina non esiste finché non la conferma qualcuno.
    expect(artifactRows()).toHaveLength(0);
    // La card è stata annunciata al client.
    expect(emitted.map((a) => a.id)).toEqual([rows[0]!.id]);
  });

  test("due chiamate identiche nello stesso turno = una card", async () => {
    const first = await runTool({ title: "Libreria", spec: SPEC_VIVA });
    const second = await runTool({ title: "Libreria", spec: SPEC_VIVA });

    expect(first.createdActionIds).toHaveLength(1);
    expect(second.createdActionIds).toHaveLength(1);
    expect(second.createdActionIds![0]).toBe(first.createdActionIds![0]);
    expect(pendingRows()).toHaveLength(1);
  });
});

describe("conferma di pin_page", () => {
  async function proposeAndConfirm(): Promise<{
    actionId: string;
    confirmed: PendingAction<PinPagePayload, ArtifactDto>;
  }> {
    const out = await runTool({ title: "Libreria", spec: SPEC_VIVA });
    const actionId = out.createdActionIds![0]!;
    const app = demoApp();
    const confirmed = (await confirmAction(
      { userId: USER_ID, actionId, editedPayload: { title: "Libreria", spec: SPEC_VIVA } },
      { database: tdb.hitlDb, getApp: (appId) => (appId === app.id ? app : undefined) },
    )) as PendingAction<PinPagePayload, ArtifactDto>;
    return { actionId, confirmed };
  }

  test("l'app con ui riceve l'handler pin_page senza dichiararlo", () => {
    expect(demoApp().hitlHandlers[PIN_PAGE_ACTION_TYPE]).toBeDefined();
    // La superficie è di default: per toglierla serve `ui: false` esplicito.
    expect(demoApp({ ui: false }).hitlHandlers[PIN_PAGE_ACTION_TYPE]).toBeUndefined();
  });

  test("la conferma crea l'artefatto e restituisce la riga creata", async () => {
    const { confirmed } = await proposeAndConfirm();

    expect(confirmed.status).toBe("confirmed");
    const rows = artifactRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(USER_ID);
    expect(rows[0]!.appId).toBe("demo");
    expect(rows[0]!.scope).toBe("user");
    expect(rows[0]!.library).toBe("chat");
    expect(rows[0]!.chatId).toBe(CHAT_ID);
    expect(rows[0]!.title).toBe("Libreria");
    expect(rows[0]!.spec).toContain("Query(");

    // Il risultato salvato sulla card è l'artefatto: la ReceiptRow ha qualcosa da mostrare.
    const result = confirmed.result as ArtifactDto;
    expect(result.id).toBe(rows[0]!.id);
    expect(result.title).toBe("Libreria");
    expect(result.scope).toBe("user");
  });

  test("due conferme non creano due artefatti", async () => {
    const { actionId } = await proposeAndConfirm();

    // Seconda conferma della stessa card: replay del motore HITL, nessun nuovo INSERT.
    await confirmAction(
      {
        userId: USER_ID,
        actionId,
        editedPayload: { title: "Libreria", spec: SPEC_VIVA },
      },
      { database: tdb.hitlDb, getApp: () => demoApp() },
    );

    expect(artifactRows()).toHaveLength(1);
  });

  test("due proposte identiche confermate = una pagina sola", async () => {
    const first = await runTool({ title: "Libreria", spec: SPEC_VIVA });
    const second = await runTool({ title: "Libreria", spec: SPEC_VIVA });
    const app = demoApp();
    const getApp = (appId: string) => (appId === app.id ? app : undefined);

    // Due azioni diverse (turni diversi, stessa pagina), entrambe confermate.
    await confirmAction(
      {
        userId: USER_ID,
        actionId: first.createdActionIds![0]!,
        editedPayload: { title: "Libreria", spec: SPEC_VIVA },
      },
      { database: tdb.hitlDb, getApp },
    );
    await confirmAction(
      {
        userId: USER_ID,
        actionId: second.createdActionIds![0]!,
        editedPayload: { title: "Libreria", spec: SPEC_VIVA },
      },
      { database: tdb.hitlDb, getApp },
    );

    expect(artifactRows()).toHaveLength(1);
  });

  test("la conferma rifiuta un payload modificato senza Query(", async () => {
    const out = await runTool({ title: "Libreria", spec: SPEC_VIVA });
    const actionId = out.createdActionIds![0]!;
    const app = demoApp();

    await expect(
      confirmAction(
        {
          userId: USER_ID,
          actionId,
          editedPayload: { title: "Libreria", spec: SPEC_FREDDA },
        },
        { database: tdb.hitlDb, getApp: () => app },
      ),
    ).rejects.toThrow(/Query\(/);

    // Rifiutata prima del commit: nessuna riga, l'azione resta in attesa.
    expect(artifactRows()).toHaveLength(0);
    const row = tdb.hitlDb
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, actionId))
      .get();
    expect(row?.status).toBe("pending");
  });
});

describe("turno dell'agente", () => {
  test("propose_page c'è se l'app dichiara ui, e non c'è altrimenti", async () => {
    const host = new PiSessionHost({
      dataDir: tdb.dataDir,
      // Nessuna sessione vera: la superficie dei tool è ciò che si vuole osservare.
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames }),
    });

    try {
      const conUi = await host.openSession({
        userId: USER_ID,
        appId: "demo",
        agent: assistente,
        chatId: CHAT_ID,
        ui: { preset: "minimal" },
      });
      try {
        expect(conUi.session.getActiveToolNames()).toContain(PROPOSE_PAGE_TOOL);
      } finally {
        conUi.release();
      }

      const senzaUi = await host.openSession({
        userId: USER_ID,
        appId: "demo",
        agent: assistente,
        chatId: CHAT_ID,
      });
      try {
        expect(senzaUi.session.getActiveToolNames()).not.toContain(PROPOSE_PAGE_TOOL);
      } finally {
        senzaUi.release();
      }

      // La diagnostica racconta la stessa superficie del turno.
      expect(host.inspectAgentPolicy(assistente, { ui: true }).coreToolNames).toContain(
        PROPOSE_PAGE_TOOL,
      );
      expect(host.inspectAgentPolicy(assistente).coreToolNames).not.toContain(
        PROPOSE_PAGE_TOOL,
      );
    } finally {
      host.disposeAll();
    }
  });
});

describe("la spec proposta parsa", () => {
  const schemaPath = path.resolve(
    import.meta.dir,
    "..",
    "..",
    "..",
    "..",
    "..",
    "shared",
    "src",
    "openui",
    "chat.json-schema.json",
  );

  test("contro shared/src/openui/chat.json-schema.json", () => {
    const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8")) as unknown;
    const parser = createParser(schema as never);
    const esito = parser.parse(SPEC_VIVA);

    expect(esito.root).toBeTruthy();
    expect((esito.meta?.errors ?? []).map((e) => String(e.message))).toEqual([]);
  });
});

describe("findFrozenNumbers: i numeri scritti dentro una pagina", () => {
  test("vede una metrica con un valore letterale", () => {
    const spec = [
      'stats = Query("stats", {})',
      'k1 = OverviewCardItem("a", IconText(Icon("book", "text"), "success", "m", "Letti"), MetricIndicatorInline("9", "volumi"))',
    ].join("\n");
    expect(findFrozenNumbers(spec).length).toBe(1);
  });

  test("vede un grafico con le serie inline", () => {
    const spec = ['Chart = BarChart(["2025"], [Series("Letti", [3, 6])])'].join("\n");
    expect(findFrozenNumbers(spec).length).toBe(1);
  });

  test("accetta il valore interpolato dalla sorgente", () => {
    const spec = [
      'stats = Query("stats", {})',
      'k1 = OverviewCardItem("a", IconText(Icon("book", "text"), "success", "m", "Letti"), MetricIndicatorInline("" + stats.read, "volumi"))',
      'chart = BarChart(["2025"], [Series("Letti", stats.byYear)])',
    ].join("\n");
    expect(findFrozenNumbers(spec)).toEqual([]);
  });

  test("accetta i numeri che non sono dati (anni, altezze)", () => {
    const spec = ['h = CardHeader("Letture 2026", "9 volumi")', 'c = BarChart(["2025", "2026"], [Series("x", stats.v)], "grouped", "Anno")'].join("\n");
    expect(findFrozenNumbers(spec)).toEqual([]);
  });
});
