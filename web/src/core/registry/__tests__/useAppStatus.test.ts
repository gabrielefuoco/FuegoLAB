import { describe, expect, test } from "bun:test";
import type { FrontendAppManifest } from "../types";
import { useAppStatus } from "../useAppStatus";

/** Un manifest finto: bastano i campi che `useAppStatus` tocca. */
function manifestWith(status?: () => string | null): FrontendAppManifest {
  return { status } as unknown as FrontendAppManifest;
}

describe("useAppStatus (D11, T09 punto 5)", () => {
  test("senza hook `status` non c'è riga", () => {
    expect(useAppStatus(manifestWith())).toBeNull();
  });

  test("l'hook restituisce il testo, ripulito dagli spazi", () => {
    expect(useAppStatus(manifestWith(() => "12 da leggere"))).toBe("12 da leggere");
    expect(useAppStatus(manifestWith(() => "  Bozza in corso  "))).toBe("Bozza in corso");
  });

  test("stringa vuota o valore non testuale → nessuna riga (la Home ricade sul conteggio)", () => {
    expect(useAppStatus(manifestWith(() => ""))).toBeNull();
    expect(useAppStatus(manifestWith(() => "   "))).toBeNull();
    expect(useAppStatus(manifestWith(() => null))).toBeNull();
    expect(useAppStatus(manifestWith(() => undefined as unknown as string))).toBeNull();
  });
});
