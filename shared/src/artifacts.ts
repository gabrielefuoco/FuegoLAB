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

/**
 * Le **proprietà** (ticket 202): il frontmatter YAML in testa al file, stile Obsidian.
 *
 * L'agente le scrive nel file, il Core le legge al momento della registrazione
 * (`save_artifact`) e ne tiene una **copia indicizzata** nella riga: cinque standard —
 * `title`, `date`, `tags`, `status`, `order` — più il frontmatter grezzo, dove restano
 * anche le proprietà delle app. Il file comanda: se cambia a mano senza `save_artifact`,
 * la riga è stantia finché non lo si ri-registra.
 */
export type ArtifactStatus = "bozza" | "pubblicata";

export const ARTIFACT_STATUSES: readonly ArtifactStatus[] = ["bozza", "pubblicata"];

export function isArtifactStatus(value: unknown): value is ArtifactStatus {
  return value === "bozza" || value === "pubblicata";
}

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
  /** La data del documento (frontmatter `date`; se manca, la data di salvataggio). ISO 8601. */
  date: string;
  /** I tag del frontmatter (lista vuota se non ce ne sono). */
  tags: string[];
  /** `status` del frontmatter, o `null` se non dichiarato (o non fra i due valori). */
  status: ArtifactStatus | null;
  /** `order` del frontmatter — il numero che ordina le serie — o `null`. */
  order: number | null;
  /** Il frontmatter grezzo: le cinque standard più le proprietà delle app. */
  frontmatter: Record<string, unknown>;
}

/**
 * La **cartella** di un artefatto: i segmenti del path meno il nome del file, con `/`.
 * `briefings/2026-12-16.md` → `briefings`; `lezioni/01-intro.md` → `lezioni`;
 * un file in radice (`note.md`) → `""`.
 */
export function artifactFolder(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return slash <= 0 ? "" : normalized.slice(0, slash);
}

const FRONTMATTER_OPEN = /^\uFEFF?---[ \t]*\r?\n/;
const FRONTMATTER_BLOCK =
  /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/**
 * Toglie il blocco frontmatter iniziale (`---` … `---`) da un documento, se c'è: quello che
 * resta è ciò che una persona legge.
 *
 * Non interpreta l'YAML (lo fa il server, al salvataggio): qui basta non mostrare il
 * frontmatter come prosa e non cercare l'H1 dentro un commento YAML. Un blocco aperto e
 * mai chiuso **non** si tocca: resta testo, come lo vedrebbe la persona.
 */
export function stripArtifactFrontmatter(source: string): string {
  const match = FRONTMATTER_BLOCK.exec(source);
  if (!match) return source;
  return source.slice(match[0].length);
}

/** C'è un blocco frontmatter in testa al documento? (anche se non chiuso) */
export function hasArtifactFrontmatter(source: string): boolean {
  return FRONTMATTER_OPEN.test(source);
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
