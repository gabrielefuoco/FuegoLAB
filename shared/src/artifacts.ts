/**
 * Artefatti: un widget che la persona ha fissato, perché le serve ancora.
 *
 * Tre livelli (DESIGN.md → «Ciclo di vita degli artefatti»):
 * - **turno**: vive nel messaggio, nessuna riga qui;
 * - **personale** (`scope: "user"`): questa riga, visibile solo a chi l'ha fissata;
 * - **generale** (`scope: "global"`): non è una riga per utente, è uno spec nel pacchetto
 *   del plugin — così è versionato in git e uguale per tutti.
 *
 * `library` è indispensabile: una spec è valida **solo** contro la grammatica che l'ha
 * generata. Promuovere un artefatto a un'altra libreria è una rigenerazione, non una
 * conversione.
 */
export type ArtifactScope = "user" | "global";

export type ArtifactLibrary = "chat" | "canvas" | "dashboard";

export interface ArtifactDto {
  id: string;
  appId: string;
  /** Provenienza, non proprietà: se la chat sparisce l'artefatto resta. */
  chatId: string | null;
  messageId: string | null;
  scope: ArtifactScope;
  library: ArtifactLibrary;
  title: string;
  /** Programma OpenUI Lang, così com'era nel messaggio. */
  spec: string;
  /** Titolo mostrato nel pannello: per le generali è quello dichiarato dal plugin. */
  /** `true` se ha sorgenti collegate: i dati si rileggono all'apertura. */
  hasLiveData: boolean;
  /** `null` per le viste generali: non le ha fissate nessuno. */
  pinnedAt: string | null;
  /** `null` per le viste generali. */
  updatedAt: string | null;
}

export interface PinArtifactInput {
  title: string;
  spec: string;
  library?: ArtifactLibrary;
  chatId?: string | null;
  messageId?: string | null;
}

export interface RenameArtifactInput {
  title: string;
}

/**
 * La proposta di una pagina: HITL, non una scrittura.
 *
 * Il secondo livello degli artefatti (DESIGN.md → «Ciclo di vita degli artefatti») è
 * **personale**: la riga `scope='user'` nasce da un gesto della persona («Fissa»), non
 * dall'agente. L'agente può solo *proporre*: scrive una `pending_action` di questo tipo,
 * la card mostra il widget vero, e la riga in `artifacts` esiste solo dopo la conferma.
 *
 * Il perché di un percorso HITL invece di una scrittura silenziosa: fissare è una
 * decisione sulla persona (quella pagina le resta davanti anche dopo la chat), e una
 * pagina con numeri congelati diventa bugiarda al primo dato nuovo. Quindi la proposta
 * è visibile, rifiutabile e — se non legge da `Query(...)` — rifiutata dal tool.
 */
export interface PinPagePayload {
  /** Titolo della pagina, come compare nel pannello degli artefatti. */
  title: string;
  /** Programma OpenUI Lang, con almeno una `Query(...)`: dati freschi all'apertura. */
  spec: string;
}

/** Nome del tipo di azione HITL che propone una pagina (una sola definizione). */
export const PIN_PAGE_ACTION_TYPE = "pin_page";

/**
 * Il segno che una spec legge i dati invece di contenerli.
 *
 * Una pagina sopravvive al turno: se i numeri sono scritti dentro la spec, il primo dato
 * nuovo la rende falsa. Sta qui perché lo usano il tool (che rifiuta la proposta),
 * l'handler (che rifiuta la conferma) e la UI (che non può contraddirli).
 */
export const PIN_PAGE_LIVE_DATA_MARKER = "Query(";

export function hasLiveDataSource(spec: string): boolean {
  return spec.includes(PIN_PAGE_LIVE_DATA_MARKER);
}

export const ARTIFACT_LIBRARIES: readonly ArtifactLibrary[] = ["chat", "canvas", "dashboard"];

/** Tetti: una spec oltre questa dimensione è un errore del modello, non un artefatto. */
export const ARTIFACT_TITLE_MAX = 120;
export const ARTIFACT_SPEC_MAX = 64_000;
