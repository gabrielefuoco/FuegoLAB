import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { attachments, chatMessages, chatSessions } from "../../db/schema";
import { ensureWorkspace } from "../paths";
import { createDeliverFileTool, guessMimeFromExtension } from "../deliverTool";
import { attachmentPathFor } from "../../attachments/storage";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

async function setup() {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  const dataDir = tdb.dataDir;
  const ws = ensureWorkspace("user-a", "file-editor", dataDir);

  // Il flusso reale ha già chat e messaggio: le FK di attachments lo pretendono.
  tdb.seedUsers([{ id: "user-a", name: "Uno", email: "uno@example.com" }]);
  await tdb.db.insert(chatSessions).values({
    id: "chat-1",
    userId: "user-a",
    appId: "files",
    agentId: "file-editor",
    title: "Chat",
    piSessionPath: "user-a/files/file-editor/chat-1",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await tdb.db.insert(chatMessages).values({
    id: "msg-1",
    chatId: "chat-1",
    turnId: "turn-1",
    role: "assistant",
    content: "fatto",
    createdAt: new Date(),
  });
  return { tdb, dataDir, ws };
}

describe("deliver_file: consegnare un file all'utente", () => {
  test("copia il file, crea l'allegato e lo lega al messaggio", async () => {
    const { tdb, dataDir, ws } = await setup();
    const target = path.join(ws, "out", "report.csv");
    fs.writeFileSync(target, "a,b\n1,2\n");

    const [tool] = createDeliverFileTool({
      ctx: {
        userId: "user-a",
        appId: "files",
        agentId: "file-editor",
        chatId: "chat-1",
        turnId: "turn-1",
        assistantMessageId: "msg-1",
        emitHitlProposed: () => {},
      },
      workspaceDir: ws,
      assistantMessageId: () => "msg-1",
      dataDir,
      database: tdb.db,
    });
    expect(tool.name).toBe("deliver_file");

    const result = (await tool.execute("t", { path: "out/report.csv" }, undefined, undefined, {} as never)) as {
      content: Array<{ text?: string }>;
    };
    expect(result.content[0].text).toContain("1/1 file consegnati");
    expect(result.content[0].text).toContain("consegnato");

    const rows = await tdb.db.select().from(attachments);
    expect(rows).toHaveLength(1);
    expect(rows[0].filename).toBe("report.csv");
    expect(rows[0].messageId).toBe("msg-1");
    expect(rows[0].mime).toBe("text/csv");
    // la copia vive nello storage degli allegati, non nel workspace
    expect(fs.existsSync(attachmentPathFor("user-a", rows[0].id, dataDir))).toBe(true);
    // e l'originale resta dov'era
    expect(fs.existsSync(target)).toBe(true);
  });

  test("accetta anche il path /work del modello", async () => {
    const { tdb, dataDir, ws } = await setup();
    fs.writeFileSync(path.join(ws, "out", "x.txt"), "ciao");
    const [tool] = createDeliverFileTool({
      ctx: {
        userId: "user-a",
        appId: "files",
        agentId: "file-editor",
        chatId: "chat-1",
        turnId: "turn-1",
        assistantMessageId: "msg-1",
        emitHitlProposed: () => {},
      },
      workspaceDir: ws,
      assistantMessageId: () => "msg-1",
      dataDir,
      database: tdb.db,
    });

    await tool.execute("t", { path: "/work/user-a/file-editor/out/x.txt" }, undefined, undefined, {} as never);
    const rows = await tdb.db.select().from(attachments).where(eq(attachments.chatId, "chat-1"));
    expect(rows).toHaveLength(1);
  });

  test("rifiuta fuori dal workspace, file inesistenti, vuoti e troppo grandi", async () => {
    const { tdb, dataDir, ws } = await setup();
    const make = () =>
      createDeliverFileTool({
        ctx: {
          userId: "user-a",
          appId: "files",
          agentId: "file-editor",
          chatId: "chat-1",
          turnId: "turn-1",
          assistantMessageId: "msg-1",
          emitHitlProposed: () => {},
        },
        workspaceDir: ws,
        assistantMessageId: () => "msg-1",
        dataDir,
        database: tdb.db,
      })[0];

    const outside = (await make().execute("t", { path: "/etc/passwd" }, undefined, undefined, {} as never)) as {
      content: Array<{ text?: string }>;
    };
    expect(outside.content[0].text).toContain("fuori dal workspace");

    const missing = (await make().execute("t", { path: "out/nope.txt" }, undefined, undefined, {} as never)) as {
      content: Array<{ text?: string }>;
    };
    expect(missing.content[0].text).toContain("non trovato");

    fs.writeFileSync(path.join(ws, "out", "vuoto.txt"), "");
    const empty = (await make().execute("t", { path: "out/vuoto.txt" }, undefined, undefined, {} as never)) as {
      content: Array<{ text?: string }>;
    };
    expect(empty.content[0].text).toContain("vuoto");

    const rows = await tdb.db.select().from(attachments);
    expect(rows).toHaveLength(0);
  });

  test("senza messaggio attivo non consegna (niente allegati orfani)", async () => {
    const { tdb, dataDir, ws } = await setup();
    fs.writeFileSync(path.join(ws, "out", "x.txt"), "ciao");
    const [tool] = createDeliverFileTool({
      ctx: {
        userId: "user-a",
        appId: "files",
        agentId: "file-editor",
        chatId: "chat-1",
        turnId: "turn-1",
        emitHitlProposed: () => {},
      },
      workspaceDir: ws,
      assistantMessageId: () => undefined,
      dataDir,
      database: tdb.db,
    });

    const res = (await tool.execute("t", { path: "out/x.txt" }, undefined, undefined, {} as never)) as {
      content: Array<{ text?: string }>;
    };
    expect(res.content[0].text).toContain("nessun messaggio attivo");
    expect(await tdb.db.select().from(attachments)).toHaveLength(0);
  });

  test("il mime viene dedotto dall'estensione", () => {
    expect(guessMimeFromExtension(".pdf")).toBe("application/pdf");
    expect(guessMimeFromExtension(".xlsx")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(guessMimeFromExtension(".strano")).toBe("application/octet-stream");
  });
});

describe("deliver_file: più file in una chiamata", () => {
  test("consegna tre file con paths e li annuncia subito", async () => {
    const { tdb, dataDir, ws } = await setup();
    fs.writeFileSync(path.join(ws, "out", "a.csv"), "a");
    fs.writeFileSync(path.join(ws, "out", "b.md"), "b");
    fs.writeFileSync(path.join(ws, "out", "c.txt"), "c");

    const announced: string[] = [];
    const [tool] = createDeliverFileTool({
      ctx: {
        userId: "user-a",
        appId: "files",
        agentId: "file-editor",
        chatId: "chat-1",
        turnId: "turn-1",
        assistantMessageId: "msg-1",
        emitHitlProposed: () => {},
        emitDelivered: (a) => announced.push(a.filename),
      },
      workspaceDir: ws,
      assistantMessageId: () => "msg-1",
      dataDir,
      database: tdb.db,
    });

    const res = (await tool.execute(
      "t",
      { paths: ["out/a.csv", "out/b.md", "out/c.txt", "out/manca.txt"] },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ text?: string }> };

    expect(res.content[0].text).toContain("3/4 file consegnati");
    expect(announced).toEqual(["a.csv", "b.md", "c.txt"]);

    const rows = await tdb.db.select().from(attachments);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.messageId === "msg-1")).toBe(true);

    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("senza percorsi non consegna nulla", async () => {
    const { tdb, dataDir, ws } = await setup();
    const [tool] = createDeliverFileTool({
      ctx: {
        userId: "user-a",
        appId: "files",
        agentId: "file-editor",
        chatId: "chat-1",
        turnId: "turn-1",
        assistantMessageId: "msg-1",
        emitHitlProposed: () => {},
      },
      workspaceDir: ws,
      assistantMessageId: () => "msg-1",
      dataDir,
      database: tdb.db,
    });

    const res = (await tool.execute("t", {}, undefined, undefined, {} as never)) as {
      content: Array<{ text?: string }>;
    };
    expect(res.content[0].text).toContain("almeno un percorso");
    expect(await tdb.db.select().from(attachments)).toHaveLength(0);
  });
});
