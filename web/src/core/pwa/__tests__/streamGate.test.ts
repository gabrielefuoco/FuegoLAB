import { afterEach, describe, expect, test } from "bun:test";
import {
  enterStream,
  getActiveStreamCount,
  resetStreamGateForTests,
  shouldShowUpdateBanner,
  subscribeToStreams,
} from "../streamGate";

/**
 * Il vincolo «l'avviso di aggiornamento non interrompe un turno» (ticket 157), provato senza
 * React e senza DOM: il cancello è un contatore, la regola è una funzione.
 *
 * Ricaricare mentre l'agente risponde butterebbe via il turno (lo stream SSE muore col
 * documento), quindi la striscia «nuova versione disponibile» deve aspettare che nessuno
 * stia streammando — non comparire e basta.
 */

afterEach(() => {
  resetStreamGateForTests();
});

describe("PWA: l'avviso aspetta il turno in corso", () => {
  test("senza stream l'avviso si vede appena c'è una versione nuova", () => {
    expect(shouldShowUpdateBanner(true, 0)).toBe(true);
  });

  test("con uno stream attivo l'avviso non si vede, anche se l'aggiornamento c'è", () => {
    const release = enterStream();
    expect(getActiveStreamCount()).toBe(1);
    expect(shouldShowUpdateBanner(true, getActiveStreamCount())).toBe(false);

    release();
    expect(shouldShowUpdateBanner(true, getActiveStreamCount())).toBe(true);
  });

  test("senza aggiornamento non si vede niente, stream o non stream", () => {
    expect(shouldShowUpdateBanner(false, 0)).toBe(false);
    expect(shouldShowUpdateBanner(false, 3)).toBe(false);
  });

  test("due chat che streammano insieme contano due, e l'uscita è idempotente", () => {
    const first = enterStream();
    const second = enterStream();
    expect(getActiveStreamCount()).toBe(2);

    first();
    first(); // doppia uscita: non deve portare il contatore sotto zero
    expect(getActiveStreamCount()).toBe(1);

    second();
    expect(getActiveStreamCount()).toBe(0);
  });

  test("chi ascolta viene avvisato a ogni cambio", () => {
    let notifiche = 0;
    const stop = subscribeToStreams(() => {
      notifiche += 1;
    });

    const release = enterStream();
    release();
    stop();
    enterStream();

    expect(notifiche).toBe(2);
  });
});
