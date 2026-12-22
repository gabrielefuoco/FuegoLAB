import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useAppUpdate, type AppUpdateState } from "../useAppUpdate";

/**
 * L'aggiornamento della PWA (ticket 224), provato con un service worker finto.
 *
 * Il ticket descrive il caso vero: su mobile il worker nuovo arriva in `installing` prima che
 * la promise di `register()` risolva, e l'evento `updatefound` va perso. Qui si riproduce
 * quell'ordine — `register` → `installing` → `installed` senza `updatefound` ascoltato in
 * tempo — e si verifica che il banner compaia lo stesso.
 */

/** Un EventTarget minimo: gli eventi di happy-dom non passano all'`EventTarget` di Node. */
class TargetFinto {
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
}

class FakeWorker extends TargetFinto {
  state: string;
  messages: unknown[] = [];

  constructor(state: string) {
    super();
    this.state = state;
  }

  postMessage(message: unknown): void {
    this.messages.push(message);
  }

  transition(next: string): void {
    this.state = next;
    this.emit("statechange");
  }
}

class FakeRegistration extends TargetFinto {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  updateCalls = 0;

  update(): Promise<void> {
    this.updateCalls += 1;
    return Promise.resolve();
  }
}

class FakeContainer extends TargetFinto {
  controller: FakeWorker | null = null;
  registerCalls: Array<{ url: string; options: unknown }> = [];
  private pending: Array<(registration: FakeRegistration) => void> = [];

  register(url: string, options?: unknown): Promise<FakeRegistration> {
    this.registerCalls.push({ url, options });
    return new Promise<FakeRegistration>((resolve) => {
      this.pending.push(resolve);
    });
  }

  resolveRegister(registration: FakeRegistration): void {
    const resolve = this.pending.shift();
    if (!resolve) throw new Error("register() non è stato chiamato");
    resolve(registration);
  }
}

let stato: AppUpdateState | null = null;

function Sonda() {
  stato = useAppUpdate();
  return null;
}

let radice: Root | null = null;
let contenitore: HTMLElement | null = null;
const navigatore = navigator as unknown as Record<string, unknown>;
const descrittoreOriginale = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");

function installaServiceWorkerFinto(container: FakeContainer): void {
  Object.defineProperty(navigator, "serviceWorker", {
    value: container,
    configurable: true,
    writable: true,
  });
}

function monta(): void {
  contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(<Sonda />));
}

async function risolviRegister(
  container: FakeContainer,
  registration: FakeRegistration,
): Promise<void> {
  await act(async () => {
    container.resolveRegister(registration);
    await Promise.resolve();
  });
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  contenitore?.remove();
  contenitore = null;
  stato = null;
  document.body.innerHTML = "";
  if (descrittoreOriginale) {
    Object.defineProperty(navigator, "serviceWorker", descrittoreOriginale);
  } else {
    delete navigatore.serviceWorker;
  }
});

describe("useAppUpdate: registrazione e aggiornamento (ticket 224)", () => {
  test("registra /sw.js bypassando la cache HTTP del worker (updateViaCache: none)", () => {
    const container = new FakeContainer();
    installaServiceWorkerFinto(container);
    monta();

    expect(container.registerCalls).toEqual([
      { url: "/sw.js", options: { scope: "/", updateViaCache: "none" } },
    ]);
  });

  test("worker in installing prima del resolve di register: il banner compare a installed", async () => {
    const container = new FakeContainer();
    container.controller = new FakeWorker("activated");
    installaServiceWorkerFinto(container);
    monta();

    const registration = new FakeRegistration();
    const installing = new FakeWorker("installing");
    registration.installing = installing;

    // `updatefound` parte e si perde PRIMA che il `.then()` di `register` risolva.
    registration.emit("updatefound");
    await risolviRegister(container, registration);
    expect(stato?.needRefresh).toBe(false);

    await act(async () => {
      installing.transition("installed");
      await Promise.resolve();
    });
    expect(stato?.needRefresh).toBe(true);
  });

  test("un worker già in waiting quando register risolve accende il banner", async () => {
    const container = new FakeContainer();
    container.controller = new FakeWorker("activated");
    installaServiceWorkerFinto(container);
    monta();

    const registration = new FakeRegistration();
    registration.waiting = new FakeWorker("installed");
    await risolviRegister(container, registration);

    expect(stato?.needRefresh).toBe(true);
  });

  test("prima installazione (nessun controller): nessun banner", async () => {
    const container = new FakeContainer();
    container.controller = null;
    installaServiceWorkerFinto(container);
    monta();

    const registration = new FakeRegistration();
    const installing = new FakeWorker("installing");
    registration.installing = installing;
    await risolviRegister(container, registration);

    await act(async () => {
      installing.transition("installed");
      await Promise.resolve();
    });
    expect(stato?.needRefresh).toBe(false);
  });

  test("chiede registration.update() quando la pagina torna in primo piano o riprende il focus", async () => {
    const container = new FakeContainer();
    installaServiceWorkerFinto(container);
    monta();

    const registration = new FakeRegistration();
    await risolviRegister(container, registration);
    expect(registration.updateCalls).toBe(0);

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(registration.updateCalls).toBe(3);
  });

  test("timer leggero mentre la pagina è visibile: chiede update() e si ferma all'unmount", async () => {
    const container = new FakeContainer();
    installaServiceWorkerFinto(container);
    const setIntervalOriginale = globalThis.setInterval;
    const clearIntervalOriginale = globalThis.clearInterval;
    const intervalli: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    globalThis.setInterval = ((fn: () => void, ms?: number) => {
      const record = { fn, ms: ms ?? 0, cleared: false };
      intervalli.push(record);
      return { id: intervalli.length } as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval;
    globalThis.clearInterval = ((handle: { id?: number }) => {
      const record = handle?.id ? intervalli[handle.id - 1] : undefined;
      if (record) record.cleared = true;
    }) as typeof clearInterval;

    try {
      monta();
      const registration = new FakeRegistration();
      await risolviRegister(container, registration);

      // Solo il timer del guscio (5 minuti): il resto del DOM non ne crea di suoi.
      const polling = intervalli.filter((record) => record.ms === 5 * 60_000);
      expect(polling).toHaveLength(1);
      expect(polling[0]!.cleared).toBe(false);

      act(() => polling[0]!.fn());
      expect(registration.updateCalls).toBe(1);

      act(() => radice?.unmount());
      radice = null;
      expect(polling[0]!.cleared).toBe(true);
    } finally {
      globalThis.setInterval = setIntervalOriginale;
      globalThis.clearInterval = clearIntervalOriginale;
    }
  });

  test("«Ricarica» manda SKIP_WAITING al worker in attesa", async () => {
    const container = new FakeContainer();
    container.controller = new FakeWorker("activated");
    installaServiceWorkerFinto(container);
    monta();

    const registration = new FakeRegistration();
    const waiting = new FakeWorker("installed");
    registration.waiting = waiting;
    await risolviRegister(container, registration);
    expect(stato?.needRefresh).toBe(true);

    act(() => stato?.applyUpdate());
    expect(waiting.messages).toEqual([{ type: "SKIP_WAITING" }]);
  });
});
