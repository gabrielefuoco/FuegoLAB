import { describe, expect, test } from "bun:test";
import { defineBackendApp } from "../../registry/defineBackendApp";
import type { BackendAppDefinition } from "../../registry/types";
import { createPluginTicker, startPluginTicks } from "../pluginTicks";

/**
 * Il battito dei plugin (ticket 229): il Core chiama il `tick` dichiarato da un'app ogni
 * `intervalMs` dal suo timer unico; un giro per app alla volta; un errore non ferma gli
 * altri né il giro dopo; il primo giro parte subito.
 */

function app(
  id: string,
  tick?: BackendAppDefinition["tick"],
): BackendAppDefinition {
  return {
    id,
    agents: {},
    hitlHandlers: {},
    mountRoutes: () => {},
    ...(tick ? { tick } : {}),
  };
}

describe("battito dei plugin", () => {
  test("esegue i battiti scaduti secondo l'intervallo, con l'orologio iniettato", async () => {
    let clock = Date.parse("2026-12-23T10:00:00.000Z");
    const ran: string[] = [];
    const apps = [
      app("a", {
        intervalMs: 1000,
        run: ({ now }) => {
          ran.push(`a@${now.toISOString()}`);
        },
      }),
      app("b"),
    ];
    const ticker = createPluginTicker({
      apps: () => apps,
      now: () => new Date(clock),
    });

    // Primo giro: parte subito.
    expect(await ticker.tick()).toBe(1);
    expect(ran).toHaveLength(1);

    // Stesso intervallo: niente.
    clock += 500;
    expect(await ticker.tick()).toBe(0);

    // Intervallo intero: di nuovo.
    clock += 500;
    expect(await ticker.tick()).toBe(1);
    expect(ran).toHaveLength(2);
    expect(ran[1]).toBe("a@2026-12-23T10:00:01.000Z");
  });

  test("un battito che lancia non ferma gli altri né il giro dopo, e si logga", async () => {
    let clock = Date.parse("2026-12-23T10:00:00.000Z");
    const logs: string[] = [];
    let calls = 0;
    let good = 0;
    const apps = [
      app("rotto", {
        intervalMs: 1000,
        run: () => {
          calls += 1;
          throw new Error("boom");
        },
      }),
      app("buono", {
        intervalMs: 1000,
        run: () => {
          good += 1;
        },
      }),
    ];
    const ticker = createPluginTicker({
      apps: () => apps,
      now: () => new Date(clock),
      log: (message) => logs.push(message),
    });

    expect(await ticker.tick()).toBe(2);
    expect(good).toBe(1);
    expect(logs.some((line) => line.includes("[tick:rotto] battito fallito: boom"))).toBe(
      true,
    );

    clock += 1000;
    expect(await ticker.tick()).toBe(2);
    expect(calls).toBe(2);
    expect(good).toBe(2);
  });

  test("niente giri sovrapposti: un battito lento non riparte finché è in corso", async () => {
    let clock = Date.parse("2026-12-23T10:00:00.000Z");
    let started = 0;
    let release: (() => void) | null = null;
    const apps = [
      app("lento", {
        intervalMs: 1000,
        run: () =>
          new Promise<void>((resolve) => {
            started += 1;
            release = resolve;
          }),
      }),
    ];
    const ticker = createPluginTicker({
      apps: () => apps,
      now: () => new Date(clock),
    });

    const first = ticker.tick();
    expect(started).toBe(1);
    clock += 5000;
    // In corso: il secondo giro non lo rilancia e non conta come eseguito.
    expect(await ticker.tick()).toBe(0);
    expect(started).toBe(1);

    release!();
    await first;
    // Finito: il giro dopo lo fa ripartire.
    const again = ticker.tick();
    expect(started).toBe(2);
    release!();
    await again;
  });

  test("il timer si ferma con stop() e dopo non esegue più battiti", async () => {
    let runs = 0;
    const handle = startPluginTicks(
      {
        apps: () => [
          app("a", {
            intervalMs: 1000,
            run: () => {
              runs += 1;
            },
          }),
        ],
      },
      { pumpMs: 10 },
    );
    expect(await handle.tick()).toBe(1);
    handle.stop();
    expect(await handle.tick()).toBe(0);
    expect(runs).toBe(1);
  });
});

describe("defineBackendApp: il battito dichiarato", () => {
  test("accetta intervallo ≥ 1 s e run funzione, rifiuta il resto", () => {
    const base = {
      id: "tickapp",
      capabilities: { tablePrefix: "tickapp_", routePrefix: "/tickapp" },
      agents: {
        agente: { id: "agente", name: "A", systemPrompt: "prova", createTools: () => [] },
      },
    };
    const ok = defineBackendApp({ ...base, tick: { intervalMs: 5000, run: () => {} } });
    expect(ok.tick?.intervalMs).toBe(5000);
    expect(() =>
      defineBackendApp({ ...base, tick: { intervalMs: 10, run: () => {} } }),
    ).toThrow(/intervalMs/);
    expect(() =>
      defineBackendApp({ ...base, tick: { intervalMs: 5000, run: null as never } }),
    ).toThrow(/run/);
  });
});

describe("battito → evento all'agente (ticket 229/235)", () => {
  test("il battito riceve raiseAgentEvent legato all'app", async () => {
    const seen: Array<{ appId: string; agentId: string; eventKey: string }> = [];
    const handle = startPluginTicks(
      {
        apps: () => [
          app("fitness", {
            intervalMs: 1000,
            run: ({ raiseAgentEvent }) => {
              raiseAgentEvent({
                agentId: "gym-coach",
                instanceId: "inst-1",
                text: "fatto",
                eventKey: "k-1",
              });
            },
          }),
        ],
        raiseAgentEvent: (appId, input) => {
          seen.push({
            appId,
            agentId: input.agentId,
            eventKey: input.eventKey,
          });
          return { ok: true, chatId: "chat-1", queued: false };
        },
      },
      { pumpMs: 10 },
    );
    expect(await handle.tick()).toBe(1);
    handle.stop();
    expect(seen[0]).toEqual({
      appId: "fitness",
      agentId: "gym-coach",
      eventKey: "k-1",
    });
    expect(seen).toHaveLength(1);
  });
});
