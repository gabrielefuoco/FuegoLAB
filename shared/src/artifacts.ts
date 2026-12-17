/**
 * Artefatti (ticket 182): un **documento** prodotto dall'agente — markdown (che può
 * contenere widget OpenUI, embed, HTML sanificato) o una pagina HTML — che vive nel
 * workspace dell'istanza e che l'agente **registra** passando il path (`save_artifact`).
 *
 * Non è più una spec di widget fissata in tabella (vedi ADR 0002): il file è la verità, la
 * riga in `artifacts` è solo la voce d'indice che lo rende visibile nelle viste.
 *
 * Tre invarianti, tutte nel Core:
 * - il **path** è relativo alla radice del workspace dell'istanza ed è **unico per
 *   istanza**: stesso path = stesso artefatto (`save_artifact` fa upsert);
 * - il file sta **dentro** il workspace e non ne esce (niente `..`, niente path assoluti);
 * - `kind` è dedotto dal file: `.md` → markdown, `.html`/`.htm` → pagina HTML.
 */

/** Le due forme di documento che il motore di resa sa disegnare. */
export type ArtifactKind = "md" | "html";

export const ARTIFACT_KINDS: readonly ArtifactKind[] = ["md", "html"];

export function isArtifactKind(value: unknown): value is ArtifactKind {
  return value === "md" || value === "html";
}

/**
 * Il `kind` di un path, dedotto dall'estensione. `null` = quel file non è un artefatto:
 * un `.csv`, un `.png` o un file senza estensione restano file del workspace.
 */
export function artifactKindFromPath(filePath: string): ArtifactKind | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "md";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  return null;
}

/** Chi ha salvato l'artefatto: una persona o l'agente. */
export type ArtifactCreatorKind = "user" | "agent";

export interface ArtifactDto {
  id: string;
  instanceId: string;
  appId: string;
  /** Percorso del documento, relativo alla radice del workspace (separatori `/`). */
  path: string;
  kind: ArtifactKind;
  title: string;
  createdByKind: ArtifactCreatorKind;
  /** Id dell'utente o dell'agente, a seconda di `createdByKind`. */
  createdBy: string;
  /** Provenienza, non proprietà: se la chat sparisce l'artefatto resta. */
  chatId: string | null;
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601: cambia a ogni upsert sullo stesso path. */
  updatedAt: string;
}

/**
 * `GET /api/artifacts/:id/content` — il documento così com'è su disco.
 *
 * Sta in una rotta sua e non nel DTO: la lista non deve portarsi dietro il testo di dieci
 * documenti, e il file è la verità anche quando l'agente lo riscrive senza ri-registrarlo.
 */
export interface ArtifactContentDto {
  id: string;
  kind: ArtifactKind;
  content: string;
}

/** Tetto del titolo: oltre è un errore del modello, non un artefatto. */
export const ARTIFACT_TITLE_MAX = 120;

/**
 * Tetto del documento servito in lettura (512 KB). Un file più grande resta nel workspace
 * e scaricabile, ma non si apre nel pannello: un documento oltre questa taglia è un altro
 * mestiere (un PDF, un dataset), non una pagina da leggere.
 */
export const ARTIFACT_CONTENT_MAX = 512_000;
