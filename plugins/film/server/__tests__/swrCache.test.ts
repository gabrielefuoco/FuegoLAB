import { describe, expect, test } from "bun:test";
import { createSwrCache } from "../swrCache";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("createSwrCache", () => {
  test("fresh hit restituisce una copia e non richiama il loader", async () => {
    let clock = 1_000;
    let calls = 0;
    const cache = createSwrCache({
      freshTtlMs: 60_000,
      staleMaxMs: 10 * 60_000,
      now: () => clock,
    });

    const first = await cache.getOrLoad("inst-1", "inst-1\0k", async () => {
      calls += 1;
      return { items: [{ titolo: "v1" }] };
    });
    expect(calls).toBe(1);
    first.items[0]!.titolo = "MUTATO";
    clock += 30_000;

    const second = await cache.getOrLoad("inst-1", "inst-1\0k", async () => {
      calls += 1;
      return { items: [{ titolo: "v2" }] };
    });
    expect(calls).toBe(1);
    expect(second.items[0]?.titolo).toBe("v1");
  });

  test("stale serve subito + refresh in background single-flight", async () => {
    let clock = 1_000;
    let calls = 0;
    let releaseRefresh!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let refreshStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      refreshStarted = resolve;
    });
    const cache = createSwrCache({
      freshTtlMs: 60_000,
      staleMaxMs: 10 * 60_000,
      now: () => clock,
    });

    await cache.getOrLoad("inst-1", "k", async () => {
      calls += 1;
      return "v1";
    });

    clock += 60_001;
    const load = async (): Promise<string> => {
      calls += 1;
      if (calls === 2) {
        refreshStarted();
        await gate;
        return "v2";
      }
      return "v3";
    };

    // Due chiamate stale concorrenti ricevono subito v1 e avviano un solo refresh.
    const [a, b] = await Promise.all([
      cache.getOrLoad("inst-1", "k", load),
      cache.getOrLoad("inst-1", "k", load),
    ]);
    expect(a).toBe("v1");
    expect(b).toBe("v1");
    await started;
    expect(calls).toBe(2);

    releaseRefresh();
    await tick();

    const after = await cache.getOrLoad("inst-1", "k", load);
    expect(after).toBe("v2");
    expect(calls).toBe(2);
  });

  test("oltre staleMax il caricamento è bloccante", async () => {
    let clock = 1_000;
    let calls = 0;
    const cache = createSwrCache({
      freshTtlMs: 10_000,
      staleMaxMs: 20_000,
      now: () => clock,
    });
    const load = async () => {
      calls += 1;
      return `v${calls}`;
    };
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v1");
    clock += 10_001;
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v1");
    await tick();
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v2");

    // Oltre 10s fresh + 20s stale: la voce scade e si aspetta il loader.
    clock += 40_000;
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v3");
  });

  test("errore del refresh in background non cancella la voce stale", async () => {
    let clock = 1_000;
    let calls = 0;
    const cache = createSwrCache({
      freshTtlMs: 10_000,
      staleMaxMs: 60_000,
      now: () => clock,
    });
    const load = async () => {
      calls += 1;
      if (calls === 1) return "v1";
      throw new Error("YACA giù");
    };
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v1");
    clock += 10_001;
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v1");
    await tick();
    expect(calls).toBe(2);
    // La voce stale resta utilizzabile; la chiamata successiva ritenta il refresh.
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe("v1");
    await tick();
    expect(calls).toBe(3);
  });

  test("invalidazione per istanza, generazione e chiavi isolate", async () => {
    let clock = 1_000;
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cache = createSwrCache({
      freshTtlMs: 60_000,
      staleMaxMs: 600_000,
      now: () => clock,
    });
    let i = 0;
    const load = (tag: string, gated = false) => async () => {
      const n = (i += 1);
      calls.push(`${tag}:${n}`);
      if (gated) await gate;
      return `${tag}:${n}`;
    };

    expect(await cache.getOrLoad("inst-a", "a", load("a"))).toBe("a:1");
    expect(await cache.getOrLoad("inst-b", "b", load("b"))).toBe("b:2");

    // Un caricamento in volo su inst-a partito prima dell'invalidazione non ripopola la cache.
    const pending = cache.getOrLoad("inst-a", "a2", load("a2", true));
    cache.invalidate("inst-a");
    release();
    expect(await pending).toBe("a2:3");

    // inst-b resta in cache, inst-a no.
    expect(await cache.getOrLoad("inst-b", "b", load("b"))).toBe("b:2");
    expect(await cache.getOrLoad("inst-a", "a", load("a"))).toBe("a:4");
    expect(calls).toEqual(["a:1", "b:2", "a2:3", "a:4"]);
  });

  test("freshTtlMs 0 disabilita la cache", async () => {
    let calls = 0;
    const cache = createSwrCache({ freshTtlMs: 0 });
    const load = async () => {
      calls += 1;
      return calls;
    };
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe(1);
    expect(await cache.getOrLoad("inst-1", "k", load)).toBe(2);
  });
});
