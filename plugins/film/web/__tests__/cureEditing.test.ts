import { describe, expect, test } from "bun:test";
import {
  CURA_MAX_OPS,
  CURA_MAX_ROWS,
  CURA_ROW_NAME_MAX,
  CureEditError,
  conNome,
  conOrdine,
  conStato,
  conUnisci,
  muoviRiga,
  unisciSemiAnteprima,
  type CuraOperazione,
} from "../../shared/cureEditing";

function expectCureError(fn: () => unknown, pattern?: RegExp): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof CureEditError).toBe(true);
  if (pattern && caught instanceof Error) {
    expect(pattern.test(caught.message)).toBe(true);
  }
}

describe("cureEditing — conStato", () => {
  test("aggiunge riga.stato quando assente preservando le altre operazioni", () => {
    const initial: CuraOperazione[] = [
      { op: "riga.aggiungi", rowId: "r_1", nome: "Noir", semi: [603] },
      { op: "riga.rinomina", rowId: "cat_1", nome: "Preferiti" },
    ];
    const next = conStato(initial, "cat_1", false);

    expect(initial).toHaveLength(2);
    expect(next).toEqual([
      { op: "riga.aggiungi", rowId: "r_1", nome: "Noir", semi: [603] },
      { op: "riga.rinomina", rowId: "cat_1", nome: "Preferiti" },
      { op: "riga.stato", rowId: "cat_1", acceso: false },
    ]);
  });

  test("aggiorna riga.stato già presente e collassa duplicati senza campi extra", () => {
    const initial: CuraOperazione[] = [
      { op: "riga.stato", rowId: "cat_1", acceso: false, extra: "via" } as unknown as CuraOperazione,
      { op: "riga.stato", rowId: "cat_2", acceso: false },
      { op: "riga.stato", rowId: "cat_1", acceso: false },
    ];
    const next = conStato(initial, " cat_1 ", true);

    expect(next).toEqual([
      { op: "riga.stato", rowId: "cat_1", acceso: true },
      { op: "riga.stato", rowId: "cat_2", acceso: false },
    ]);
    expect(Object.keys(next[0]!)).toEqual(["op", "rowId", "acceso"]);
  });

  test("rimuove cura.svuota se presente", () => {
    const next = conStato([{ op: "cura.svuota" }], "cat_1", false);
    expect(next).toEqual([{ op: "riga.stato", rowId: "cat_1", acceso: false }]);
  });

  test("rifiuta rowId vuoto e oltre 30 operazioni", () => {
    expectCureError(() => conStato([], "   ", true));
    const full = Array.from({ length: CURA_MAX_OPS }, (_, i) => ({
      op: "riga.stato" as const,
      rowId: `cat_${i}`,
      acceso: false,
    }));
    expectCureError(() => conStato(full, "cat_nuova", false));
    // Aggiornare una riga già presente resta valido anche a 30 operazioni.
    expect(conStato(full, "cat_0", true)).toHaveLength(CURA_MAX_OPS);
  });
});

describe("cureEditing — conNome", () => {
  test("aggiunge e aggiorna riga.rinomina con trim preservando riga.aggiungi", () => {
    const initial: CuraOperazione[] = [
      { op: "riga.aggiungi", rowId: "r_1", nome: "Originale", semi: [603] },
    ];
    const added = conNome(initial, "r_1", "  Nuovo nome  ");
    expect(added).toEqual([
      { op: "riga.aggiungi", rowId: "r_1", nome: "Originale", semi: [603] },
      { op: "riga.rinomina", rowId: "r_1", nome: "Nuovo nome" },
    ]);

    const updated = conNome(added, "r_1", "Sci-fi della sera");
    expect(updated).toEqual([
      { op: "riga.aggiungi", rowId: "r_1", nome: "Originale", semi: [603] },
      { op: "riga.rinomina", rowId: "r_1", nome: "Sci-fi della sera" },
    ]);
  });

  test("accetta esattamente 32 caratteri e rifiuta nome vuoto o > 32", () => {
    const exact = "a".repeat(CURA_ROW_NAME_MAX);
    expect(conNome([], "cat_1", exact)).toEqual([
      { op: "riga.rinomina", rowId: "cat_1", nome: exact },
    ]);

    expectCureError(() => conNome([], "cat_1", "   "));
    expectCureError(
      () => conNome([], "cat_1", "a".repeat(CURA_ROW_NAME_MAX + 1)),
      /32 caratteri/,
    );
  });

  test("rimuove campi extra su riga.rinomina aggiornata e toglie cura.svuota", () => {
    const dirty = [
      { op: "cura.svuota" } as CuraOperazione,
      { op: "riga.rinomina", rowId: "cat_1", nome: "Vecchio", extra: 1 } as unknown as CuraOperazione,
    ];
    const next = conNome(dirty, "cat_1", "Pulito");
    expect(next).toEqual([{ op: "riga.rinomina", rowId: "cat_1", nome: "Pulito" }]);
    expect(Object.keys(next[0]!)).toEqual(["op", "rowId", "nome"]);
  });
});

describe("cureEditing — conOrdine e muoviRiga", () => {
  test("aggiunge o sostituisce riga.ordina preservando le altre operazioni", () => {
    const initial: CuraOperazione[] = [
      { op: "riga.stato", rowId: "cat_2", acceso: false },
      { op: "riga.ordina", ids: ["cat_1", "cat_2"] },
    ];
    const next = conOrdine(initial, [" cat_2 ", "cat_1"], ["cat_1", "cat_2"]);
    expect(next).toEqual([
      { op: "riga.stato", rowId: "cat_2", acceso: false },
      { op: "riga.ordina", ids: ["cat_2", "cat_1"] },
    ]);
    expect(Object.keys(next[1]!)).toEqual(["op", "ids"]);
  });

  test("rifiuta ordine vuoto, duplicati, id sconosciuto e oltre 24 righe", () => {
    expectCureError(() => conOrdine([], []));
    expectCureError(() => conOrdine([], ["a", "a"]), /più di una volta/);
    expectCureError(
      () => conOrdine([], ["a", "sconosciuta"], ["a", "b"]),
      /sconosciuta/i,
    );
    const tooMany = Array.from({ length: CURA_MAX_ROWS + 1 }, (_, i) => `r_${i}`);
    expectCureError(() => conOrdine([], tooMany), /24/);
  });

  test("muoviRiga scambia elementi adiacenti e rispetta i bordi", () => {
    expect(muoviRiga(["a", "b", "c"], "b", "su")).toEqual(["b", "a", "c"]);
    expect(muoviRiga(["a", "b", "c"], "b", "giu")).toEqual(["a", "c", "b"]);
    expect(muoviRiga(["a", "b", "c"], "a", "su")).toEqual(["a", "b", "c"]);
    expect(muoviRiga(["a", "b", "c"], "c", "giu")).toEqual(["a", "b", "c"]);
    expect(muoviRiga(["a", "b", "c"], "z", "su")).toEqual(["a", "b", "c"]);
  });
});

describe("cureEditing — conUnisci e unisciSemiAnteprima", () => {
  test("aggiunge riga.unisci con trim e sostituisce duplicati sulla stessa coppia preservando le altre operazioni", () => {
    const initial: CuraOperazione[] = [
      { op: "riga.ordina", ids: ["cat_1", "cat_2"] },
      { op: "riga.unisci", righe: ["cat_1", "cat_2"], nome: "Vecchio" },
    ];
    const next = conUnisci(initial, [" cat_1 ", "cat_2"], "  Fusione  ");
    expect(next).toEqual([
      { op: "riga.ordina", ids: ["cat_1", "cat_2"] },
      { op: "riga.unisci", righe: ["cat_1", "cat_2"], nome: "Fusione" },
    ]);
    expect(Object.keys(next[1]!)).toEqual(["op", "righe", "nome"]);

    // Rimuove cura.svuota se presente
    expect(conUnisci([{ op: "cura.svuota" }], ["a", "b"], "Unita")).toEqual([
      { op: "riga.unisci", righe: ["a", "b"], nome: "Unita" },
    ]);
  });

  test("rifiuta righe uguali, vuote, nome vuoto o > 32 caratteri", () => {
    expectCureError(() => conUnisci([], ["cat_1", "cat_1"], "X"), /diverse/i);
    expectCureError(() => conUnisci([], ["", "cat_2"], "X"));
    expectCureError(() => conUnisci([], ["cat_1", "cat_2"], "   "));
    expectCureError(
      () => conUnisci([], ["cat_1", "cat_2"], "a".repeat(CURA_ROW_NAME_MAX + 1)),
      /32 caratteri/,
    );
    expectCureError(
      () => conUnisci([], ["cat_1"] as unknown as [string, string], "X"),
      /due righe/i,
    );
  });

  test("unisciSemiAnteprima deduplica per identità canonica mantenendo distinti movie e series", () => {
    const merged = unisciSemiAnteprima(
      [
        { tmdbId: 603, medium: "movie" as const },
        { tmdbId: 1420, medium: "movie" as const },
      ],
      [
        { tmdbId: 603, medium: "movie" as const },
        { tmdbId: 1420, medium: "series" as const },
      ],
    );
    expect(merged).toEqual([
      { tmdbId: 603, medium: "movie" },
      { tmdbId: 1420, medium: "movie" },
      { tmdbId: 1420, medium: "series" },
    ]);
  });
});
