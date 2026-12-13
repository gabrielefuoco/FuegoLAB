import type { ChatSummary } from "@fuegolab/shared/apps";

/**
 * La cornice nuova (13/12/2026): regole pure, senza React.
 *
 * Sta qui tutto ciò che si può sbagliare senza vederlo — la forma dell'URL, il clamp della
 * larghezza, il raggruppamento per giorno, la chiave di `localStorage` — così un test lo
 * prende senza montare un browser. I componenti (`AppSidebar`, `AppTopBar`, `FilePage`,
 * `SettingsDialog`) leggono soltanto.
 *
 * Le tre decisioni che queste funzioni difendono:
 * 1. l'URL è la navigazione (`/books/libreria`, `/books/file/artefatti`, `/books/chat/<id>`);
 * 2. la larghezza del pannello si **clampa** al mount e al resize, o un 720 salvato su un
 *    1024 mangia la chat;
 * 3. il `localStorage` è chrome del **dispositivo e dell'account**: la chiave porta lo `userId`.
 */

/** Sotto 300 px il pannello non mostra niente di utile. */
export const PANEL_MIN = 300;
/** Sopra 720 px è la chat a sparire: il pannello prende il resto con il tutto schermo. */
export const PANEL_MAX = 720;
export const PANEL_DEFAULT = 420;
/** Larghezza minima che deve restare alla chat accanto al pannello. */
export const CHAT_MIN = 320;

/** Le tre voci della pillola. `panel` = chat **più** pannello affiancato. */
export type ShellSurface = "chat" | "panel" | "file";
export type FileTab = "file" | "artifacts";

export interface ShellRoute {
  surface: ShellSurface;
  fileTab: FileTab;
  /** Chat aperta. `null` = la più recente (o nessuna). */
  chatId: string | null;
}

export const CHAT_ROUTE: ShellRoute = { surface: "chat", fileTab: "file", chatId: null };

/** Lo spazio che il pannello può occupare, lasciando `CHAT_MIN` alla chat. */
export function panelMaxWidth(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return PANEL_MAX;
  return Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(containerWidth - CHAT_MIN)));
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

/** Percorso sotto `basePath` → stato della cornice. */
export function parseShellPath(sub: string, panelSlug: string): ShellRoute {
  const [first, second] = sub
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  if (first === "file") {
    return {
      surface: "file",
      fileTab: second === "artefatti" ? "artifacts" : "file",
      chatId: null,
    };
  }
  if (first === "chat") {
    return { surface: "chat", fileTab: "file", chatId: second ?? null };
  }
  if (first === panelSlug) {
    return { surface: "panel", fileTab: "file", chatId: null };
  }
  return CHAT_ROUTE;
}

/** Stato della cornice → percorso completo, `basePath` compreso. */
export function shellPath(basePath: string, panelSlug: string, route: ShellRoute): string {
  const base = basePath.replace(/\/+$/, "");
  if (route.surface === "panel") return `${base}/${panelSlug}`;
  if (route.surface === "file") {
    return `${base}/file${route.fileTab === "artifacts" ? "/artefatti" : ""}`;
  }
  return route.chatId ? `${base}/chat/${encodeURIComponent(route.chatId)}` : base || "/";
}

/** Il percorso che il router ci ha dato, senza il `basePath` dell'app. */
export function subPath(pathname: string, basePath: string): string {
  const base = basePath.replace(/\/+$/, "");
  if (!base) return pathname;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
}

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
    return {
      collapsed: parsed.collapsed === true,
      panelWidth: clampPanelWidth(
        typeof parsed.panelWidth === "number" ? parsed.panelWidth : PANEL_DEFAULT,
      ),
    };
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
