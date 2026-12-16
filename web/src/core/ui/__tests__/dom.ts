import { GlobalWindow } from "happy-dom";

/**
 * Un DOM per i test di comportamento.
 *
 * Il contratto **del markup** sta in `render.test.tsx` e non ha bisogno di niente
 * (`renderToStaticMarkup`). Qui serve il contrario: focus, `Tab`, `Escape`, click — cose che si
 * vedono solo con un documento vero.
 *
 * `happy-dom` invece di `jsdom`: una dipendenza sola, niente da compilare, e copre quello che
 * serve (focus, eventi di tastiera). Il pacchetto `@happy-dom/global-registrator` esiste come
 * progetto a parte: qui i globali si copiano a mano, che è quello che farebbe lui.
 *
 * Va importato **prima** di `react-dom/client`: React legge `document` all'import.
 */
if (typeof globalThis.document === "undefined") {
  const finestra = new GlobalWindow({ url: "http://localhost:3000" });
  const globali = globalThis as unknown as Record<string, unknown>;
  const daCopiare = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLButtonElement",
    "HTMLFormElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "Element",
    "Node",
    "NodeFilter",
    "DocumentFragment",
    "Text",
    "Comment",
    "Event",
    "FocusEvent",
    "KeyboardEvent",
    "MouseEvent",
    "PointerEvent",
    "InputEvent",
    "CustomEvent",
    "DOMRect",
    "CSSStyleSheet",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "matchMedia",
    "ResizeObserver",
    "MutationObserver",
    "IntersectionObserver",
  ] as const;

  for (const nome of daCopiare) {
    const valore = (finestra as unknown as Record<string, unknown>)[nome];
    if (valore !== undefined) globali[nome] = valore;
  }
  // `window` deve puntare alla finestra stessa, non a un clone.
  globali.window = finestra;
  globali.document = finestra.document;
}

export const domPronto = true;

// React 19 rifiuta `act` senza questa bandiera: i warning diventano asserzioni fallite nei casi
// in cui il test si aspetta un aggiornamento sincrono.
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
