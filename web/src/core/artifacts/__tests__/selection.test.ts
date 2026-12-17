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
