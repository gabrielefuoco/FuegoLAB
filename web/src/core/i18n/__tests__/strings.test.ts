import { describe, expect, test } from "bun:test";
import { lookupString, STRINGS_IT, t, type StringKey } from "../strings.it";

describe("strings.it catalog (pure)", () => {
  test("tutte le chiavi rispettano al massimo due livelli e sono stringhe non vuote", () => {
    for (const [ns, group] of Object.entries(STRINGS_IT)) {
      expect(ns.includes(".")).toBe(false);
      for (const [key, value] of Object.entries(group)) {
        expect(key.includes(".")).toBe(false);
        expect(typeof value).toBe("string");
        expect(value.length > 0).toBe(true);
      }
    }
  });

  test("t() risolve chiavi esistenti e interpola i parametri", () => {
    expect(t("chat.placeholder")).toBe("Messaggio…");
    expect(t("hitl.batchConfirm", { count: 3 })).toBe("Conferma tutti (3)");
    expect(t("books.changeEdition", { count: 2 })).toBe("Cambia edizione (2)");
  });

  test("il namespace film è presente nel catalogo e risolve template con segnaposti (D20)", () => {
    expect(STRINGS_IT.film).toBeDefined();
    expect(t("film.appName")).toBe("YACA");
    expect(t("film.defaultInstanceName")).toBe("Cinema");
    expect(t("film.signalsAfterWarningPlural", { count: 4 })).toContain("4");
    expect(t("film.rowsTruncatedNotice", { shown: 10, total: 24 })).toBe(
      "Mostrate le prime 10 righe su 24.",
    );
    expect(t("film.tagliatiIta")).toBe("Solo ITA");
    expect(t("film.apiConnectError")).toBe("Impossibile collegare l'account YACA.");
  });

  test("chiave mancante restituisce fallback visibile senza lanciare eccezioni", () => {
    expect(lookupString(STRINGS_IT, "chat.nonEsiste")).toBe(
      "[chat.nonEsiste]",
    );
    expect(lookupString(STRINGS_IT, "missingNamespace.key")).toBe(
      "[missingNamespace.key]",
    );
    expect(lookupString(STRINGS_IT, "malformed")).toBe("[malformed]");
    expect(t("chat.chiaveMancante" as StringKey)).toBe(
      "[chat.chiaveMancante]",
    );
  });
});
