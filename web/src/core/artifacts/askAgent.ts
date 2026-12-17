/**
 * «Chiedi all'agente» da un artefatto (ticket 203): la citazione, il contesto minimo e
 * l'istruzione composti in un messaggio per il composer della chat.
 *
 * Funzione **pura** (quote + contesto → testo): si prova senza montare niente, e il
 * messaggio è un testo qualunque che la persona vede, corregge e invia a mano.
 *
 * V1: la citazione è **testo**, non un puntatore al file — se la lezione viene riscritta,
 * la citazione resta quello che era. Un'eventuale ancora (offset) è nella nebbia.
 */

/** Oltre questa lunghezza la citazione si tronca: un messaggio, non un documento. */
export const ARTIFACT_QUOTE_MAX = 1200;

export interface ArtifactQuestionInput {
  /** Il testo selezionato nel documento. */
  quote: string;
  /** L'artefatto da cui viene: titolo e path sono il contesto minimo. */
  artifact: { title: string; path: string };
  /** Il titolo della sezione (heading) più vicino alla selezione, se c'è. */
  section?: string | null;
  /** L'istruzione: «Spiega questo passaggio», «Chiedi all'agente su questo passaggio». */
  instruction: string;
}

/** Spazi compattati e righe ripulite: la selezione arriva dal DOM e può avere scorie. */
function normalizza(testo: string): string {
  return testo
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((riga) => riga.replace(/[ \t]+$/g, "").trim())
    .join("\n")
    .trim()
    .replace(/\n{3,}/g, "\n\n");
}

/** Il testo come blocco citazione Markdown: ogni riga con `>`, le vuote con `>`. */
export function quoteBlock(quote: string, max: number = ARTIFACT_QUOTE_MAX): string {
  const pulita = normalizza(quote);
  if (!pulita) return "";
  const troncata =
    pulita.length > max ? `${pulita.slice(0, max).trimEnd()}…` : pulita;
  return troncata
    .split("\n")
    .map((riga) => (riga ? `> ${riga}` : ">"))
    .join("\n");
}

/**
 * Il messaggio da lasciare nel composer: istruzione, la citazione in blocco, poi il
 * contesto — l'artefatto (titolo e path) e la sezione più vicina.
 *
 * ```
 * Spiega questo passaggio:
 *
 * > il testo selezionato
 *
 * Artefatto: Prima lezione — lezioni/01-intro.md
 * Sezione: Le fonti
 * ```
 */
export function composeArtifactQuestion(input: ArtifactQuestionInput): string {
  const istruzione = input.instruction.trim().replace(/[:.]+$/, "");
  const citazione = quoteBlock(input.quote);
  const righe: string[] = [];
  if (istruzione) righe.push(`${istruzione}:`);
  if (citazione) {
    if (righe.length > 0) righe.push("");
    righe.push(citazione);
  }
  const contesto: string[] = [];
  const titolo = input.artifact.title.trim();
  const percorso = input.artifact.path.trim();
  if (titolo || percorso) {
    contesto.push(
      `Artefatto: ${titolo}${titolo && percorso ? " — " : ""}${percorso}`.trim(),
    );
  }
  const sezione = (input.section ?? "").replace(/\s+/g, " ").trim();
  if (sezione) contesto.push(`Sezione: ${sezione}`);
  if (contesto.length > 0) {
    if (righe.length > 0) righe.push("");
    righe.push(...contesto);
  }
  return righe.join("\n");
}
