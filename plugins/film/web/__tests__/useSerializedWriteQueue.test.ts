import { describe, expect, it } from "bun:test";
import { createSerializedWriteQueue } from "../useSerializedWriteQueue";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createSerializedWriteQueue", () => {
  it("esegue le scritture in ordine FIFO senza sovrapporle", async () => {
    const queue = createSerializedWriteQueue();
    const events: string[] = [];
    const gate1 = deferred<void>();
    const gate2 = deferred<void>();

    const p1 = queue.enqueue(async (ctx) => {
      events.push(`start-1 (inFlight=${ctx.inFlightCount()})`);
      await gate1.promise;
      events.push("end-1");
      return "r1";
    }, "stale");

    const p2 = queue.enqueue(async (ctx) => {
      events.push(`start-2 (inFlight=${ctx.inFlightCount()})`);
      await gate2.promise;
      events.push("end-2");
      return "r2";
    }, "stale");

    expect(queue.getInFlight()).toBe(2);
    await Promise.resolve();
    expect(events).toEqual(["start-1 (inFlight=2)"]);

    gate1.resolve();
    expect(await p1).toBe("r1");
    await Promise.resolve();
    expect(events).toEqual(["start-1 (inFlight=2)", "end-1", "start-2 (inFlight=1)"]);

    gate2.resolve();
    expect(await p2).toBe("r2");
    expect(events).toEqual([
      "start-1 (inFlight=2)",
      "end-1",
      "start-2 (inFlight=1)",
      "end-2",
    ]);
    expect(queue.getInFlight()).toBe(0);
  });

  it("salta i task accodati se il precedente chiama ctx.invalidate() su errore", async () => {
    const queue = createSerializedWriteQueue();
    const ran: string[] = [];

    const p1 = queue.enqueue(async (ctx) => {
      ran.push("t1");
      ctx.invalidate();
      return false;
    }, false);

    const p2 = queue.enqueue(async () => {
      ran.push("t2");
      return true;
    }, false);

    const results = await Promise.all([p1, p2]);
    expect(results).toEqual([false, false]);
    expect(ran).toEqual(["t1"]);
    expect(queue.getInFlight()).toBe(0);
  });

  it("reset() invalida la coda precedente e permette nuove scritture", async () => {
    const queue = createSerializedWriteQueue();
    const gate = deferred<void>();
    const ran: string[] = [];

    const p1 = queue.enqueue(async (ctx) => {
      ran.push("before-reset-1");
      await gate.promise;
      return ctx.isStale() ? "stale-after-await" : "ok";
    }, "stale");

    const p2 = queue.enqueue(async () => {
      ran.push("before-reset-2");
      return "ok";
    }, "stale");

    await Promise.resolve();
    queue.reset();
    expect(queue.getInFlight()).toBe(0);

    const p3 = queue.enqueue(async () => {
      ran.push("after-reset");
      return "fresh";
    }, "stale");

    gate.resolve();
    const results = await Promise.all([p1, p2, p3]);
    expect(results).toEqual(["stale-after-await", "stale", "fresh"]);
    expect(ran).toEqual(["before-reset-1", "after-reset"]);
  });

  it("continua a servire la coda se un task lancia un'eccezione non catturata", async () => {
    const queue = createSerializedWriteQueue();

    const p1 = queue.enqueue(async () => {
      throw new Error("boom");
    }, "stale");

    const p2 = queue.enqueue(async () => "recovered", "stale");

    let caught: unknown = null;
    try {
      await p1;
    } catch (err) {
      caught = err;
    }
    expect(caught instanceof Error).toBe(true);
    expect((caught as Error).message).toBe("boom");
    expect(await p2).toBe("recovered");
    expect(queue.getInFlight()).toBe(0);
  });

  it("dispose() impedisce l'esecuzione dei task successivi", async () => {
    const queue = createSerializedWriteQueue();
    let executed = false;

    queue.dispose();
    const result = await queue.enqueue(async () => {
      executed = true;
      return "ok";
    }, "disposed");

    expect(result).toBe("disposed");
    expect(executed).toBe(false);
    expect(queue.getInFlight()).toBe(0);
  });

  it("revive() riabilita la coda dopo dispose() (remount React StrictMode)", async () => {
    const queue = createSerializedWriteQueue();
    let executedBefore = false;
    let executedAfter = false;

    queue.dispose();
    const skipped = await queue.enqueue(async () => {
      executedBefore = true;
      return "ok";
    }, "disposed");
    expect(skipped).toBe("disposed");
    expect(executedBefore).toBe(false);

    queue.revive();
    const ran = await queue.enqueue(async () => {
      executedAfter = true;
      return "revived";
    }, "disposed");
    expect(ran).toBe("revived");
    expect(executedAfter).toBe(true);
    expect(queue.getInFlight()).toBe(0);
  });
});
