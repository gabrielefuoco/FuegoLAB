/**
 * L'handler di spegnimento (ticket `156`), provato **senza segnali veri**: su Windows
 * `process.kill(pid, "SIGTERM")` è un `TerminateProcess`, quindi un test che manda un
 * segnale non proverebbe niente — proverebbe che il processo muore.
 *
 * Quello che deve restare vero è l'ordine e il budget.
 */
import { describe, expect, test } from "bun:test";
import { createShutdown } from "../index";
import type { ShutdownReport } from "../core/core";

const EMPTY_REPORT: ShutdownReport = {
  interruptedTurns: 0,
  processes: { closed: 0, killed: 0, remaining: 0, ms: 0 },
  ms: 0,
};

describe("createShutdown: ordine, idempotenza, scadenza", () => {
  test("prima smette di accettare, poi chiude il core, poi esce con 0", async () => {
    const order: string[] = [];
    const exits: number[] = [];
    const shutdown = createShutdown({
      server: { stop: () => order.push("server.stop") },
      core: {
        shutdown: async () => {
          order.push("core.shutdown");
          return { ...EMPTY_REPORT, interruptedTurns: 2 };
        },
      },
      log: (line) => order.push(`log:${String(line.event)}`),
      exit: (code) => exits.push(code),
    });

    await shutdown("SIGTERM");

    expect(order).toEqual([
      "log:shutdown",
      "server.stop",
      "core.shutdown",
      "log:shutdown_done",
    ]);
    expect(exits).toEqual([0]);
  });

  test("il secondo segnale non fa un secondo giro (Docker manda SIGTERM e poi riprova)", async () => {
    let calls = 0;
    const exits: number[] = [];
    const shutdown = createShutdown({
      server: { stop: () => {} },
      core: {
        shutdown: async () => {
          calls += 1;
          return EMPTY_REPORT;
        },
      },
      log: () => {},
      exit: (code) => exits.push(code),
    });

    await Promise.all([shutdown("SIGTERM"), shutdown("SIGTERM")]);
    await shutdown("SIGINT");

    expect(calls).toBe(1);
    expect(exits).toEqual([0]);
  });

  test("se il core si incastra, la scadenza dura esce lo stesso (e lo dichiara)", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const exits: number[] = [];
    const shutdown = createShutdown({
      server: { stop: () => {} },
      core: { shutdown: () => new Promise<ShutdownReport>(() => {}) },
      log: (line) => lines.push(line),
      exit: (code) => {
        exits.push(code);
      },
      deadlineMs: 60,
    });

    await shutdown("SIGTERM");

    expect(exits).toEqual([1]);
    expect(lines.map((line) => line.event)).toEqual(["shutdown", "shutdown_deadline"]);
    expect(lines[1]?.level).toBe("error");
  });

  test("un errore nel core non impedisce di uscire, e resta nel log", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const exits: number[] = [];
    const shutdown = createShutdown({
      server: { stop: () => {} },
      core: {
        shutdown: async () => {
          throw new Error("DB già chiuso");
        },
      },
      log: (line) => lines.push(line),
      exit: (code) => exits.push(code),
    });

    await shutdown("SIGINT");

    expect(exits).toEqual([0]);
    const error = lines.find((line) => line.event === "shutdown_error");
    expect(error?.message).toBe("DB già chiuso");
  });
});
