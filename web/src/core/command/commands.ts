import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { t } from "@/core/i18n/strings.it";
import { parseShellPath, pickActiveAgentId, subPath } from "@/core/layout/shell";

/**
 * La command palette (ticket 166): **regole pure**, senza React e senza DOM.
 *
 * Tutto ciò che si può sbagliare senza vederlo sta qui — quali voci esistono, come si
 * filtrano, quale è la voce attiva, quale chat è «quella aperta» — così un test lo prende
 * senza montare un browser. Il componente (`CommandPalette`) legge soltanto.
 */

// ── modello ──────────────────────────────────────────────────────────────────

/** L'ordine in cui i gruppi si vedono: prima quello che si fa, poi dove si va. */
export const COMMAND_GROUP_ORDER = [
  "actions",
  "apps",
  "agents",
  "chats",
  "artifacts",
  "pages",
] as const;

export type CommandGroupId = (typeof COMMAND_GROUP_ORDER)[number];

/**
 * Le due azioni che vivono nel guscio (`AppWorkspace`): la palette è montata in `App.tsx`,
 * fuori di lì, e le chiede con il bus (`bus.ts`) invece di duplicarle.
 */
export type ShellCommand = { type: "new-chat" } | { type: "open-settings" };

export type CommandAction =
  | { type: "navigate"; to: string }
  | { type: "shell"; command: ShellCommand }
  /** Pausa o riprende la coda della chat: `paused` è lo stato **da cui si parte**. */
  | { type: "queue"; chatId: string; paused: boolean };

export interface CommandItem {
  /** Stabile e unico: è anche l'`id` dell'opzione nel DOM (`aria-activedescendant`). */
  id: string;
  group: CommandGroupId;
  label: string;
  hint?: string;
  /** Testo in più per il filtro: id, tagline, nome dell'agente. Non si vede. */
  keywords: string;
  action: CommandAction;
}

export interface CommandGroup {
  id: CommandGroupId;
  items: CommandItem[];
}

export interface CommandAgent {
  id: string;
  name: string;
  description?: string;
}

export interface CommandApp {
  id: string;
  name: string;
  tagline?: string;
  basePath: string;
  agents: readonly CommandAgent[];
}

/** La coda come serve qui: tre campi, non il DTO intero. */
export interface QueueState {
  chatId: string;
  paused: boolean;
  waiting: number;
}

export interface CommandSources {
  apps: readonly CommandApp[];
  /** App in cui si sta adesso: `null` dal launcher e da `/routines`. */
  currentAppId: string | null;
  /** Chat dell'app corrente, già ordinate dal server (dalla più recente). */
  chats: readonly ChatSummary[];
  /** Chat nominata dall'URL (`/app/chat/<id>`): se c'è, è quella aperta. */
  routeChatId: string | null;
  /** Agente nominato dall'URL (`/app/a/<id>`). */
  routeAgentId: string | null;
  /** Ultimo agente usato per quest'app (`localStorage`): memoria, non navigazione. */
  storedAgentId: string | null;
  /** Artefatti **già in cache** per l'app corrente: si legge la cache, non si chiede nulla. */
  artifacts: readonly ArtifactDto[];
  /** C'è un guscio che risponde ai comandi: dentro un'app sì, dal launcher no. */
  shellConnected: boolean;
  /** Fotografia della coda della chat attiva, se è stata letta. */
  queue: QueueState | null;
}

// ── rotta → app, chat, agente ────────────────────────────────────────────────

export interface AppRoute {
  app: CommandApp | null;
  /** Chat nell'URL (`/books/chat/<id>`). */
  chatId: string | null;
  /** Agente nell'URL (`/books/a/<id>`). */
  agentId: string | null;
  /** Istanza nell'URL (`/books/i/<id>`): gli artefatti sono dell'istanza (ticket 182). */
  instanceId: string | null;
}

function base(path: string): string {
  return path.replace(/\/+$/, "");
}

/**
 * In quale app siamo, e che cosa dice l'URL.
 *
 * Il prefisso si confronta sul **segmento** (`/books` sì, `/bookshelf` no), e lo stato
 * della cornice lo legge `parseShellPath` — lo stesso parser del guscio: due letture
 * dell'URL che divergono sono già un bug, non un rischio.
 */
export function resolveAppRoute(
  pathname: string,
  apps: readonly CommandApp[],
): AppRoute {
  const app =
    apps.find((candidata) => {
      const prefix = base(candidata.basePath);
      if (!prefix) return false;
      return pathname === prefix || pathname.startsWith(`${prefix}/`);
    }) ?? null;
  if (!app) return { app: null, chatId: null, agentId: null, instanceId: null };
  // Il segmento del pannello qui non serve: passando una parola che non può esistere
  // (`""`), `parseShellPath` non riconosce nessun pannello e resta su chat/file/agente.
  const route = parseShellPath(subPath(pathname, app.basePath), "");
  return {
    app,
    chatId: route.chatId,
    agentId: route.agentId,
    instanceId: route.instanceId,
  };
}

/**
 * Quale chat è «quella aperta» quando l'URL non la nomina.
 *
 * È la regola di `ChatWorkspace` (che apre da sé l'ultima non archiviata dell'agente
 * attivo): ripeterla qui è l'unico modo per sapere di che chat parlare senza chiedere
 * niente al guscio. Con una chat nell'URL vince l'URL, sempre.
 */
export function activeChatIdFor(input: {
  routeChatId: string | null;
  chats: readonly ChatSummary[];
  agentId: string | null;
  multiAgent: boolean;
}): string | null {
  const { routeChatId, chats, agentId, multiAgent } = input;
  if (routeChatId) return routeChatId;
  const candidate =
    multiAgent && agentId ? chats.filter((chat) => chat.agentId === agentId) : chats;
  return candidate.find((chat) => !chat.archived)?.id ?? null;
}

/** L'agente che la cornice considera attivo, con le stesse fonti e lo stesso ordine. */
export function activeAgentIdFor(input: {
  agents: readonly CommandAgent[];
  routeAgentId: string | null;
  storedAgentId: string | null;
  activeChat: ChatSummary | null;
}): string | null {
  return pickActiveAgentId(input.agents, {
    chatAgentId: input.activeChat?.agentId ?? null,
    routeAgentId: input.routeAgentId,
    storedAgentId: input.storedAgentId,
  });
}

// ── costruzione delle voci ───────────────────────────────────────────────────

/** Oltre questo numero le chat sono rumore: la palette naviga, non sostituisce la cronologia. */
export const CHAT_LIMIT = 12;

/** L'etichetta della coda: quanti messaggi aspettano, o che è ferma. */
export function queueHint(queue: QueueState): string | undefined {
  if (queue.waiting > 0) {
    return queue.waiting === 1
      ? t("chat.queueWaitingOne")
      : t("chat.queueWaitingMany", { n: queue.waiting });
  }
  return queue.paused ? t("chat.queuePausedLabel") : undefined;
}

/** Le voci, nell'ordine dei gruppi, **senza** filtro né tetto. */
export function buildCommands(s: CommandSources): CommandItem[] {
  const app = s.apps.find((candidata) => candidata.id === s.currentAppId) ?? null;
  const agents = app?.agents ?? [];
  const multiAgent = agents.length > 1;

  const activeChat = s.chats.find((chat) => chat.id === s.routeChatId) ?? null;
  const agentId = app
    ? activeAgentIdFor({
        agents,
        routeAgentId: s.routeAgentId,
        storedAgentId: s.storedAgentId,
        activeChat,
      })
    : null;
  const activeChatId = app
    ? activeChatIdFor({
        routeChatId: s.routeChatId,
        chats: s.chats,
        agentId,
        multiAgent,
      })
    : null;
  const activeAgentName = agents.find((agente) => agente.id === agentId)?.name ?? null;

  const items: CommandItem[] = [];

  // Azioni: solo quelle non distruttive, e solo dove c'è un guscio che le sa eseguire.
  if (s.shellConnected) {
    items.push({
      id: "action:new-chat",
      group: "actions",
      label: t("shell.newChat"),
      ...(activeAgentName ? { hint: activeAgentName } : {}),
      keywords: `nuova chat new chat ${app?.name ?? ""}`,
      action: { type: "shell", command: { type: "new-chat" } },
    });
    items.push({
      id: "action:settings",
      group: "actions",
      label: t("shell.settings"),
      keywords: "impostazioni preferenze profilo agente",
      action: { type: "shell", command: { type: "open-settings" } },
    });
  }
  if (s.queue && activeChatId && s.queue.chatId === activeChatId && (s.queue.paused || s.queue.waiting > 0)) {
    const hint = queueHint(s.queue);
    items.push({
      id: `action:queue:${s.queue.chatId}`,
      group: "actions",
      label: s.queue.paused ? t("chat.queueResume") : t("chat.queuePause"),
      ...(hint ? { hint } : {}),
      keywords: "coda pausa riprendi ferma queue messaggi",
      action: { type: "queue", chatId: s.queue.chatId, paused: s.queue.paused },
    });
  }

  for (const candidata of s.apps) {
    items.push({
      id: `app:${candidata.id}`,
      group: "apps",
      label: candidata.name,
      ...(candidata.tagline ? { hint: candidata.tagline } : {}),
      keywords: `${candidata.id} app`,
      action: { type: "navigate", to: candidata.basePath },
    });
  }

  if (app) {
    const prefisso = base(app.basePath);
    for (const agente of agents) {
      items.push({
        id: `agent:${app.id}:${agente.id}`,
        group: "agents",
        label: agente.name,
        ...(agente.description ? { hint: agente.description } : {}),
        keywords: `${agente.id} agente ${app.name}`,
        action: {
          type: "navigate",
          to: `${prefisso}/a/${encodeURIComponent(agente.id)}`,
        },
      });
    }

    for (const chat of s.chats) {
      const proprie = agents.find((agente) => agente.id === chat.agentId)?.name;
      items.push({
        id: `chat:${chat.id}`,
        group: "chats",
        label: chat.title,
        // Con un agente solo il nome dell'agente ripeterebbe l'app: lì non serve.
        ...(multiAgent && proprie ? { hint: proprie } : {}),
        keywords: `${chat.agentId} chat conversazione ${chat.archived ? "archiviata" : ""}`,
        action: {
          type: "navigate",
          to: `${prefisso}/chat/${encodeURIComponent(chat.id)}`,
        },
      });
    }

    for (const artifact of s.artifacts) {
      items.push({
        id: `artifact:${artifact.id}`,
        group: "artifacts",
        label: artifact.title,
        keywords: `artefatto documento ${artifact.path} ${artifact.title}`,
        // Gli artefatti non hanno un indirizzo proprio: si apre la scheda che li elenca
        // (e il documento aperto, se la superficie lo sa leggere dal query param).
        action: {
          type: "navigate",
          to: `${prefisso}/file/artefatti?artefatto=${encodeURIComponent(artifact.id)}`,
        },
      });
    }
  }

  // Le routine non hanno più una pagina propria (ticket 211): vivono nelle impostazioni,
  // e da dentro un'app ci si arriva con l'azione «Impostazioni» qui sopra. Una voce che
  // navigasse a `/routines` porterebbe solo al Launcher.

  return items;
}

// ── filtro, ordine, voce attiva ──────────────────────────────────────────────

/** Minuscole e senza accenti: «città» e «citta» sono la stessa ricerca. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

/** Tutti i termini devono comparire: «libr chat» trova la chat della libreria. */
export function matchesQuery(item: CommandItem, query: string): boolean {
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const pagliaio = normalize(`${item.label} ${item.hint ?? ""} ${item.keywords}`);
  return tokens.every((token) => pagliaio.includes(token));
}

/**
 * Le voci da mostrare: filtrate, raggruppate nell'ordine dei gruppi, chat con un tetto.
 * I gruppi vuoti non tornano (niente intestazioni orfane).
 */
export function searchCommands(s: CommandSources, query: string): CommandGroup[] {
  const matched = buildCommands(s).filter((item) => matchesQuery(item, query));
  let chatViste = 0;
  const tenute = matched.filter((item) => {
    if (item.group !== "chats") return true;
    chatViste += 1;
    return chatViste <= CHAT_LIMIT;
  });
  return COMMAND_GROUP_ORDER.map((id) => ({
    id,
    items: tenute.filter((item) => item.group === id),
  })).filter((gruppo) => gruppo.items.length > 0);
}

/** Le voci visibili in fila: l'indice attivo cammina su questa, non sui gruppi. */
export function flattenCommands(groups: readonly CommandGroup[]): CommandItem[] {
  return groups.flatMap((gruppo) => gruppo.items);
}

/** Su e giù: gira in tondo, e da «niente attivo» (`-1`) parte dal primo (o dall'ultimo). */
export function nextIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : total - 1;
  return (current + delta + total) % total;
}

/** L'`id` DOM dell'opzione: `aria-activedescendant` lo nomina, quindi niente `:` o `/`. */
export function optionId(item: CommandItem): string {
  return `command-option-${item.id.replace(/[^a-zA-Z0-9-]+/g, "-")}`;
}
