/**
 * Spezza la risposta dell'assistente in **testo** e **widget**.
 *
 * L'agente risponde in prosa e, quando serve, apre un blocco ```openui-lang. Questo modulo
 * è l'unico che sa riconoscere quel confine, quindi non importa React né OpenUI: si testa
 * da solo.
 *
 * Casi che deve reggere, in ordine di frequenza reale:
 * 1. nessun blocco → tutto testo (la maggior parte dei turni);
 * 2. un blocco chiuso → testo, widget, testo;
 * 3. un blocco **ancora aperto** (streaming in corso) → l'ultimo segmento è un widget
 *    parziale: il renderer lo disegna progressivamente, quindi non va trattato come errore;
 * 4. blocchi di codice con un'altra lingua → restano testo (li rende il markdown);
 * 5. blocchi multipli → alternanza.
 */

export type WidgetSegment =
  | { kind: "text"; value: string }
  | { kind: "widget"; value: string; closed: boolean };

const FENCE_OPEN = "```openui-lang";

/** Ritorna i segmenti nell'ordine in cui compaiono, senza segmenti vuoti. */
export function splitFences(text: string): WidgetSegment[] {
  const segments: WidgetSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const open = text.indexOf(FENCE_OPEN, cursor);
    if (open === -1) break;

    // La riga di apertura può portare attributi (` ```openui-lang title=… `): si salta
    // fino a fine riga. Se non c'è un a-capo, il blocco non è ancora iniziato.
    const lineEnd = text.indexOf("\n", open);
    if (lineEnd === -1) break;

    const before = text.slice(cursor, open);
    if (before.trim().length > 0) segments.push({ kind: "text", value: before });

    const close = text.indexOf("```", lineEnd + 1);
    if (close === -1) {
      // Blocco aperto: è streaming, non un errore.
      segments.push({ kind: "widget", value: text.slice(lineEnd + 1), closed: false });
      return segments;
    }

    segments.push({
      kind: "widget",
      value: text.slice(lineEnd + 1, close),
      closed: true,
    });
    cursor = close + 3;
  }

  const rest = text.slice(cursor);
  if (rest.trim().length > 0) segments.push({ kind: "text", value: rest });
  return segments;
}

/** `true` se il testo contiene almeno un blocco widget (chiuso o in corso). */
export function hasWidget(text: string): boolean {
  return text.includes(FENCE_OPEN);
}
