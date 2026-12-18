import { test, expect } from "bun:test";
import "@/core/ui/__tests__/dom";
import { nearestHeadingText } from "../selection";

/**
 * La sezione più vicina a una selezione (ticket 203): il heading che contiene il nodo, o
 * l'ultimo che lo precede nel documento reso. Niente React: è una lettura del DOM.
 */

function montaDocumento(): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = [
    "<h1>Il briefing di oggi</h1>",
    "<p id='intro'>Introduzione senza sezione.</p>",
    "<h2>Le fonti</h2>",
    "<p id='fonti'>Questa fonte parla di una cosa importante.</p>",
    "<h3>Le fonti primarie</h3>",
    "<p id='primarie'>Un'altra riga.</p>",
    "<h2></h2>",
    "<p id='dopo-vuoto'>Dopo un heading vuoto.</p>",
  ].join("");
  document.body.appendChild(container);
  return container;
}

test("il heading che precede la selezione è la sezione", () => {
  const container = montaDocumento();
  expect(nearestHeadingText(container, document.getElementById("fonti")!.firstChild)).toBe(
    "Le fonti",
  );
  expect(nearestHeadingText(container, document.getElementById("primarie")!.firstChild)).toBe(
    "Le fonti primarie",
  );
  // Un heading vuoto non cancella la sezione precedente.
  expect(nearestHeadingText(container, document.getElementById("dopo-vuoto")!.firstChild)).toBe(
    "Le fonti primarie",
  );
  container.remove();
});

test("se la selezione è dentro un heading, la sezione è quel heading", () => {
  const container = montaDocumento();
  const h2 = container.querySelectorAll("h2")[0]!;
  expect(nearestHeadingText(container, h2.firstChild)).toBe("Le fonti");
  container.remove();
});

test("prima del primo heading non c'è sezione; senza nodo nemmeno", () => {
  const container = montaDocumento();
  expect(nearestHeadingText(container, document.getElementById("intro")!.firstChild)).toBe(
    "Il briefing di oggi",
  );
  expect(nearestHeadingText(container, null)).toBeNull();
  container.innerHTML = "<p>Solo prosa.</p>";
  expect(nearestHeadingText(container, container.querySelector("p")!.firstChild)).toBeNull();
  container.remove();
});

/* La toolbar «Spiega / Chiedi all'agente» sta **sotto il blocco** selezionato, non a
 * ridosso della riga selezionata (dove copriva la riga di testo subito sotto). */
const { selectionBlock, selectionToolbarPosition } = await import("../selection");

test("il blocco della selezione è il paragrafo (o la voce, la cella, l'heading)", () => {
  const container = document.createElement("div");
  container.innerHTML =
    "<p id='p'>Testo <em>con</em> enfasi</p><ul><li id='li'>Voce</li></ul><blockquote><p id='q'>Citazione</p></blockquote>";
  expect(
    selectionBlock(container, container.querySelector("p em")!.firstChild),
  ).toBe(container.querySelector("p"));
  expect(selectionBlock(container, container.querySelector("li")!.firstChild)).toBe(container.querySelector("li"));
  // Il più vicino: il paragrafo dentro la citazione, non la citazione intera.
  expect(selectionBlock(container, container.querySelector("blockquote p")!.firstChild)).toBe(container.querySelector("blockquote p"));
  expect(selectionBlock(container, null)).toBeNull();
  expect(selectionBlock(container, container)).toBeNull();
});

test("la toolbar preferisce il fondo del blocco, non la riga sotto la selezione", () => {
  const selezione = { top: 300, bottom: 326, left: 400, width: 120 };
  // Blocco (paragrafo) che finisce a 420: la toolbar va sotto il blocco, non sotto la riga.
  expect(selectionToolbarPosition(selezione, 420, 900)).toEqual({ top: 428, left: 460 });
  // Blocco che esce dal viewport: si va sopra la selezione (44px + 8px di respiro).
  expect(selectionToolbarPosition(selezione, 1200, 900)).toEqual({ top: 248, left: 460 });
  // Senza un blocco riconosciuto: si resta a ridosso della selezione.
  expect(selectionToolbarPosition(selezione, null, 900)).toEqual({ top: 334, left: 460 });
});
