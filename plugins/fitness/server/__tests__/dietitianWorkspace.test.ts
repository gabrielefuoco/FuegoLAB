import { describe, expect, test } from "bun:test";
import { fitnessBackendApp } from "../index";

/**
 * La pagina File del dietista (voce 3 del ticket 159): senza workspace il core gli diceva
 * «questo agente non ha un workspace» — vero come stato, inutile come prodotto, e diverso dal
 * coach che nella stessa app un workspace ce l'ha.
 */
describe("workspace del dietista", () => {
  test("il dietista dichiara un workspace, senza sandbox", async () => {
    const dietitian = fitnessBackendApp.agents["dietitian"];
    expect(dietitian).toBeDefined();
    expect(dietitian?.toolbox?.workspace).toBe(true);
    // Niente comandi: come il coach e il Libraio, scrive note ma non esegue shell.
    expect(dietitian?.toolbox?.sandbox).toBe(false);
  });
});
