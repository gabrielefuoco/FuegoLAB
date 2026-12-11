/**
 * Contratto di un plugin di Personal OS.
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
}
