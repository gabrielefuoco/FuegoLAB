import { beforeEach, describe, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { artifactsKeys, booksKeys, chatKeys, fitnessKeys } from "../keys";
import { invalidateApp, invalidateDomain } from "../invalidation";
import { getDataVersion, resetDataVersionForTests } from "../useDataVersion";

/**
 * `invalidateApp` è l'unica cosa che una conferma HITL deve chiamare: se dimentica una
 * delle tre famiglie, la superficie relativa resta vecchia **e nessuno se ne accorge**
 * (non c'è un errore, c'è un numero sbagliato a schermo). Per questo è un test.
 */
const UTENTE = "u-1";
const ALTRO = "u-2";
const APP = "books";

function clientConDati(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // Nessun observer: `invalidateQueries` marca e non rifà (nessuna superficie montata).
  queryClient.setQueryData(booksKeys.library(UTENTE), []);
  queryClient.setQueryData(artifactsKeys.byApp(UTENTE, APP), []);
  queryClient.setQueryData(chatKeys.messages(UTENTE, "chat-1"), { pages: [] });
  queryClient.setQueryData(fitnessKeys(UTENTE).activeWorkout, null);
  // Dati di un altro utente: non devono essere toccati.
  queryClient.setQueryData(booksKeys.library(ALTRO), []);
  return queryClient;
}

function invalidata(queryClient: QueryClient, key: readonly unknown[]): boolean {
  return Boolean(queryClient.getQueryState(key)?.isInvalidated);
}

describe("invalidateApp", () => {
  beforeEach(() => {
    resetDataVersionForTests();
  });

  test("invalida libri, artefatti e chat dell'utente e dell'app", async () => {
    const queryClient = clientConDati();
    await invalidateApp(queryClient, { userId: UTENTE, appId: APP });

    expect(invalidata(queryClient, booksKeys.library(UTENTE))).toBe(true);
    expect(invalidata(queryClient, artifactsKeys.byApp(UTENTE, APP))).toBe(true);
    expect(invalidata(queryClient, chatKeys.messages(UTENTE, "chat-1"))).toBe(true);
  });

  test("non tocca i dati di un altro utente", async () => {
    const queryClient = clientConDati();
    await invalidateApp(queryClient, { userId: UTENTE, appId: APP });
    expect(invalidata(queryClient, booksKeys.library(ALTRO))).toBe(false);
  });

  test("non tocca gli artefatti di un'altra app", async () => {
    const queryClient = clientConDati();
    queryClient.setQueryData(artifactsKeys.byApp(UTENTE, "fitness"), []);
    await invalidateApp(queryClient, { userId: UTENTE, appId: APP });

    expect(invalidata(queryClient, artifactsKeys.byApp(UTENTE, "fitness"))).toBe(
      false,
    );
  });

  test("fa avanzare dataVersion: i widget si ridisegnano anche se la fetch tarda", async () => {
    const queryClient = clientConDati();
    const prima = getDataVersion();
    await invalidateApp(queryClient, { userId: UTENTE, appId: APP });
    expect(getDataVersion() > prima).toBe(true);
  });
});

describe("invalidateDomain", () => {
  beforeEach(() => {
    resetDataVersionForTests();
  });

  test("invalida la sola famiglia indicata, ma muove la versione", async () => {
    const queryClient = clientConDati();
    const prima = getDataVersion();
    await invalidateDomain(queryClient, fitnessKeys(UTENTE).root);

    expect(invalidata(queryClient, fitnessKeys(UTENTE).activeWorkout)).toBe(true);
    expect(invalidata(queryClient, booksKeys.library(UTENTE))).toBe(false);
    expect(getDataVersion() > prima).toBe(true);
  });
});
