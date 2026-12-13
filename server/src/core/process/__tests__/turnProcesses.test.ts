import { describe, expect, test } from "bun:test";
import { isProcessAlive } from "@fuegolab/shared/process";
import { TurnProcesses } from "../turnProcesses";

/**
 * Un processo che **ignora** la chiusura gentile: è il caso che rende necessaria la
 * grazia e il `SIGKILL`. Portabile: non serve `bash`, basta il runtime che stiamo usando.
 */
function stubbornSleep(): { command: string; args: string[] } {
  return {
    command: process.execPath,
    args: ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 300000)"],
  };
}

/** Un processo normale, vivo 5 minuti, che muore al primo segnale. */
function plainSleep(): { command: string; args: string[] } {
  return { command: process.execPath, args: ["-e", "setTimeout(() => {}, 300000)"] };
}

describe("TurnProcesses: il turno chiude quello che ha avviato", () => {
  test("un registro vuoto si chiude senza fare niente e senza costare tempo", async () => {
    const processes = new TurnProcesses();
    const report = await processes.close();
    expect(report).toEqual({ closed: 0, killed: 0, remaining: 0, ms: 0 });
    expect(processes.size).toBe(0);
  });

  test("`sleep 300` non sopravvive alla chiusura del turno", async () => {
    const processes = new TurnProcesses({ graceMs: 200 });
    const child = processes.start(plainSleep().command, plainSleep().args);
    expect(isProcessAlive(child.pid)).toBe(true);
    expect(processes.size).toBe(1);

    const report = await processes.close();

    expect(isProcessAlive(child.pid)).toBe(false);
    // Chiuso senza KILL dove il sistema sa chiedere per favore (POSIX); su Windows il
    // `taskkill` gentile su un processo senza finestra fallisce e si passa al `/F`: conta
    // come `killed`, ed è la ragione per cui le due piattaforme non sono uguali.
    expect(report.closed + report.killed).toBe(1);
    expect(report.remaining).toBe(0);
    expect(report.ms).toBeLessThan(2_000);
  });

  test("un figlio lento non blocca la chiusura: la grazia è un budget **condiviso**", async () => {
    const processes = new TurnProcesses({ graceMs: 300, settleMs: 250 });
    const stubborn = stubbornSleep();
    const first = processes.start(stubborn.command, stubborn.args);
    const second = processes.start(stubborn.command, stubborn.args);

    const startedAt = performance.now();
    const report = await processes.close();
    const elapsed = performance.now() - startedAt;

    expect(isProcessAlive(first.pid)).toBe(false);
    expect(isProcessAlive(second.pid)).toBe(false);
    // Due processi, **una** grazia: se fosse per processo sarebbero almeno 600 ms di attesa
    // (più il costo di `taskkill` su Windows, che qui non si misura).
    expect(report.ms).toBeLessThan(300 * 2 + 1_200);
    expect(elapsed).toBeLessThan(300 * 2 + 1_200);
    expect(report.remaining).toBe(0);
  });

  test("una chiusura cooperativa (comando nel sandbox) viene eseguita prima dei segnali", async () => {
    const processes = new TurnProcesses();
    const stopped: string[] = [];
    const release = processes.trackCloser(() => stopped.push("abort"), "sandbox-command");

    const report = await processes.close();

    expect(stopped).toEqual(["abort"]);
    expect(report).toEqual({ closed: 1, killed: 0, remaining: 0, ms: 0 });
    expect(processes.size).toBe(0);

    // De-registrata a comando finito: una seconda chiusura non richiama nulla.
    release();
    const again = await processes.close();
    expect(again).toBe(report);
    expect(stopped).toEqual(["abort"]);
  });

  test("`close()` è idempotente: la seconda chiamata è la stessa promessa, non un secondo giro", async () => {
    const processes = new TurnProcesses({ graceMs: 200 });
    const child = processes.start(plainSleep().command, plainSleep().args);

    const [first, second] = await Promise.all([processes.close(), processes.close()]);

    expect(first).toEqual(second);
    expect(isProcessAlive(child.pid)).toBe(false);
  });

  test("`closeInBackground()` non fa aspettare il turno, e chiude comunque", async () => {
    const processes = new TurnProcesses({ graceMs: 500 });
    const child = processes.start(plainSleep().command, plainSleep().args);

    const startedAt = performance.now();
    processes.closeInBackground();
    const returnedAfterMs = performance.now() - startedAt;

    // Il `release()` del turno è sincrono: non deve costare una grazia.
    expect(returnedAfterMs).toBeLessThan(150);
    const report = await processes.whenClosed();
    expect(report).not.toBeNull();
    expect(report!.closed + report!.killed).toBe(1);
    expect(report!.remaining).toBe(0);
    expect(isProcessAlive(child.pid)).toBe(false);
  });

  test("`trackProcess` registra un pid avviato altrove (e si può de-registrare)", async () => {
    const processes = new TurnProcesses({ graceMs: 500 });
    const child = processes.start(plainSleep().command, plainSleep().args);
    const other = processes.start(plainSleep().command, plainSleep().args);
    const untrack = processes.trackProcess({ pid: 4242, label: "docker exec" });
    expect(processes.pids()).toEqual([child.pid, other.pid, 4242]);

    untrack();
    expect(processes.pids()).toEqual([child.pid, other.pid]);

    await processes.close();
    expect(isProcessAlive(child.pid)).toBe(false);
    expect(isProcessAlive(other.pid)).toBe(false);
  });
});
