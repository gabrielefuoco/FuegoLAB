import { useEffect, useRef } from "react";

/**
 * Gli elementi che possono ricevere il focus dentro un contenitore.
 *
 * `:not([disabled])` non basta: `[inert]` e i rami nascosti non sono esclusi, e un elemento
 * invisibile che riceve il focus è peggio di nessun trap. Il filtro su `offsetParent` scarta
 * ciò che non è disegnato.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusabili(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

/**
 * Rende un contenitore davvero modale per la tastiera.
 *
 * Un overlay con `aria-modal="true"` **dichiara** che il resto della pagina è inerte: se il
 * `Tab` continua a uscire, la dichiarazione è falsa e chi naviga da tastiera finisce dietro
 * l'overlay senza accorgersene. Tre cose, nell'ordine in cui servono:
 *
 * 1. il focus entra nel contenitore all'apertura;
 * 2. il `Tab` gira dentro (con `Shift+Tab` al contrario);
 * 3. alla chiusura il focus torna **dov'era** — altrimenti si riparte dall'inizio del documento
 *    e si perde il segno.
 *
 * Il contenitore deve avere `tabIndex={-1}`: serve come destinazione quando non ci sono
 * elementi focusabili (un pannello in caricamento).
 */
export function useFocusTrap<T extends HTMLElement>(
  attivo: boolean,
  onEscape?: () => void,
): React.RefObject<T | null> {
  const contenitoreRef = useRef<T | null>(null);

  useEffect(() => {
    if (!attivo) return;
    const provenienza = document.activeElement as HTMLElement | null;
    const contenitore = contenitoreRef.current;

    const primo = contenitore ? focusabili(contenitore)[0] : null;
    (primo ?? contenitore)?.focus({ preventScroll: true });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onEscape) {
        onEscape();
        return;
      }
      if (e.key !== "Tab" || !contenitore) return;
      const vivi = focusabili(contenitore);
      if (vivi.length === 0) {
        e.preventDefault();
        return;
      }
      const primoEl = vivi[0]!;
      const ultimoEl = vivi[vivi.length - 1]!;
      const attivoOra = document.activeElement as HTMLElement | null;
      const fuori = !contenitore.contains(attivoOra);
      if (e.shiftKey && (attivoOra === primoEl || fuori)) {
        e.preventDefault();
        ultimoEl.focus();
      } else if (!e.shiftKey && (attivoOra === ultimoEl || fuori)) {
        e.preventDefault();
        primoEl.focus();
      }
    };

    // Fase di **capture**: un altro ascoltatore (i devtools di una libreria, un editor) che
    // ferma l'evento in bubbling non deve poter disattivare Escape e il Tab del modale.
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      // Se l'elemento di partenza è sparito (es. il bottone che ha aperto era in una lista
      // appena cambiata), non si ruba il focus: si lascia dov'è.
      if (provenienza?.isConnected) provenienza.focus({ preventScroll: true });
    };
  }, [attivo, onEscape]);

  return contenitoreRef;
}
