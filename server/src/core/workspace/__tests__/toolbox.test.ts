import { afterEach, describe, expect, test } from "bun:test";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { PiSessionHost } from "../../pi/sessionHost";
import { getBackendApp } from "../../registry";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function hostWithSandbox(tdb: TempTestDb) {
  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    llmProvider: "opencode-go",
    llmModel: "deepseek-v4.1-flash",
    // Il sandbox è configurato, ma non viene contattato: qui interessa solo quali tool
    // vengono costruiti e messi nell'allowlist.
    sandboxConfig: {
      url: "http://sandbox",
      token: "t",
      mode: "agent",
      bashEnabled: true,
    },
  });
  cleanups.push(() => host.disposeAll());
  return host;
}

async function activeTools(appId: string, agentId: string) {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);

  const app = getBackendApp(appId)!;
  const agent = app.agents[agentId];
  const host = hostWithSandbox(tdb);

  const acquired = await host.openSession({
    userId: "user-a",
    appId,
    agent,
    chatId: `chat-${agentId}`,
  });
  try {
    return acquired.session.getActiveToolNames();
  } finally {
    acquired.release();
  }
}

describe("toolbox: file sì, comandi no", () => {
  test("il Libraio legge e scrive ma non ha bash", async () => {
    const tools = await activeTools("books", "librarian");
    expect(tools).toContain("read");
    expect(tools).toContain("write");
    expect(tools).not.toContain("bash");
  });

  test("il Coach neanche", async () => {
    const tools = await activeTools("fitness", "gym-coach");
    expect(tools).toContain("write");
    expect(tools).not.toContain("bash");
  });

  test("il File editor ha tutti e tre", async () => {
    const tools = await activeTools("files", "file-editor");
    expect(tools).toContain("read");
    expect(tools).toContain("write");
    expect(tools).toContain("bash");
  });
});
