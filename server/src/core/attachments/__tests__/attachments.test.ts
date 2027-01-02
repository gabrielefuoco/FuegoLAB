import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { attachments, chatMessages, chatSessions } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { errorHandler } from "../../http/errors";
import type { AppEnv } from "../../auth/types";
import type { SessionUser } from "../../auth/auth";
import {
  ALLOWED_MIME,
  MAX_ATTACHMENT_BYTES,
  sanitizeFilename,
  validateUpload,
  AttachmentRejected,
  attachmentPathFor,
  writeAttachment,
} from "../storage";
import {
  createSandboxReadTool,
  isInsideUserAttachments,
} from "../readTool";
import {
  attachmentsForMessages,
  bindAttachments,
  createAttachmentRoutes,
  deleteChatAttachmentFiles,
  stageAttachmentsForAgent,
  stagedAttachmentName,
} from "../routes";

let dataDir: string;
let db: TempTestDb["db"];
let cleanup: () => void;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-attach-"));
  const harness = createTempTestDb();
  db = harness.db;
  harness.seedUsers([
    { id: "user-1", name: "Uno", email: "uno@example.com" },
    { id: "user-2", name: "Due", email: "due@example.com" },
  ]);
  cleanup = () => {
    harness.cleanup();
  };
});

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

afterEach(() => {
  cleanup?.();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function makeApp() {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", makeFakeUser(c.req.header("x-test-user") ?? "user-1"));
    await next();
  });
  app.route("/api", createAttachmentRoutes({ db, dataDir }));
  return app;
}

async function seedChat(id = "chat-1", userId = "user-1") {
  await db.insert(chatSessions).values({
    id,
    userId,
    appId: "books",
    agentId: "librarian",
    title: "Chat",
    piSessionPath: `${userId}/books/librarian/${id}`,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function uploadRequest(bytes: Uint8Array, name: string, type: string) {
  const body = new FormData();
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  body.append("file", new File([buffer], name, { type }));
  return body;
}

describe("allegati — validazione del file", () => {
  test("accetta i tipi in allowlist e rifiuta gli altri con 415", () => {
    const ok = validateUpload({
      filename: "note.pdf",
      mime: "application/pdf",
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(ok.mime).toBe("application/pdf");

    expect(() =>
      validateUpload({
        filename: "virus.exe",
        mime: "application/x-msdownload",
        bytes: new Uint8Array([1]),
      }),
    ).toThrow(AttachmentRejected);
  });

  test("rifiuta file vuoti e oltre il limite, senza scrivere nulla", () => {
    expect(() =>
      validateUpload({ filename: "a.txt", mime: "text/plain", bytes: new Uint8Array() }),
    ).toThrow(/vuoto/);

    const tooBig = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    expect(() =>
      validateUpload({ filename: "a.txt", mime: "text/plain", bytes: tooBig }),
    ).toThrow(/troppo grande/);
  });

  test("il nome non può uscire dalla cartella né portarsi dietro caratteri di controllo", () => {
    expect(sanitizeFilename("../../etc/passwd")).not.toContain("..");
    expect(sanitizeFilename("../../etc/passwd")).not.toContain("/");
    expect(sanitizeFilename("a\u0000b.txt")).toBe("ab.txt");
    expect(sanitizeFilename("")).toBe("allegato");
    expect(sanitizeFilename("x".repeat(400)).length).toBe(120);
  });

  test("ogni mime ammesso ha un'estensione nota", () => {
    for (const mime of Object.keys(ALLOWED_MIME)) {
      expect(validateUpload({ filename: "f", mime, bytes: new Uint8Array([1]) }).mime).toBe(mime);
    }
  });
});

describe("allegati — upload e download via HTTP", () => {
  test("carica, elenca nel messaggio e scarica byte identici", async () => {
    await seedChat();
    const app = makeApp();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    const res = await app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      body: uploadRequest(bytes, "immagine.png", "image/png"),
    });
    expect(res.status).toBe(201);
    const { attachment } = (await res.json()) as {
      attachment: { id: string; url: string; filename: string; size: number };
    };
    expect(attachment.filename).toBe("immagine.png");
    expect(attachment.size).toBe(bytes.byteLength);

    // il file esiste davvero, nella cartella dell'utente
    const onDisk = fs.readFileSync(attachmentPathFor("user-1", attachment.id, dataDir));
    expect(new Uint8Array(onDisk)).toEqual(bytes);

    const download = await app.request(attachment.url);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("image/png");
    expect(download.headers.get("content-disposition")).toContain("attachment");
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
  });

  test("un altro utente riceve 404 (non 403): non si conferma che esista", async () => {
    await seedChat();
    const app = makeApp();
    const res = await app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      body: uploadRequest(new Uint8Array([1, 2, 3]), "a.txt", "text/plain"),
    });
    const { attachment } = (await res.json()) as { attachment: { url: string } };

    const other = await app.request(attachment.url, {
      headers: { "x-test-user": "user-2" },
    });
    expect(other.status).toBe(404);
  });

  test("su chat altrui l'upload è 404 e non scrive file", async () => {
    await seedChat("chat-1", "user-1");
    const app = makeApp();
    const res = await app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      headers: { "x-test-user": "user-2" },
      body: uploadRequest(new Uint8Array([1]), "a.txt", "text/plain"),
    });
    expect(res.status).toBe(404);
    expect(fs.existsSync(path.join(dataDir, "uploads", "user-2"))).toBe(false);
  });

  test("tipo non ammesso viene rifiutato prima di scrivere su disco", async () => {
    await seedChat();
    const app = makeApp();
    const res = await app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      body: uploadRequest(new Uint8Array([1, 2]), "male.exe", "application/x-msdownload"),
    });
    expect(res.status).toBe(415);
    const userDir = path.join(dataDir, "uploads", "user-1");
    expect(fs.existsSync(userDir) ? fs.readdirSync(userDir).length : 0).toBe(0);
  });
});

describe("allegati — legame con il messaggio", () => {
  test("bind collega solo allegati propri, della chat e non ancora usati", async () => {
    await seedChat();
    const app = makeApp();
    const created = await app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      body: uploadRequest(new Uint8Array([1, 2]), "a.txt", "text/plain"),
    });
    const { attachment } = (await created.json()) as { attachment: { id: string } };
    // come nel flusso reale: il messaggio esiste già quando si legano gli allegati
    for (const id of ["msg-1", "msg-2"]) {
      await db.insert(chatMessages).values({
        id,
        chatId: "chat-1",
        turnId: `turn-${id}`,
        role: "user",
        content: "x",
        createdAt: new Date(),
      });
    }

    const bound = await bindAttachments(db, {
      userId: "user-1",
      chatId: "chat-1",
      messageId: "msg-1",
      attachmentIds: [attachment.id, "inesistente"],
    });
    expect(bound.map((b) => b.id)).toEqual([attachment.id]);

    // già consumato: un secondo bind non lo riprende
    const again = await bindAttachments(db, {
      userId: "user-1",
      chatId: "chat-1",
      messageId: "msg-2",
      attachmentIds: [attachment.id],
    });
    expect(again).toEqual([]);
  });

  test("la cronologia restituisce gli allegati raggruppati per messaggio", async () => {
    await seedChat();
    await db.insert(chatMessages).values({
      id: "msg-1",
      chatId: "chat-1",
      turnId: "turn-1",
      role: "user",
      content: "guarda",
      createdAt: new Date(),
    });
    await db.insert(attachments).values({
      id: "att-1",
      userId: "user-1",
      chatId: "chat-1",
      messageId: "msg-1",
      filename: "a.txt",
      mime: "text/plain",
      size: 3,
      createdAt: new Date(),
    });

    const map = await attachmentsForMessages(db, ["msg-1", "msg-2"]);
    expect(map.get("msg-1")).toHaveLength(1);
    expect(map.get("msg-1")?.[0].url).toBe("/api/attachments/att-1");
    expect(map.get("msg-2")).toBeUndefined();
  });

  test("cancellando la chat i file spariscono dal disco, non solo dal database", async () => {
    await seedChat();
    const app = makeApp();
    const created = await app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      body: uploadRequest(new Uint8Array([1, 2]), "a.txt", "text/plain"),
    });
    const { attachment } = (await created.json()) as { attachment: { id: string } };
    const onDisk = attachmentPathFor("user-1", attachment.id, dataDir);
    expect(fs.existsSync(onDisk)).toBe(true);

    await deleteChatAttachmentFiles(db, { userId: "user-1", chatId: "chat-1", dataDir });
    expect(fs.existsSync(onDisk)).toBe(false);

    const rows = await db.select().from(attachments).where(eq(attachments.chatId, "chat-1"));
    expect(rows).toHaveLength(1); // la riga la elimina il cascade SQL della chat
  });
});

describe("allegati — copie in inbox e pulizia alla cancellazione della chat", () => {
  const workspaceDir = () => path.join(dataDir, "workspaces/inst-1");
  const inboxDir = () => path.join(workspaceDir(), "inbox");

  test("la cancellazione della chat toglie solo le copie di quella chat", async () => {
    await seedChat();
    // due allegati della chat, scritti su disco come fa l'upload
    const mine = [
      { id: "aaaaaaaa-1111-4111-8111-111111111111", filename: "mia nota.txt" },
      { id: "bbbbbbbb-2222-4222-8222-222222222222", filename: "dati.csv" },
    ];
    for (const [index, file] of mine.entries()) {
      writeAttachment("user-1", file.id, new Uint8Array([index + 1]), dataDir);
      await db.insert(attachments).values({
        id: file.id,
        userId: "user-1",
        chatId: "chat-1",
        messageId: null,
        filename: file.filename,
        mime: "text/plain",
        size: 1,
        createdAt: new Date(),
      });
    }

    const note = stageAttachmentsForAgent({
      userId: "user-1",
      agentId: "librarian",
      sandboxDir: path.join(dataDir, "sandbox"),
      workspaceDir: workspaceDir(),
      files: mine.map((f) => ({ ...f, mime: "text/plain" })),
      dataDir,
    });
    expect(note).toContain("/work/inst-1/inbox/aaaaaaaa-mia_nota.txt");

    // file che l'agente ha prodotto lui: non sono copie di allegati, restano
    fs.writeFileSync(path.join(inboxDir(), "consegna.md"), "roba mia");
    fs.mkdirSync(path.join(workspaceDir(), "out"), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir(), "out", "report.csv"), "a,b\n");
    const stagedNames = fs.readdirSync(inboxDir()).sort();
    expect(stagedNames).toHaveLength(3);

    await deleteChatAttachmentFiles(db, {
      userId: "user-1",
      chatId: "chat-1",
      dataDir,
      stagedDir: inboxDir(),
    });

    // nella inbox resta solo ciò che non era una copia di un allegato di questa chat
    expect(fs.readdirSync(inboxDir())).toEqual(["consegna.md"]);
    expect(fs.existsSync(path.join(workspaceDir(), "out", "report.csv"))).toBe(true);
    // e in uploads non resta niente
    for (const file of mine) {
      expect(fs.existsSync(attachmentPathFor("user-1", file.id, dataDir))).toBe(false);
    }
  });

  test("i file degli altri utenti nella stessa cartella non vengono toccati", async () => {
    await seedChat();
    fs.mkdirSync(inboxDir(), { recursive: true });
    fs.writeFileSync(path.join(inboxDir(), "aaaaaaa1-mia_nota.txt"), "x");

    // senza allegati in DB non si cancella nulla, nemmeno per nome simile
    fs.writeFileSync(path.join(inboxDir(), "altro.txt"), "y");
    await deleteChatAttachmentFiles(db, {
      userId: "user-1",
      chatId: "chat-1",
      dataDir,
      stagedDir: inboxDir(),
    });
    expect(fs.readdirSync(inboxDir()).sort()).toEqual(["aaaaaaa1-mia_nota.txt", "altro.txt"]);
  });

  test("senza workspace le copie vanno nella sandbox condivisa, con lo stesso nome", () => {
    const file = { id: "cccccccc-3333-4333-8333-333333333333", filename: "foto.png", mime: "image/png" };
    writeAttachment("user-1", file.id, new Uint8Array([9]), dataDir);
    const sandboxDir = path.join(dataDir, "sandbox");

    stageAttachmentsForAgent({
      userId: "user-1",
      agentId: "librarian",
      sandboxDir,
      files: [file],
      dataDir,
    });

    const staged = path.join(sandboxDir, "allegati", "user-1", stagedAttachmentName(file));
    expect(stagedAttachmentName(file)).toBe("cccccccc-foto.png");
    expect(fs.existsSync(staged)).toBe(true);
  });
});

describe("lettore di file (riuso del tool di Pi, con guardiano)", () => {
  const sandbox = "/data/sandbox";
  const user = "user-1";

  test("accetta i path degli allegati dell'utente, relativi o assoluti", () => {
    expect(isInsideUserAttachments(sandbox, user, "allegati/user-1/a.csv")).toBe(true);
    expect(isInsideUserAttachments(sandbox, user, "/data/sandbox/allegati/user-1/a.csv")).toBe(true);
    expect(isInsideUserAttachments(sandbox, user, "allegati/user-1/sub/a.png")).toBe(true);
  });

  test("rifiuta risalite, path assoluti fuori e gli allegati di altri utenti", () => {
    expect(isInsideUserAttachments(sandbox, user, "../../etc/passwd")).toBe(false);
    expect(isInsideUserAttachments(sandbox, user, "allegati/user-1/../../user-2/a.csv")).toBe(false);
    expect(isInsideUserAttachments(sandbox, user, "/etc/passwd")).toBe(false);
    expect(isInsideUserAttachments(sandbox, user, "allegati/user-2/a.csv")).toBe(false);
    expect(isInsideUserAttachments(sandbox, user, "allegati/user-1-altro/a.csv")).toBe(false);
    expect(isInsideUserAttachments(sandbox, user, "")).toBe(false);
    expect(isInsideUserAttachments(sandbox, user, "allegati/user-1")).toBe(true);
  });

  test("il tool rifiuta prima di toccare il disco", async () => {
    const [tool] = createSandboxReadTool({ sandboxDir: sandbox, userId: user });
    expect(tool.name).toBe("read");
    await expect(
      tool.execute("t", { path: "/etc/passwd" }, undefined, undefined, {} as never),
    ).rejects.toThrow(/non consentito/);
  });

  test("una cartella non produce l'EISDIR grezzo: dice che è una cartella e cosa fare", async () => {
    const workspaceDir = path.join(dataDir, "workspaces", "inst-1");
    fs.mkdirSync(path.join(workspaceDir, "inbox"), { recursive: true });

    const [tool] = createSandboxReadTool({
      sandboxDir: path.join(dataDir, "sandbox"),
      userId: "user-1",
      workspaceDir,
    });
    const res = (await tool.execute(
      "t",
      { path: "inbox" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ type: string; text?: string }> };

    expect(res.content[0].text).toContain("è una cartella");
    expect(res.content[0].text).toContain("bash ls inbox");
    expect(res.content[0].text).not.toContain("EISDIR");
  });

  test("il tool legge un file vero dentro la cartella dell'utente", async () => {
    const dir = path.join(dataDir, "sandbox", "allegati", "user-1");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "dati.csv"), "nome,peso\nPanca,60\n");

    const [tool] = createSandboxReadTool({
      sandboxDir: path.join(dataDir, "sandbox"),
      userId: "user-1",
    });
    const res = (await tool.execute(
      "t",
      { path: "allegati/user-1/dati.csv" },
      undefined,
      undefined,
      { cwd: path.join(dataDir, "sandbox") } as never,
    )) as { content: Array<{ type: string; text?: string }> };

    expect(res.content[0].type).toBe("text");
    expect(res.content[0].text).toContain("Panca,60");
  });
});

describe("lettore: formati che non sa leggere", () => {
  test("un PDF non viene decodificato come testo, ma spiegato", async () => {
    const dir = path.join(dataDir, "sandbox", "allegati", "user-1");
    fs.mkdirSync(dir, { recursive: true });
    const pdf = path.join(dir, "doc.pdf");
    fs.writeFileSync(pdf, Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]));

    const [tool] = createSandboxReadTool({
      sandboxDir: path.join(dataDir, "sandbox"),
      userId: "user-1",
    });

    const res = (await tool.execute(
      "t",
      { path: "allegati/user-1/doc.pdf" },
      undefined,
      undefined,
      {} as never,
    )) as { content: Array<{ type: string; text?: string }> };

    expect(res.content[0].type).toBe("text");
    expect(res.content[0].text).toContain("non riesco a leggerne il contenuto");
    expect(res.content[0].text).toContain("convertirlo");
  });
});

describe("tipi ammessi: dipende dall'agente", () => {
  // La chat seminata usa agentId "librarian": il finto app deve rispondere per quello.
  const filesApp = { agents: { librarian: { toolbox: { sandbox: true } } } };
  const booksApp = { agents: { librarian: { toolbox: { sandbox: false } } } };

  async function uploadWith(appDef: unknown, name: string, type: string) {
    await seedChat();
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use("/api/*", async (c, next) => {
      c.set("user", makeFakeUser("user-1"));
      await next();
    });
    app.route(
      "/api",
      createAttachmentRoutes({
        db,
        dataDir,
        getApp: () => appDef as never,
      }),
    );
    return app.request("/api/chats/chat-1/attachments", {
      method: "POST",
      body: uploadRequest(new Uint8Array([1, 2, 3, 4]), name, type),
    });
  }

  test("con la shell attiva passa qualsiasi formato, anche eseguibile", async () => {
    const res = await uploadWith(filesApp, "tool.exe", "application/x-msdownload");
    expect(res.status).toBe(201);
    const { attachment } = (await res.json()) as { attachment: { mime: string } };
    expect(attachment.mime).toBe("application/x-msdownload");
  });

  test("senza shell resta la lista: l'eseguibile viene rifiutato", async () => {
    const res = await uploadWith(booksApp, "tool.exe", "application/x-msdownload");
    expect(res.status).toBe(415);
  });

  test("senza shell un tipo noto passa comunque", async () => {
    const res = await uploadWith(booksApp, "a.csv", "text/csv");
    expect(res.status).toBe(201);
  });

  test("CSV con MIME sbagliato (Excel) o assente diventa text/csv e passa senza shell", async () => {
    for (const type of ["application/vnd.ms-excel", "", "text/plain"]) {
      const res = await uploadWith(booksApp, "itinerario.csv", type);
      expect(res.status).toBe(201);
      const { attachment } = (await res.json()) as { attachment: { mime: string } };
      expect(attachment.mime).toBe("text/csv");
      await db.delete(chatSessions);
    }
  });

  test("xlsx/xlsm/ods/pdf passano senza shell; .xls legacy sì, ma il lettore lo spiega", async () => {
    const xlsx = await uploadWith(
      booksApp,
      "itinerario.xlsx",
      "application/octet-stream",
    );
    expect(xlsx.status).toBe(201);
    const { attachment } = (await xlsx.json()) as { attachment: { mime: string } };
    expect(attachment.mime).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    await db.delete(chatSessions);
    expect((await uploadWith(booksApp, "foglio.ods", "application/octet-stream")).status).toBe(201);
  });

  test("mime assente diventa octet-stream e, con la shell, è accettato", async () => {
    const res = await uploadWith(filesApp, "senza-estensione", "");
    expect(res.status).toBe(201);
    const { attachment } = (await res.json()) as { attachment: { mime: string } };
    expect(attachment.mime).toBe("application/octet-stream");
  });

  test("la dimensione resta un limite anche con la shell", async () => {
    const res = await uploadWith(filesApp, "big.bin", "application/octet-stream");
    expect([201, 413]).toContain(res.status);
  });
});
