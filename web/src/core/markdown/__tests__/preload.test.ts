import { afterEach, describe, expect, test } from "bun:test";
import { createPreloader } from "@/core/lib/preload";
import { preloadMarkdown, schedulePreloadMarkdown } from "../preload";

const originalWindow = (globalThis as Record<string, unknown>).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as Record<string, unknown>).window;
  } else {
    (globalThis as Record<string, unknown>).window = originalWindow;
  }
});

describe("preloadMarkdown", () => {
  test("createPreloader chiama il loader una volta sola", async () => {
    let calls = 0;
    const preload = createPreloader(async () => {
      calls += 1;
      return calls;
    });
    expect(await preload()).toBe(1);
    expect(await preload()).toBe(1);
    expect(calls).toBe(1);
  });

  test("importa il modulo Markdown una volta sola (promise in cache, idempotente)", async () => {
    const first = preloadMarkdown();
    const second = preloadMarkdown();
    expect(second).toBe(first);

    const mod = await first;
    expect("Markdown" in mod).toBe(true);
    expect(typeof mod.splitUnclosedDisplayMath).toBe("function");
    // Anche dopo la risoluzione la cache resta: nessun secondo import.
    expect(preloadMarkdown()).toBe(first);
  });

  test("schedulePreloadMarkdown non lancia senza window e non tocca document", () => {
    delete (globalThis as Record<string, unknown>).window;
    const doc = (globalThis as Record<string, unknown>).document;
    schedulePreloadMarkdown();
    expect((globalThis as Record<string, unknown>).document).toBe(doc);
  });

  test("senza requestIdleCallback (happy-dom) ripiega su setTimeout senza lanciare", () => {
    (globalThis as Record<string, unknown>).window = {};
    schedulePreloadMarkdown();
    const w = (globalThis as Record<string, unknown>).window as Record<string, unknown>;
    expect(typeof w.requestIdleCallback).toBe("undefined");
  });

  test("con requestIdleCallback lo usa e avvia il preload", async () => {
    let idleCalls = 0;
    let idleTimeout: number | undefined;
    (globalThis as Record<string, unknown>).window = {
      requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => {
        idleCalls += 1;
        idleTimeout = opts?.timeout;
        cb();
        return 1;
      },
    };

    schedulePreloadMarkdown();
    expect(idleCalls).toBe(1);
    expect(idleTimeout).toBe(2500);
    const mod = await preloadMarkdown();
    expect(mod).toBeDefined();
  });
});
