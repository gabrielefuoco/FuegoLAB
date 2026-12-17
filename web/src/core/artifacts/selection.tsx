import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/core/i18n/strings.it";
import { Button } from "@/core/ui";

/**
 * La selezione di testo in un artefatto → «chiedi all'agente» (ticket 203).
 *
 * Vale per **tutti gli artefatti markdown** (briefing, lezione, digest): è un gesto del
 * renderer, non di un'app. Non vale per la chat (il testo lì è già nella conversazione) né
 * per le pagine HTML (stanno in un `iframe` sandbox: la selezione non si legge da fuori).
 *
 * Alla selezione compare un'azione **discreta** — «Spiega» e «Chiedi all'agente» — vicino
 * al testo scelto; al click il testo e il contesto (artefatto, sezione più vicina) vanno a
 * chi ci chiama, che apre la chat con la bozza nel composer. Il gesto non invia niente.
 *
 * Su touch la selezione è fragile: l'azione compare anche lì (il `selectionchange` arriva
 * dopo il rilascio della maniglia), ma il gesto che conta resta quello con mouse o
 * tastiera; nessun tentativo di disegnare maniglie di selezione nostre.
 */

export type ArtifactAskKind = "explain" | "ask";

export interface ArtifactSelection {
  quote: string;
  /** Il titolo del heading più vicino **prima** della selezione (o quello che la contiene). */
  section: string | null;
}

const DOCUMENT_POSITION_FOLLOWING = 4;

/**
 * Il titolo della sezione più vicina alla selezione: il heading (`h1`–`h6`) che contiene il
 * nodo, oppure l'ultimo che lo precede nel documento; `null` se non ce n'è nessuno.
 *
 * Si guarda il **DOM reso** (non il markdown): è quello che la persona vede, e un heading
 * dentro un widget o in un blocco di codice non è una sezione del documento.
 */
export function nearestHeadingText(
  container: HTMLElement,
  node: Node | null,
): string | null {
  if (!node) return null;
  let trovato: string | null = null;
  for (const heading of container.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const testo = (heading.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!testo) continue;
    if (heading.contains(node)) return testo;
    // `heading` precede `node` nel documento → è il candidato più recente.
    if (heading.compareDocumentPosition(node) & DOCUMENT_POSITION_FOLLOWING) {
      trovato = testo;
    }
  }
  return trovato;
}

export interface ArtifactSelectionActionProps {
  children: ReactNode;
  /** Chiamato al click su «Spiega» / «Chiedi all'agente». Assente = nessuna azione. */
  onAsk: (selection: ArtifactSelection, kind: ArtifactAskKind) => void;
}

interface SelectedState extends ArtifactSelection {
  top: number;
  left: number;
}

export function ArtifactSelectionAction({
  children,
  onAsk,
}: ArtifactSelectionActionProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<SelectedState | null>(null);

  const aggiorna = useCallback(() => {
    const container = containerRef.current;
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelected(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) {
      setSelected(null);
      return;
    }
    const quote = selection.toString().trim();
    if (!quote) {
      setSelected(null);
      return;
    }
    const rect =
      typeof range.getBoundingClientRect === "function"
        ? range.getBoundingClientRect()
        : null;
    setSelected({
      quote,
      section: nearestHeadingText(container, range.startContainer),
      top: rect ? rect.bottom : 0,
      left: rect ? rect.left + rect.width / 2 : 0,
    });
  }, []);

  useEffect(() => {
    document.addEventListener("selectionchange", aggiorna);
    return () => document.removeEventListener("selectionchange", aggiorna);
  }, [aggiorna]);

  const scegli = (kind: ArtifactAskKind) => {
    if (!selected) return;
    onAsk({ quote: selected.quote, section: selected.section }, kind);
    setSelected(null);
    // La selezione ha fatto il suo lavoro: si toglie, o resterebbe evidenziata tornando qui.
    if (typeof window.getSelection === "function") {
      window.getSelection()?.removeAllRanges();
    }
  };

  return (
    <div ref={containerRef} onMouseUp={aggiorna} onKeyUp={aggiorna}>
      {children}
      {selected ? (
        <div
          role="toolbar"
          aria-label={t("artifactAsk.actionAria")}
          style={{
            position: "fixed",
            top: selected.top + 8,
            left: selected.left,
            transform: "translateX(-50%)",
          }}
          className="z-50 flex items-center gap-1 rounded-pill bg-surface p-1 shadow-panel ring-1 ring-subtle"
        >
          <Button size="sm" variant="soft" onClick={() => scegli("explain")}>
            {t("artifactAsk.explain")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => scegli("ask")}>
            {t("artifactAsk.ask")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
