import { describe, expect, test } from "bun:test";
import { normalizePlaceText, placeNameTokens, placeTextTokens } from "../index";

describe("places/text", () => {
  test("normalizePlaceText normalizza accenti latini, tonos greco, maiuscole e punteggiatura", () => {
    expect(normalizePlaceText("  ROSCIOLI  ")).toBe("roscioli");
    expect(normalizePlaceText("Café / Boulangerie — Paris!")).toBe("cafe boulangerie paris");
    expect(normalizePlaceText("Κόρα / Σκουφά 4, Αθήνα")).toBe("κορα σκουφα 4 αθηνα");
    expect(normalizePlaceText("Do Beco Estefânia")).toBe("do beco estefania");
    expect(normalizePlaceText("Bäckerstraße 10")).toBe("backerstraße 10");
    expect(normalizePlaceText("")).toBe("");
  });

  test("placeTextTokens spezza il testo normalizzato senza token vuoti", () => {
    expect(placeTextTokens("Praça da Figueira, 18B")).toEqual([
      "praca",
      "da",
      "figueira",
      "18b",
    ]);
    expect(placeTextTokens("   ---   ")).toEqual([]);
    expect(placeTextTokens("")).toEqual([]);
  });

  test("placeNameTokens estrae token significativi multi-script, ignora parentesi e stopword", () => {
    expect(placeNameTokens("Κόρα / Kora Bakery (Kolonaki)")).toEqual(["κορα", "kora"]);
    expect(placeNameTokens("Overoll Croissanterie")).toEqual(["overoll"]);
    // Se restano solo stopword, mantiene tutti i token ≥ 3 invece di svuotare il risultato.
    expect(placeNameTokens("The Coffee Bakery")).toEqual(["the", "coffee", "bakery"]);
    // Deduplica i token ripetuti fra le parti separate da `/`.
    expect(placeNameTokens("Kora / Kora Cafe")).toEqual(["kora"]);
    expect(placeNameTokens("")).toEqual([]);
  });
});
