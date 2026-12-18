import { describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { COMPOSER_MAX_HEIGHT, fitComposerHeight } from "../ChatWorkspace";

/**
 * L'altezza del composer. Il caso che conta è quello misurato dal vivo: la bozza
 * iniettata dagli Artefatti («Spiega», «Chiedi all'agente», «Modifica in chat») arriva
 * mentre la chat è `hidden`: `scrollHeight` vale 0, e scrivere `height: 0px` lasciava il
 * testo nel campo ma invisibile. Quando la chat torna a schermo si ricalcola.
 */
function campoFinto(scrollHeight: number): HTMLTextAreaElement {
  return { style: { height: "" }, scrollHeight } as unknown as HTMLTextAreaElement;
}

describe("fitComposerHeight", () => {
  test("campo vuoto: nessuna altezza scritta", () => {
    const el = campoFinto(64);
    el.style.height = "20px";
    fitComposerHeight(el, "");
    expect(el.style.height).toBe("");
  });

  test("testo: una riga, e oltre il massimo si ferma al tetto", () => {
    const corto = campoFinto(36);
    fitComposerHeight(corto, "ciao");
    expect(corto.style.height).toBe("36px");

    const lungo = campoFinto(400);
    fitComposerHeight(lungo, "una bozza\nmolto\nlunga");
    expect(lungo.style.height).toBe(`${COMPOSER_MAX_HEIGHT}px`);
  });

  test("chat nascosta (scrollHeight 0): non si scrive 0px, il campo resta visibile", () => {
    const nascosto = campoFinto(0);
    fitComposerHeight(nascosto, "Spiega questo passaggio:\n\n> Executive summary");
    expect(nascosto.style.height).toBe("");
    // Tornata a schermo la misura è reale: l'altezza si adatta al testo.
    const aSchermo = campoFinto(128);
    fitComposerHeight(aSchermo, "Spiega questo passaggio:\n\n> Executive summary");
    expect(aSchermo.style.height).toBe("128px");
  });

  test("elemento assente: nessun errore", () => {
    fitComposerHeight(null, "testo");
    fitComposerHeight(undefined, "testo");
  });
});
