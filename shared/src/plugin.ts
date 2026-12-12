/**
 * Contratto di un plugin di FuegoLAB.
 *
 * Un plugin è un pacchetto che dichiara **agenti** e, opzionalmente, una **vista
 * laterale** (il pannello). Il core rende la cornice: barra unica, chat, pannello
 * trascinabile con "Espandi" (F), pagine esclusive su telefono, due colonne su tablet.
 *
 * Qui stanno solo le parti senza React e senza database, così lo stesso file è
 * leggibile dal server e dal client. Le parti grafiche stanno nel manifest web
 * (`FrontendAppManifest`), quelle server in `BackendAppDefinition`.
 */
export type WorkspaceLayout = "focus" | "split" | "tabs";

/**
 * Chi disegna la cornice:
 * - `core` (default): header + chat + pannello + barra mobile vengono dal core. Il
 *   plugin dichiara agenti e contenuto del pannello e non riscrive niente.
 * - `custom`: il plugin disegna la sua interfaccia e può non usare affatto la chat
 *   (per esempio un agente che è solo una dashboard). Resta responsabile di stile,
 *   responsive e temi.
 */
export type AppFrameMode = "core" | "custom";

export interface PluginAgentMeta {
  id: string;
  name: string;
  badgeLabel?: string;
  description: string;
  /**
   * `any`: l'agente ha la shell, quindi può trattare qualsiasi formato — nessun filtro
   * in upload. `list` (default): vale la lista dei tipi ammessi. Il server controlla il
   * toolbox, questo campo serve solo al selettore di file nel browser.
   */
  attachments?: "list" | "any";
  /** Ha un workspace su disco: il pannello File del core si mostra da solo. */
  workspace?: boolean;
}

/**
 * Confine dichiarato di un plugin: quali tabelle SQL e quali rotte gli appartengono.
 *
 * Non è un'imposizione retroattiva: i plugin storici dichiarano i prefissi che già
 * usano (`books`, `fitness_`/`workout`/…), i plugin nuovi nascono con un prefisso unico
 * (`notes_`). Il core verifica le dichiarazioni all'avvio e rifiuta chi esce dal confine.
 *
 * I prefissi sono "startsWith": una tabella `notes_entries` rispetta `notes_`,
 * una rotta `/notes/:id` rispetta `/notes`.
 */
export interface PluginCapabilities {
  /** Prefisso obbligatorio delle tabelle SQL del plugin (uno o più, per i nomi storici). */
  tablePrefix: string | readonly string[];
  /**
   * Prefisso obbligatorio delle rotte montate sotto `/api` (uno o più: `fitness` monta
   * `/fitness`, `/gym` e `/diet`). Il **primo** è il principale e deve valere `/<id>`.
   */
  routePrefix: string | readonly string[];
  /**
   * Bridge di sola lettura dichiarati verso altri plugin: documentati e verificabili
   * (`crossReadDeps: ["fitness"]`). Il core rifiuta dipendenze verso plugin assenti.
   */
  crossReadDeps?: readonly string[];
  /**
   * Superficie generata (DESIGN.md): quale libreria il plugin accende, quali sorgenti
   * dati i widget possono leggere a runtime e quali scritture possono invocare.
   * Assente = gli agenti del plugin non generano UI.
   */
  ui?: PluginUiCapability;
}

/** Le librerie di OpenUI: una per superficie, non tutte insieme (costano prompt). */
export type UiLibraryId = "chat" | "canvas" | "dashboard";

/**
 * Una sorgente dati che un widget può referenziare a runtime (`kind: "query"`).
 * `route` è una rotta **del plugin**: relativa al suo `routePrefix` (`/recent` →
 * `/api/studio/recent`) oppure già prefissata (`/books` → `GET /api/books`). Il core non
 * inventa destinazioni: una query non può leggere fuori dal plugin.
 */
export interface PluginUiQuery {
  /** Nome usato nello spec del widget (`Query("library", …)`). */
  name: string;
  /** Rotta che risponde, dentro il `routePrefix` del plugin (es. `/recent` o `/books`). */
  route: string;
  /** Cosa restituisce, in una frase: finisce nel prompt come descrizione del tool. */
  description: string;
}

/**
 * Cosa un plugin può far generare, e con quali confini.
 *
 * Regola (DESIGN.md → «Scritture e letture»): **il plugin dichiara, il modello compone.**
 * Le letture stanno in `queries`, le scritture in `actions`; il modello sceglie *quale*,
 * mai *dove*: nessuna destinazione è output del modello.
 */
/**
 * Quanto vocabolario riceve l agente.
 *
 * - `full` (default): tutte le 83 firme — ~23,5 kB da leggere quando disegna.
 * - `minimal`: il sottoinsieme che copre testo, card, tabelle, grafici, form e liste
 *   — ~7 kB. Un agente che deve mostrare i libri non ha bisogno di scegliere fra
 *   caroselli, modali e date picker: meno scelta è anche meno errore.
 */
export type UiPreset = "minimal" | "full";

export interface PluginUiCapability {
  library: UiLibraryId;
  /** Default: `full` (comportamento storico). */
  preset?: UiPreset;
  queries?: readonly PluginUiQuery[];
  /** Nomi delle azioni di scrittura: lo schema è validato lato server dal plugin. */
  actions?: readonly string[];
}

/** Normalizza un prefisso singolo o una lista in una lista non vuota. */
export function toPrefixList(
  value: string | readonly string[] | undefined,
): string[] {
  if (value === undefined) return [];
  const list = typeof value === "string" ? [value] : [...value];
  return list.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

/** `true` se `name` rispetta almeno uno dei prefissi dichiarati. */
export function matchesPrefix(
  name: string,
  prefixes: readonly string[],
): boolean {
  return prefixes.some((prefix) => name.startsWith(prefix));
}

export interface PluginMeta {
  id: string;
  name: string;
  tagline: string;
  basePath: string;
  accent: string;
  /** La vista laterale è prevista? Quando `false` il core non mostra il segmented. */
  hasPanel: boolean;
  layout: WorkspaceLayout;
  frame: AppFrameMode;
  agents: PluginAgentMeta[];
  /** Tabelle e rotte di proprietà esclusiva del plugin (verificate dal core). */
  capabilities: PluginCapabilities;
}
