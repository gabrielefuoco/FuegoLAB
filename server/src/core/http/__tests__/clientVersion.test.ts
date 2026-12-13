import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { CLIENT_VERSION_HEADER } from "@fuegolab/shared/version";
import type { AppEnv } from "../../auth/types";
import { MetricsRegistry } from "../../observability/metrics";
import { createClientVersionGuard } from "../clientVersion";

/**
 * Il ramo di compatibilità del ticket 157: `X-Client-Version` si legge, si conta e si
 * logga. **Non si rifiuta.** Questo test è la condizione di rimozione scritta come codice:
 * il giorno in cui il server comincia a rispondere `426` a un client vecchio, qui si rompe,
 * e chi lo cambia deve portare il conteggio che giustifica la decisione.
 */

function makeApp(metrics: MetricsRegistry, lines: Array<Record<string, unknown>>) {
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createClientVersionGuard(metrics, {
      log: (entry) => lines.push(entry),
      now: () => 0,
    }),
  );
  app.get("/api/probe", (c) => c.json({ ok: true }));
  return app;
}

describe("X-Client-Version: loggato e contato, mai rifiutato", () => {
  test("un client sotto il minimo passa lo stesso, e finisce nel conteggio", async () => {
    const metrics = new MetricsRegistry({ startedAtMs: 0 });
    const lines: Array<Record<string, unknown>> = [];
    const app = makeApp(metrics, lines);

    // v1 = il minimo servito: passa.
    const ok = await app.request("/api/probe", {
      headers: { [CLIENT_VERSION_HEADER]: "1" },
    });
    expect(ok.status).toBe(200);

    // v0 (header assente e header invalido) = sotto il minimo: passa **comunque**.
    const missing = await app.request("/api/probe");
    const invalid = await app.request("/api/probe", {
      headers: { [CLIENT_VERSION_HEADER]: "non-un-numero" },
    });
    expect(missing.status).toBe(200);
    expect(invalid.status).toBe(200);

    const clients = metrics.snapshot().clients;
    expect(clients.minSupported).toBe(1);
    expect(clients.byVersion).toEqual({ "0": 2, "1": 1 });
    expect(clients.belowMinimum).toBe(2);

    // Una riga di log per versione sotto il minimo, non una per richiesta.
    expect(lines).toHaveLength(1);
    expect(lines[0]?.clientVersion).toBe(0);
    expect(lines[0]?.minSupported).toBe(1);
    expect(lines[0]?.level).toBe("warn");
  });

  test("una versione futura passa e non viene loggata (il server è il vecchio, qui)", async () => {
    const metrics = new MetricsRegistry({ startedAtMs: 0 });
    const lines: Array<Record<string, unknown>> = [];
    const app = makeApp(metrics, lines);

    const res = await app.request("/api/probe", {
      headers: { [CLIENT_VERSION_HEADER]: "7" },
    });
    expect(res.status).toBe(200);
    expect(lines).toHaveLength(0);
    expect(metrics.snapshot().clients).toEqual({
      byVersion: { "7": 1 },
      belowMinimum: 0,
      minSupported: 1,
    });
  });

  test("la soglia si legge dal conteggio: il log nomina dove guardare", () => {
    const metrics = new MetricsRegistry({ startedAtMs: 0 });
    metrics.onClientVersion(0);
    metrics.onClientVersion(1);
    metrics.onClientVersion(1);

    const snap = metrics.snapshot();
    expect(snap.clients.byVersion).toEqual({ "0": 1, "1": 2 });
    expect(snap.clients.belowMinimum).toBe(1);
  });
});
