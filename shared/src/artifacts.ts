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

export const ARTIFACT_LIBRARIES: readonly ArtifactLibrary[] = ["chat", "canvas", "dashboard"];

/** Tetti: una spec oltre questa dimensione è un errore del modello, non un artefatto. */
export const ARTIFACT_TITLE_MAX = 120;
export const ARTIFACT_SPEC_MAX = 64_000;
