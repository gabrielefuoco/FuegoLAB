import type { ComponentType } from "react";
import type { ChatSummary } from "@fuegolab/shared/apps";

/**
 * La cornice nuova (13/12/2026): regole pure, senza React.
 *
 * Sta qui tutto ciò che si può sbagliare senza vederlo — la forma dell'URL, il clamp della
 * larghezza, il raggruppamento per giorno, la chiave di `localStorage` — così un test lo
 * prende senza montare un browser. I componenti (`AppSidebar` — colonna, striscia e rail sono lo stesso componente — `FilePage`,
 * `SettingsDialog`) leggono soltanto.
 *
 * Le tre decisioni che queste funzioni difendono:
 * 1. l'URL è la navigazione (`/books/libreria`, `/books/artifacts`, `/books/chat/<id>`,
 *    `/fitness/i/<istanza>/a/<agente>` — ticket 175);
 * 2. la larghezza del pannello si **clampa** al mount e al resize, o un 720 salvato su un
 *    1024 mangia la chat;
 * 3. il `localStorage` è chrome del **dispositivo e dell'account**: la chiave porta lo `userId`.
 */

/** Sotto 300 px il pannello non mostra niente di utile. */
export const PANEL_MIN = 320;
/** Oltre questa larghezza il pannello non è più «di fianco»: si usa il tutto schermo. */
export const PANEL_MAX = 640;
export const PANEL_DEFAULT = 420;
/**
 * Larghezza minima che deve restare alla chat accanto al pannello. **460**, non 320: a 320 la
 * chat c'è ma il widget dentro di lei è largo 224 px, sotto il min-content di una tabella.
 */
export const CHAT_MIN = 460;
/** Larghezza della cronologia espansa: serve a capire se chiuderla libera abbastanza spazio. */
export const SIDEBAR_WIDTH = 264;
/** Sotto questa larghezza di colonna il pannello non sta di fianco: diventa una superficie sopra. */
export const SPLIT_THRESHOLD = PANEL_MIN + CHAT_MIN + 1;

/**
 * Le tre voci della pillola. `panel` = chat **più** pannello affiancato.
 *
 * Il terzo pannello è **Artefatti** (ticket 183): i File del workspace non sono più una
 * superficie, si raggiungono dalle impostazioni. `file` e `FileTab` non esistono più: un URL
 * vecchio (`/books/file`, `/books/file/artefatti`) ricade sulla chat, senza crash.
 */
export type ShellSurface = "chat" | "panel" | "artifacts";

export interface ShellRoute {
  surface: ShellSurface;
  /** Chat aperta. `null` = la più recente (o nessuna). */
  chatId: string | null;
  /**
   * Agente scelto **esplicitamente** (`/books/a/<agentId>`). Con una chat aperta è
   * `null`: l'agente si deriva da `chat.agentId`, che è il dato vero. Non è una terza
   * fonte di stato, è la parte di URL che manca quando la chat non c'è.
   */
  agentId: string | null;
  /**
   * Istanza scelta **esplicitamente** (`/fitness/i/<instanceId>`). Con una sola istanza —
   * o con l'istanza di default non ancora materializzata — resta `null`: il livello
   * istanza salta e l'URL è quello di sempre (`/fitness/a/dietitian`).
   */
  instanceId: string | null;
}

export const CHAT_ROUTE: ShellRoute = {
  surface: "chat",
  chatId: null,
  agentId: null,
  instanceId: null,
};

/** Prefisso dell'agente nell'URL: `/books/a/dietitian`. `a` non è mai una superficie. */
export const AGENT_SEGMENT = "a";
/** Segmento della superficie Artefatti: `/books/artifacts` (ticket 183). */
export const ARTIFACTS_SEGMENT = "artifacts";
/** Prefisso dell'istanza nell'URL: `/trips/i/<instanceId>`. `i` non è mai una superficie. */
export const INSTANCE_SEGMENT = "i";

/** Lo spazio che il pannello può occupare, lasciando `CHAT_MIN` alla chat. */
export function panelMaxWidth(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return PANEL_MAX;
  return Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(containerWidth - CHAT_MIN - 1)));
}

export type PanelMode = "split" | "overlay";

export interface DerivedPanelLayout {
  /** `split` = affiancato alla chat; `overlay` = sopra la chat, con il suo backdrop. */
  mode: PanelMode;
  /** La larghezza **disegnata**, derivata dalla finestra. Mai scritta nello storage. */
  effectiveWidth: number;
  /** Il massimo trascinabile adesso. */
  maxWidth: number;
  /**
   * `true` quando lo split sta in piedi solo chiudendo la cronologia: è un flag **volatile**,
   * non tocca `localStorage` (la preferenza dell'utente resta quella che ha scelto).
   */
  autoCollapseSidebar: boolean;
}

/**
 * Larghezza del pannello e modalità, **derivate** dalla finestra.
 *
 * Due valori diversi che il codice confondeva in uno: l'**intenzione** dell'utente (persistita,
 * cambia solo con un gesto) e la **vista** (calcolata al render). Persistere la vista produceva
 * un cricchetto: 720 → 1024 → 408 → 768 → 300, e la larghezza scelta non tornava più.
 */
export function resolvePanelLayout(input: {
  preferredWidth: number;
  contentWidth: number;
  sidebarExpanded: boolean;
  isDesktop: boolean;
  panelOpen: boolean;
}): DerivedPanelLayout {
  const { preferredWidth, contentWidth, sidebarExpanded, isDesktop, panelOpen } = input;
  const intent = Number.isFinite(preferredWidth)
    ? Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(preferredWidth)))
    : PANEL_DEFAULT;

  // Telefono: il pannello è una vista piena, la chat non resta dietro a 0 px.
  if (!isDesktop) {
    return { mode: "overlay", effectiveWidth: intent, maxWidth: PANEL_MAX, autoCollapseSidebar: false };
  }
  // Primo render, prima che il `ResizeObserver` abbia misurato: si usa l'intenzione.
  if (contentWidth <= 0) {
    return { mode: "split", effectiveWidth: intent, maxWidth: PANEL_MAX, autoCollapseSidebar: false };
  }

  let available = contentWidth;
  let autoCollapseSidebar = false;
  if (panelOpen && available < SPLIT_THRESHOLD && sidebarExpanded) {
    // Chiudere la cronologia libera 240 px: se bastano, è meglio che rinunciare allo split.
    if (available + SIDEBAR_WIDTH >= SPLIT_THRESHOLD) {
      available += SIDEBAR_WIDTH;
      autoCollapseSidebar = true;
    }
  }

  if (available < SPLIT_THRESHOLD) {
    return { mode: "overlay", effectiveWidth: intent, maxWidth: PANEL_MAX, autoCollapseSidebar: false };
  }

  const maxWidth = Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.floor(available - CHAT_MIN - 1)));
  return {
    mode: "split",
    effectiveWidth: Math.min(maxWidth, intent),
    maxWidth,
    autoCollapseSidebar,
  };
}

/**
 * Clamp del pannello: `min(salvata, spazio − minimoChat)`, mai sotto `PANEL_MIN`.
 * Un valore non finito (storage corrotto) ricade sul default già clampato.
 */
export function clampPanelWidth(px: number, containerWidth = 0): number {
  const max = panelMaxWidth(containerWidth);
  if (!Number.isFinite(px) || px <= 0) return Math.min(PANEL_DEFAULT, max);
  return Math.min(max, Math.max(PANEL_MIN, Math.round(px)));
}

/**
 * Il segmento del pannello nell'URL viene dall'etichetta che il plugin gli dà
 * (`Libreria` → `libreria`, `Allenamento` → `allenamento`): l'URL resta leggibile e il core
 * non conosce il nome di nessuna app.
 */
export function panelSegment(label: string): string {
  const slug = label
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "pannello";
}

/** Un pannello per le regole pure: basta l'etichetta (lo slug ne deriva). */
export interface PanelLabelLike {
  label: string;
}

/**
 * I segmenti d'URL che valgono «superficie pannello» in un'app (ticket 195): quello del
 * pannello **condiviso** del plugin (se il `RootComponent` ne passa uno) più quello di ogni
 * pannello dichiarato da un **agente**. Il parser li deve conoscere **prima** di sapere
 * quale agente è attivo — l'agente si legge proprio dall'URL (`/a/<id>`).
 *
 * Con un solo pannello la lista ha un solo elemento (o nessuno): l'URL resta quello di
 * sempre. Due etichette con lo stesso segmento si riducono a uno: l'agente nell'URL
 * disambigua.
 */
export function panelSlugs<A extends { panel?: PanelLabelLike }>(
  pluginPanel: PanelLabelLike | null | undefined,
  agents: readonly A[],
): string[] {
  const labels = [
    ...(pluginPanel ? [pluginPanel.label] : []),
    ...agents.flatMap((agent) => (agent.panel ? [agent.panel.label] : [])),
  ];
  return [...new Set(labels.map(panelSegment))];
}

export interface ActivePanel<A, P> {
  /** L'etichetta del pannello mostrato: quella dell'agente, o quella condivisa del plugin. */
  label: string;
  /** L'agente che lo dichiara, quando il pannello è **suo**. */
  agent: A | null;
  /** Il pannello **condiviso** del plugin, quando l'agente non ne dichiara uno. */
  shared: P | null;
}

/**
 * Il pannello che la cornice mostra (ticket 195), deciso dall'**agente attivo**:
 *
 * - l'agente dichiara un `panel` → si mostra quello (`agent` valorizzato);
 * - l'agente non ne dichiara uno → il pannello **condiviso** del plugin, quello che il
 *   `RootComponent` passa alla cornice (`shared`: è l'eccezione, il caso di Fitness e Libri);
 * - nessuno dei due → `null`, niente pannello (come oggi con `hasPanel: false`).
 *
 * Etichetta e slug sono **per-agente** quando il pannello è dell'agente, **del plugin**
 * quando è condiviso: sono quelle del pannello che si vede davvero. L'agente nell'URL
 * (`/a/<id>/<slug>`) disambigua due pannelli con lo stesso segmento.
 */
export function activePanel<
  A extends { id: string; panel?: PanelLabelLike },
  P extends PanelLabelLike,
>(
  agents: readonly A[],
  activeAgentId: string | null | undefined,
  pluginPanel: P | null | undefined,
): ActivePanel<A, P> | null {
  const agent = agents.find((entry) => entry.id === activeAgentId && entry.panel) ?? null;
  if (agent?.panel) return { label: agent.panel.label, agent, shared: null };
  if (pluginPanel) return { label: pluginPanel.label, agent: null, shared: pluginPanel };
  return null;
}

/** Percorso sotto `basePath` → stato della cornice. */
export function parseShellPath(sub: string, panelSlug: string | readonly string[]): ShellRoute {
  const slugs = typeof panelSlug === "string" ? [panelSlug] : panelSlug;

  const segments = sub
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  // `/i/<istanza>` e `/a/<agente>` sono **prefissi**, non superfici: si consumano prima di
  // leggere il resto, così un agente o un'istanza che si chiamano `file` o `chat` non
  // diventano mai una pagina. In qualunque ordine (`/i/x/a/y/...` o `/a/y/i/x/...`): il
  // percorso canonico è istanza poi agente, ma leggere l'altro non costa niente.
  let instanceId: string | null = null;
  let agentId: string | null = null;
  let rest = segments;
  while (
    rest.length >= 2 &&
    (rest[0] === INSTANCE_SEGMENT || rest[0] === AGENT_SEGMENT)
  ) {
    const [kind, value, ...tail] = rest;
    if (kind === INSTANCE_SEGMENT) instanceId ??= value!;
    else agentId ??= value!;
    rest = tail;
  }
  const [first, second] = rest;

  // La superficie Artefatti (ticket 183): `/artifacts`. Un vecchio `/file` o
  // `/file/artefatti` non è più una superficie e ricade sulla chat, come qualunque
  // percorso sconosciuto.
  if (first === ARTIFACTS_SEGMENT) {
    return { surface: "artifacts", chatId: null, agentId, instanceId };
  }
  if (first === "chat") {
    return { surface: "chat", chatId: second ?? null, agentId, instanceId };
  }
  if (first !== undefined && slugs.includes(first)) {
    return { surface: "panel", chatId: null, agentId, instanceId };
  }
  return { ...CHAT_ROUTE, agentId, instanceId };
}

/**
 * Stato della cornice → percorso completo, `basePath` compreso.
 *
 * L'agente finisce nell'URL **solo quando la chat non c'è** (o si è su File/pannello):
 * con una chat aperta l'agente si deriva da lei, e ripeterlo sarebbe una seconda verità
 * che può divergere.
 */
export function shellPath(basePath: string, panelSlug: string, route: ShellRoute): string {
  const base = basePath.replace(/\/+$/, "");
  const istanza = route.instanceId
    ? `/${INSTANCE_SEGMENT}/${encodeURIComponent(route.instanceId)}`
    : "";
  const agente = route.agentId ? `/${AGENT_SEGMENT}/${encodeURIComponent(route.agentId)}` : "";
  if (route.surface === "panel") return `${base}${istanza}${agente}/${panelSlug}`;
  if (route.surface === "artifacts") {
    return `${base}${istanza}${agente}/${ARTIFACTS_SEGMENT}`;
  }
  // L'istanza resta anche con la chat aperta: a differenza dell'agente non si deriva da
  // `chat`, quindi toglierla dall'URL la farebbe perdere a ogni reload.
  if (route.chatId) return `${base}${istanza}/chat/${encodeURIComponent(route.chatId)}`;
  return `${base}${istanza}${agente}` || "/";
}

/** Il percorso che il router ci ha dato, senza il `basePath` dell'app. */
export function subPath(pathname: string, basePath: string): string {
  const base = basePath.replace(/\/+$/, "");
  if (!base) return pathname;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
}

/**
 * Il chrome del dispositivo. La **superficie** non sta qui: è navigazione, vive nell'URL.
 * Un vecchio storage che portava anche `surface: "file"` o `fileTab` viene letto lo stesso —
 * quei campi si ignorano, non sono più una preferenza (ticket 183).
 */
export interface ShellPrefs {
  collapsed: boolean;
  panelWidth: number;
}

export const SHELL_STORE_PREFIX = "fuegolab:shell:";

/** Chrome del dispositivo **per account**: due utenti sullo stesso browser non si scambiano il layout. */
export function shellStoreKey(userId: string, appId: string): string {
  return `${SHELL_STORE_PREFIX}${userId}:${appId}`;
}

/** `localStorage` può mancare (SSR, finestra in incognito con lo storage negato). */
function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readShellPrefs(userId: string, appId: string): ShellPrefs {
  const fallback: ShellPrefs = { collapsed: false, panelWidth: PANEL_DEFAULT };
  const store = storage();
  if (!store) return fallback;
  try {
    const raw = store.getItem(shellStoreKey(userId, appId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ShellPrefs>;
    /*
     * Si legge l'**intenzione**, non la si corregge: il numero salvato è quello che l'utente ha
     * scelto, e solo `resolvePanelLayout` decide quanto disegnarne. Clampare qui significava
     * riscrivere lo storage senza un gesto — metà del cricchetto stava in questa riga.
     * Resta la sola validazione: un numero finito e positivo, o il default.
     */
    const width =
      typeof parsed.panelWidth === "number" && Number.isFinite(parsed.panelWidth) && parsed.panelWidth > 0
        ? Math.round(parsed.panelWidth)
        : PANEL_DEFAULT;
    return { collapsed: parsed.collapsed === true, panelWidth: width };
  } catch {
    return fallback;
  }
}

export function writeShellPrefs(userId: string, appId: string, prefs: ShellPrefs): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(shellStoreKey(userId, appId), JSON.stringify(prefs));
  } catch {
    // storage pieno o negato: la cornice resta usabile, perde solo la memoria
  }
}

/** La forma minima di un agente per queste regole: il manifest ne dichiara di più. */
export interface AgentLike {
  id: string;
  name?: string;
  badgeLabel?: string;
  /** Icona del dominio, dichiarata dal plugin. Senza, la striscia mostra l'iniziale. */
  icon?: ComponentType<{ className?: string }>;
}

/**
 * L'agente con quell'id, o **il primo** se non esiste.
 *
 * Un URL vecchio (`/app/a/agente-rimosso`) non deve rompere la cornice: si mostra il
 * primo agente come se il segmento non ci fosse.
 */
export function resolveAgentId(
  agents: readonly AgentLike[],
  wanted: string | null | undefined,
): string | null {
  const primo = agents[0]?.id ?? null;
  if (!wanted) return primo;
  return agents.some((agent) => agent.id === wanted) ? wanted : primo;
}

/**
 * Chi è l'agente attivo, in ordine di autorevolezza: **la chat aperta**, poi l'**URL**
 * (`/a/<id>`), poi il **`localStorage`** (l'ultimo usato), poi il primo del manifest.
 *
 * Nessun candidato è un quarto posto dove vive lo stato: sono le fonti di prima, lette
 * una dopo l'altra. Un id che il manifest non conosce viene saltato (e alla peggio si
 * finisce sul primo), mai un crash.
 */
export function pickActiveAgentId(
  agents: readonly AgentLike[],
  choice: {
    chatAgentId?: string | null;
    routeAgentId?: string | null;
    storedAgentId?: string | null;
  },
): string | null {
  for (const candidate of [choice.chatAgentId, choice.routeAgentId, choice.storedAgentId]) {
    if (candidate && agents.some((agent) => agent.id === candidate)) return candidate;
  }
  return agents[0]?.id ?? null;
}

/** L'etichetta che la top bar mostra: `badgeLabel`, altrimenti il nome. */
export function agentBadgeLabel(
  agents: readonly AgentLike[],
  agentId: string | null | undefined,
): string | null {
  const agent = agents.find((a) => a.id === agentId);
  return agent ? (agent.badgeLabel ?? agent.name ?? null) : null;
}

/** La lettera del bottone dell'agente: la prima del nome (o dell'id), mai un `?` vuoto. */
export function agentInitial(agent: AgentLike): string {
  const sorgente = (agent.name ?? agent.id).trim();
  return sorgente.charAt(0).toUpperCase() || "?";
}

/**
 * Il rail degli agenti si mostra **solo** con più di un agente: con un agente solo è una
 * colonna da 56 px che non fa niente (libri, file).
 */
export function agentRailVisible(agents: readonly AgentLike[]): boolean {
  return agents.length > 1;
}

export const AGENT_STORE_PREFIX = "fuegolab:agent:";

/** L'ultimo agente usato, per account e app: due utenti non se lo scambiano. */
export function agentStoreKey(userId: string, appId: string): string {
  return `${AGENT_STORE_PREFIX}${userId}:${appId}`;
}

export function readStoredAgent(userId: string, appId: string): string | null {
  const store = storage();
  if (!store) return null;
  try {
    return store.getItem(agentStoreKey(userId, appId)) || null;
  } catch {
    return null;
  }
}

export function writeStoredAgent(userId: string, appId: string, agentId: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(agentStoreKey(userId, appId), agentId);
  } catch {
    // storage pieno o negato: si perde solo la memoria dell'ultimo agente
  }
}

// ── istanze (ticket 175) ─────────────────────────────────────────────────────

/** La forma minima di un'istanza per queste regole: l'API ne dichiara di più. */
export interface InstanceAgentLike {
  agentId: string;
  /** Nome dato all'agente **in questa istanza**; `null` = quello del manifest. */
  name?: string | null;
  sort?: number;
}

export interface InstanceLike {
  id: string;
  name: string;
  agents: readonly InstanceAgentLike[];
}

/**
 * In che fase è l'app rispetto alle sue istanze:
 *
 * - `loading`: l'app **non ha** un'istanza di default e la lista non è ancora arrivata —
 *   meglio un'attesa breve che montare una chat per un'istanza che non esiste;
 * - `empty`: nessuna istanza e nessun default — si invita a creare la prima (Viaggi);
 * - `ready`: c'è qualcosa da mostrare, o l'app ha un default che il server creerà all'uso
 *   (Libri, Fitness: si comportano come prima anche prima che la lista arrivi).
 */
export type InstancePhase = "loading" | "empty" | "ready";

export function instancePhase(
  instances: readonly InstanceLike[] | undefined,
  hasDefaultInstance: boolean,
): InstancePhase {
  if (instances === undefined) return hasDefaultInstance ? "ready" : "loading";
  if (instances.length === 0) return hasDefaultInstance ? "ready" : "empty";
  return "ready";
}

/**
 * Il livello istanza nel rail esiste quando le istanze sono **più d'una**, o quando l'app
 * non ha un'istanza di default (il viaggio, la materia: l'istanza *è* il contenuto, e il
 * «+» deve restare a portata anche con un'istanza sola).
 *
 * Con un default e una sola istanza (Libri, Fitness) salta: il rail mostra gli agenti come
 * prima.
 */
export function instanceRailVisible(
  instances: readonly InstanceLike[],
  hasDefaultInstance: boolean,
): boolean {
  if (instances.length === 0) return false;
  return instances.length > 1 || !hasDefaultInstance;
}

/**
 * L'istanza attiva, in ordine di autorevolezza: l'**URL** (`/i/<id>`), poi il
 * **`localStorage`** (l'ultima usata), poi la prima. Un id che la lista non conosce viene
 * saltato, mai un crash.
 */
export function pickActiveInstanceId(
  instances: readonly InstanceLike[],
  choice: { routeInstanceId?: string | null; storedInstanceId?: string | null },
): string | null {
  for (const candidate of [choice.routeInstanceId, choice.storedInstanceId]) {
    if (candidate && instances.some((instance) => instance.id === candidate)) return candidate;
  }
  return instances[0]?.id ?? null;
}

/**
 * Gli agenti **di un'istanza**: le definizioni del manifest (icona, starter, descrizione)
 * nell'ordine dell'istanza, col nome che l'istanza dà loro. Un id che il manifest non
 * conosce si salta; se non ne resta nessuno si torna al manifest intero — l'istanza resta
 * usabile invece di diventare una cornice senza agente.
 */
export function instanceAgents<T extends AgentLike>(
  manifestAgents: readonly T[],
  instance: InstanceLike | null | undefined,
): T[] {
  if (!instance) return [...manifestAgents];
  const ordered = [...instance.agents].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const result: T[] = [];
  for (const entry of ordered) {
    const definition = manifestAgents.find((agent) => agent.id === entry.agentId);
    if (!definition) continue;
    const name = entry.name?.trim();
    // Il nome dell'istanza vince su quello del manifest, il resto della definizione (icona,
    // starter, workspace) resta quella del plugin: è la stessa `T`.
    result.push(name ? ({ ...definition, name } as T) : definition);
  }
  return result.length > 0 ? result : [...manifestAgents];
}

/** La lettera del bottone dell'istanza nel rail: la prima del nome, mai un `?` vuoto. */
export function instanceInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

export const INSTANCE_STORE_PREFIX = "fuegolab:instance:";

/** L'ultima istanza usata, per account e app: due utenti non se la scambiano. */
export function instanceStoreKey(userId: string, appId: string): string {
  return `${INSTANCE_STORE_PREFIX}${userId}:${appId}`;
}

export function readStoredInstance(userId: string, appId: string): string | null {
  const store = storage();
  if (!store) return null;
  try {
    return store.getItem(instanceStoreKey(userId, appId)) || null;
  } catch {
    return null;
  }
}

export function writeStoredInstance(userId: string, appId: string, instanceId: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(instanceStoreKey(userId, appId), instanceId);
  } catch {
    // storage pieno o negato: si perde solo la memoria dell'ultima istanza
  }
}

export type ChatGroupKey = "today" | "yesterday" | "week" | "older";

const GIORNO_MS = 86_400_000;

function inizioGiorno(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** In quale gruppo di tempo cade una chat, guardando `updatedAt`. */
export function dayBucket(iso: string, now: Date = new Date()): ChatGroupKey {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "older";
  const giorni = Math.round((inizioGiorno(now) - inizioGiorno(date)) / GIORNO_MS);
  if (giorni <= 0) return "today";
  if (giorni === 1) return "yesterday";
  if (giorni <= 7) return "week";
  return "older";
}

const ORDINE_GRUPPI: readonly ChatGroupKey[] = ["today", "yesterday", "week", "older"];

export interface ChatGroup {
  key: ChatGroupKey;
  chats: ChatSummary[];
}

/**
 * `Oggi · Ieri · Ultimi 7 giorni` — più «Più vecchie», che il prototipo non aveva solo perché
 * non aveva conversazioni vecchie: senza quel gruppo una chat di un mese prima sparirebbe.
 * Le liste vuote non tornano (niente intestazioni orfane).
 */
export function groupChats(chats: ChatSummary[], now: Date = new Date()): ChatGroup[] {
  const bucket = new Map<ChatGroupKey, ChatSummary[]>();
  for (const chat of [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const key = dayBucket(chat.updatedAt, now);
    const lista = bucket.get(key);
    if (lista) lista.push(chat);
    else bucket.set(key, [chat]);
  }
  return ORDINE_GRUPPI.flatMap((key) => {
    const lista = bucket.get(key);
    return lista && lista.length > 0 ? [{ key, chats: lista }] : [];
  });
}

/** L'orario nella riga della sidebar: oggi l'ora, ieri «ieri», prima la data breve. */
export function chatTimeLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const bucket = dayBucket(iso, now);
  if (bucket === "today") {
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  if (bucket === "yesterday") return "ieri";
  return date.toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}
