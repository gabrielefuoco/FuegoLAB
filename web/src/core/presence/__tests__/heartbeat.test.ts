import { describe, expect, test } from "bun:test";
import { beatKey, buildPresenceBeat, type PresenceBeat } from "../beat";
import {
  PRESENCE_INTERVAL_MS,
  PresenceHeartbeat,
  type PresenceDocument,
  type PresenceEventSource,
  type PresenceTimers,
} from "../heartbeat";

/**
 * Il battito di presenza (ticket 190), senza browser e senza attese: documento, finestra e
 * timer sono finti, così si vede ogni singolo battito e ogni singola cancellazione.
 */

class FakeEvents implements PresenceEventSource {
  readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeDocument extends FakeEvents implements PresenceDocument {
  visibilityState: string;
  private readonly hasFocusImpl: () => boolean;

  constructor(options: { visible?: boolean; focused?: boolean } = {}) {
    super();
    this.visibilityState = options.visible === false ? "hidden" : "visible";
    this.hasFocusImpl = () => options.focused !== false;
  }

  hasFocus(): boolean {
    return this.hasFocusImpl();
  }
}

class FakeTimers implements PresenceTimers {
  private nextId = 1;
  private readonly intervals = new Map<number, { callback: () => void; ms: number }>();

  setInterval = (callback: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.intervals.set(id, { callback, ms });
    return id;
  };

  clearInterval = (handle: unknown): void => {
    this.intervals.delete(handle as number);
  };

  /** Quanti intervalli sono ancora armati. */
  get active(): number {
    return this.intervals.size;
  }

  /** Il ritmo chiesto da ogni intervallo armato. */
  get intervalMs(): number[] {
    return [...this.intervals.values()].map((interval) => interval.ms);
  }

  /** Il giro di un tick: chiama i callback armati adesso (come farebbe l'orologio). */
  tick(): void {
    for (const { callback } of [...this.intervals.values()]) callback();
  }
}

const TARGET: PresenceBeat = { appId: "books", instanceId: "inst-1", chatId: "chat-1" };

function setup(options: { visible?: boolean; focused?: boolean; target?: () => PresenceBeat | null } = {}) {
  const doc = new FakeDocument({ visible: options.visible, focused: options.focused });
  const win = new FakeEvents();
  const timers = new FakeTimers();
  const sent: PresenceBeat[] = [];
  const heartbeat = new PresenceHeartbeat({
    readTarget: options.target ?? (() => TARGET),
    send: (beat) => sent.push(beat),
    doc,
    win,
    timers,
  });
  return { doc, win, timers, sent, heartbeat };
}

describe("PresenceHeartbeat: quando batte", () => {
  test("in primo piano batte subito, poi ogni 20 secondi", () => {
    const { doc, win, timers, sent, heartbeat } = setup();
    expect(PRESENCE_INTERVAL_MS).toBe(20_000);

    heartbeat.start();
    // Subito: senza aspettare il primo giro dell'intervallo.
    expect(sent).toEqual([TARGET]);
    expect(timers.active).toBe(1);
    expect(timers.intervalMs).toEqual([PRESENCE_INTERVAL_MS]);

    timers.tick();
    timers.tick();
    expect(sent).toHaveLength(3);
    expect(sent[2]).toEqual(TARGET);

    // `start()` due volte non raddoppia il cuore né gli ascoltatori.
    heartbeat.start();
    expect(timers.active).toBe(1);
    expect(doc.count("visibilitychange")).toBe(1);

    // `stop()` cancella timer e ascoltatori: niente più battiti, nemmeno dai tick.
    heartbeat.stop();
    expect(timers.active).toBe(0);
    expect(doc.count("visibilitychange")).toBe(0);
    expect(win.count("focus")).toBe(0);
    expect(win.count("blur")).toBe(0);
    timers.tick();
    win.emit("focus");
    doc.emit("visibilitychange");
    expect(sent).toHaveLength(3);
  });

  test("tab in background: nessun battito e nessun timer; tornando visibile batte subito", () => {
    const { doc, timers, sent, heartbeat } = setup({ visible: false });
    heartbeat.start();

    // Nata in background: silenzio e nessun intervallo che gira a vuoto.
    expect(sent).toHaveLength(0);
    expect(timers.active).toBe(0);
    expect(heartbeat.isBeating()).toBe(false);

    // La tab torna visibile: batte subito, poi a ogni tick.
    doc.visibilityState = "visible";
    doc.emit("visibilitychange");
    expect(sent).toHaveLength(1);
    expect(timers.active).toBe(1);

    timers.tick();
    expect(sent).toHaveLength(2);

    // Va in background: il timer si cancella, nessun battito dal tick rimasto in volo.
    doc.visibilityState = "hidden";
    doc.emit("visibilitychange");
    expect(timers.active).toBe(0);
    timers.tick();
    expect(sent).toHaveLength(2);

    // E ritorna: di nuovo subito, non fra 20 secondi.
    doc.visibilityState = "visible";
    doc.emit("visibilitychange");
    expect(sent).toHaveLength(3);
    expect(timers.active).toBe(1);
  });

  test("la finestra perde il focus: si smette; lo riprende: si riparte", () => {
    const { win, timers, sent, heartbeat } = setup();
    heartbeat.start();
    expect(sent).toHaveLength(1);

    win.emit("blur");
    expect(timers.active).toBe(0);
    timers.tick();
    expect(sent).toHaveLength(1);

    // Il focus torna: batte subito e riarma il timer.
    win.emit("focus");
    expect(timers.active).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(TARGET);
  });

  test("finestra senza focus al mount: non parte finché non arriva il focus", () => {
    const { win, timers, sent, heartbeat } = setup({ focused: false });
    heartbeat.start();
    expect(sent).toHaveLength(0);
    expect(timers.active).toBe(0);

    win.emit("focus");
    expect(sent).toHaveLength(1);
    expect(timers.active).toBe(1);
  });

  test("focus mentre la tab è nascosta: nessun battito, si aspetta la visibilità", () => {
    const { doc, win, timers, sent, heartbeat } = setup({ visible: false });
    heartbeat.start();
    win.emit("focus");
    expect(sent).toHaveLength(0);
    expect(timers.active).toBe(0);

    doc.visibilityState = "visible";
    doc.emit("visibilitychange");
    expect(sent).toHaveLength(1);
  });

  test("senza niente da dichiarare (readTarget null) non batte, ma resta pronto", () => {
    let target: PresenceBeat | null = null;
    const { timers, sent, heartbeat } = setup({ target: () => target });
    heartbeat.start();
    timers.tick();
    expect(sent).toHaveLength(0);

    target = TARGET;
    timers.tick();
    expect(sent).toEqual([TARGET]);
  });

  test("un invio che lancia non ferma il cuore (è best effort)", () => {
    const doc = new FakeDocument();
    const win = new FakeEvents();
    const timers = new FakeTimers();
    let calls = 0;
    const heartbeat = new PresenceHeartbeat({
      readTarget: () => TARGET,
      send: () => {
        calls += 1;
        if (calls === 1) throw new Error("rete giù");
      },
      doc,
      win,
      timers,
    });

    heartbeat.start();
    expect(calls).toBe(1);
    expect(timers.active).toBe(1);
    timers.tick();
    expect(calls).toBe(2);
  });
});

describe("buildPresenceBeat / beatKey", () => {
  test("tiene solo i campi valorizzati, e senza app non c'è battito", () => {
    expect(
      buildPresenceBeat({ appId: "books", instanceId: "inst-1", chatId: null }),
    ).toEqual({ appId: "books", instanceId: "inst-1" });
    expect(
      buildPresenceBeat({ appId: "books", instanceId: "", chatId: "  ", artifactId: undefined }),
    ).toEqual({ appId: "books" });
    expect(buildPresenceBeat({ appId: "  " })).toBeNull();
    expect(
      buildPresenceBeat({
        appId: "books",
        instanceId: "inst-1",
        chatId: "chat-1",
        artifactId: "art-1",
      }),
    ).toEqual({ appId: "books", instanceId: "inst-1", chatId: "chat-1", artifactId: "art-1" });
  });

  test("la chiave è stabile fra oggetti uguali e cambia quando cambia la vista", () => {
    const a = buildPresenceBeat({ appId: "books", chatId: "chat-1" });
    const b = buildPresenceBeat({ appId: "books", chatId: "chat-1" });
    expect(a).not.toBe(b);
    expect(beatKey(a)).toBe(beatKey(b));

    const altraChat = buildPresenceBeat({ appId: "books", chatId: "chat-2" });
    expect(beatKey(altraChat)).not.toBe(beatKey(a));
    const altroArtifact = buildPresenceBeat({ appId: "books", artifactId: "art-1" });
    expect(beatKey(altroArtifact)).not.toBe(beatKey(a));
    expect(beatKey(null)).toBe("");
  });
});
