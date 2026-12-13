import { beforeEach, describe, expect, test } from "bun:test";
import type { ChatSummary } from "@fuegolab/shared/apps";
import {
  CHAT_MIN,
  PANEL_DEFAULT,
  PANEL_MAX,
  PANEL_MIN,
  agentBadgeLabel,
  agentInitial,
  agentRailVisible,
  agentStoreKey,
  chatTimeLabel,
  clampPanelWidth,
  dayBucket,
  groupChats,
  panelMaxWidth,
  panelSegment,
  parseShellPath,
  pickActiveAgentId,
  readShellPrefs,
  readStoredAgent,
  resolveAgentId,
  shellPath,
  shellStoreKey,
  subPath,
  writeShellPrefs,
  writeStoredAgent,
} from "../shell";
import { domPronto } from "../../ui/__tests__/dom";

/**
 * La cornice nuova, nelle sue regole pure. Quello che si sbaglia senza vederlo sta qui:
 * l'URL, il clamp della larghezza, i gruppi per giorno, la chiave del `localStorage`.
 */

const chat = (id: string, updatedAt: string, extra: Partial<ChatSummary> = {}): ChatSummary => ({
  id,
  appId: "books",
  agentId: "librarian",
  title: `Chat ${id}`,
  archived: false,
  lastContextTokens: null,
  pendingCount: 0,
  updatedAt,
  ...extra,
});

describe("superfici e URL", () => {
  test("l'URL dice tutto: superficie, scheda e chat aperta", () => {
    expect(parseShellPath("/", "libreria").surface).toBe("chat");
    expect(parseShellPath("/libreria", "libreria")).toEqual({
      surface: "panel",
      fileTab: "file",
      chatId: null,
      agentId: null,
    });
    expect(parseShellPath("/file", "libreria")).toEqual({
      surface: "file",
      fileTab: "file",
      chatId: null,
      agentId: null,
    });
    expect(parseShellPath("/file/artefatti", "libreria")).toEqual({
      surface: "file",
      fileTab: "artifacts",
      chatId: null,
      agentId: null,
    });
    expect(parseShellPath("/chat/abc-123", "libreria").chatId).toBe("abc-123");
  });

  test("/a/<agente> è un prefisso, mai una superficie", () => {
    // Senza chat l'agente sta nell'URL: è l'unico posto in cui può stare.
    expect(parseShellPath("/a/dietitian", "libreria")).toEqual({
      surface: "chat",
      fileTab: "file",
      chatId: null,
      agentId: "dietitian",
    });
    // Il prefisso si consuma **prima** di leggere la superficie: un agente che si chiama
    // `file` non diventa la pagina File.
    expect(parseShellPath("/a/file", "libreria")).toEqual({
      surface: "chat",
      fileTab: "file",
      chatId: null,
      agentId: "file",
    });
    expect(parseShellPath("/a/chat/file", "libreria")).toEqual({
      surface: "file",
      fileTab: "file",
      chatId: null,
      agentId: "chat",
    });
    // Con il prefisso, la superficie e la scheda continuano a funzionare.
    expect(parseShellPath("/a/dietitian/file/artefatti", "libreria")).toEqual({
      surface: "file",
      fileTab: "artifacts",
      chatId: null,
      agentId: "dietitian",
    });
    expect(parseShellPath("/a/dietitian/libreria", "libreria")).toEqual({
      surface: "panel",
      fileTab: "file",
      chatId: null,
      agentId: "dietitian",
    });
    // Una `/a` senza id non è un prefisso: resta un percorso sconosciuto → chat.
    expect(parseShellPath("/a", "libreria")).toEqual({
      surface: "chat",
      fileTab: "file",
      chatId: null,
      agentId: null,
    });
  });

  test("andata e ritorno: quello che si scrive si rilegge", () => {
    const percorsi = [
      { surface: "chat" as const, fileTab: "file" as const, chatId: null, agentId: null },
      { surface: "panel" as const, fileTab: "file" as const, chatId: null, agentId: null },
      { surface: "file" as const, fileTab: "artifacts" as const, chatId: null, agentId: null },
      { surface: "chat" as const, fileTab: "file" as const, chatId: "abc-123", agentId: null },
      { surface: "chat" as const, fileTab: "file" as const, chatId: null, agentId: "dietitian" },
      { surface: "panel" as const, fileTab: "file" as const, chatId: null, agentId: "coach" },
      { surface: "file" as const, fileTab: "file" as const, chatId: null, agentId: "coach" },
    ];
    for (const route of percorsi) {
      const path = shellPath("/books", "libreria", route);
      expect(path.startsWith("/books")).toBe(true);
      expect(parseShellPath(subPath(path, "/books"), "libreria")).toEqual(route);
    }
    // La chat senza id è la radice dell'app, non `/books/chat`.
    expect(shellPath("/books", "libreria", percorsi[0]!)).toBe("/books");
    expect(shellPath("/books", "libreria", percorsi[2]!)).toBe("/books/file/artefatti");
    // Con una chat aperta l'agente **non** si ripete: si deriva dalla chat.
    expect(
      shellPath("/books", "libreria", {
        surface: "chat",
        fileTab: "file",
        chatId: "abc-123",
        agentId: "dietitian",
      }),
    ).toBe("/books/chat/abc-123");
    expect(parseShellPath("/a/dietitian", "libreria").agentId).toBe("dietitian");
    expect(shellPath("/fitness", "allenamento", {
      surface: "chat",
      fileTab: "file",
      chatId: null,
      agentId: "dietitian",
    })).toBe("/fitness/a/dietitian");
  });

  test("il segmento del pannello viene dall'etichetta: nessun nome di app nel core", () => {
    expect(panelSegment("Libreria")).toBe("libreria");
    expect(panelSegment("Allenamento")).toBe("allenamento");
    expect(panelSegment("Dieta e ricette")).toBe("dieta-e-ricette");
    expect(panelSegment("Città")).toBe("citta");
    // Un'etichetta fatta solo di simboli non deve produrre un percorso vuoto.
    expect(panelSegment("·")).toBe("pannello");
  });

  test("un percorso sconosciuto ricade sulla chat, non su una pagina vuota", () => {
    expect(parseShellPath("/qualcosa-di-strano", "libreria").surface).toBe("chat");
    expect(subPath("/books", "/books")).toBe("/");
    expect(subPath("/books/file", "/books/")).toBe("/file");
  });
});

describe("larghezza del pannello", () => {

  test("fra 300 e 720, e mai a spese della chat", () => {
    expect(panelMaxWidth(1600)).toBe(PANEL_MAX);
    expect(panelMaxWidth(1024)).toBe(1024 - CHAT_MIN);
    expect(panelMaxWidth(560)).toBe(PANEL_MIN);
    // Senza misura (primo render) vale il massimo: il clamp arriva dal ResizeObserver.
    expect(panelMaxWidth(0)).toBe(PANEL_MAX);
    expect(clampPanelWidth(10, 1600)).toBe(PANEL_MIN);
    expect(clampPanelWidth(9999, 1600)).toBe(PANEL_MAX);
  });

  test("il caso che il brief nomina: 720 salvati, riaperti su un 1024", () => {
    expect(clampPanelWidth(720, 1024)).toBe(704);
    expect(clampPanelWidth(720, 1600)).toBe(720);
    // Uno storage corrotto non deve produrre un pannello da 0 px.
    expect(clampPanelWidth(Number.NaN, 1600)).toBe(PANEL_DEFAULT);
    expect(clampPanelWidth(0, 1600)).toBe(PANEL_DEFAULT);
  });

  test("si misura la colonna del contenuto, non la shell (rail + cronologia)", () => {
    // 1024 di schermo, rail 56 + cronologia 240: alla chat e al pannello restano 728.
    const contenuto = 1024 - 56 - 240;
    expect(panelMaxWidth(contenuto)).toBe(contenuto - CHAT_MIN);
    // Alla chat resta **esattamente** il minimo dichiarato, anche col pannello al massimo.
    expect(contenuto - panelMaxWidth(contenuto)).toBe(CHAT_MIN);
    // Misurando la shell intera il pannello arriverebbe a 704 e alla chat resterebbero 308:
    // il caso che il prototipo della variante E ha letto dal DOM (sotto il minimo).
    expect(panelMaxWidth(1024)).toBe(1024 - CHAT_MIN);
    expect(1024 - 56 - 240 - panelMaxWidth(1024)).toBe(24);
  });
});

describe("preferenze in localStorage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test("la chiave porta lo userId: due account non si scambiano il layout", () => {
    expect(domPronto).toBe(true);
    expect(shellStoreKey("u1", "books")).toBe("fuegolab:shell:u1:books");
    writeShellPrefs("u1", "books", { collapsed: true, panelWidth: 480 });
    expect(readShellPrefs("u1", "books")).toEqual({ collapsed: true, panelWidth: 480 });
    // Lo stesso browser, un altro account: il layout dell'altro non si vede.
    expect(readShellPrefs("u2", "books")).toEqual({
      collapsed: false,
      panelWidth: PANEL_DEFAULT,
    });
  });

  test("leggendo si clampa: un valore impossibile non passa", () => {
    window.localStorage.setItem(
      shellStoreKey("u1", "books"),
      JSON.stringify({ collapsed: "sì", panelWidth: 99999 }),
    );
    expect(readShellPrefs("u1", "books")).toEqual({
      collapsed: false,
      panelWidth: PANEL_MAX,
    });
    window.localStorage.setItem(shellStoreKey("u1", "books"), "{rotto");
    expect(readShellPrefs("u1", "books")).toEqual({
      collapsed: false,
      panelWidth: PANEL_DEFAULT,
    });
  });
});

describe("cronologia raggruppata per giorno", () => {
  const now = new Date(2026, 11, 13, 15, 0, 0);
  const iso = (giorniFa: number, ore = 12) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - giorniFa, ore);
    return d.toISOString();
  };

  test("oggi, ieri, ultimi 7 giorni — e le più vecchie non spariscono", () => {
    expect(dayBucket(iso(0), now)).toBe("today");
    expect(dayBucket(iso(1), now)).toBe("yesterday");
    expect(dayBucket(iso(7), now)).toBe("week");
    expect(dayBucket(iso(30), now)).toBe("older");
    expect(dayBucket("non una data", now)).toBe("older");
  });

  test("i gruppi vuoti non compaiono e l'ordine è quello atteso", () => {
    const gruppi = groupChats(
      [
        chat("a", iso(0, 14)),
        chat("b", iso(0, 9)),
        chat("c", iso(1)),
        chat("d", iso(3)),
        chat("e", iso(60)),
      ],
      now,
    );
    expect(gruppi.map((g) => g.key)).toEqual(["today", "yesterday", "week", "older"]);
    expect(gruppi[0]!.chats.map((c) => c.id)).toEqual(["a", "b"]);
    // Solo le chat di ieri: nessuna intestazione orfana per gli altri giorni.
    expect(groupChats([chat("c", iso(1))], now).map((g) => g.key)).toEqual(["yesterday"]);
  });

  test("l'etichetta di tempo nella riga", () => {
    expect(chatTimeLabel(iso(0, 14), now)).toBe("14:00");
    expect(chatTimeLabel(iso(1), now)).toBe("ieri");
    expect(chatTimeLabel(iso(3), now)).toContain("dic");
  });
});

/**
 * L'agente attivo (ticket 158): non è un terzo posto dove vive lo stato, è una
 * conseguenza della chat, dell'URL o dell'ultimo usato. Qui si prova la regola pura.
 */
describe("agente attivo", () => {
  const agenti = [
    { id: "gym-coach", name: "Coach", badgeLabel: "Coach" },
    { id: "dietitian", name: "Nutrizionista", badgeLabel: "Dieta" },
  ];

  beforeEach(() => {
    window.localStorage.clear();
  });

  test("un id che il manifest non conosce ricade sul primo, senza crash", () => {
    expect(resolveAgentId(agenti, "dietitian")).toBe("dietitian");
    expect(resolveAgentId(agenti, "agente-rimosso")).toBe("gym-coach");
    expect(resolveAgentId(agenti, null)).toBe("gym-coach");
    expect(resolveAgentId([], "dietitian")).toBeNull();
    // Lo stesso vale se l'URL porta un agente che non esiste più.
    expect(pickActiveAgentId(agenti, { routeAgentId: "agente-rimosso" })).toBe("gym-coach");
  });

  test("vince la chat aperta, poi l'URL, poi l'ultimo usato, poi il primo", () => {
    expect(
      pickActiveAgentId(agenti, {
        chatAgentId: "dietitian",
        routeAgentId: "gym-coach",
        storedAgentId: "gym-coach",
      }),
    ).toBe("dietitian");
    expect(
      pickActiveAgentId(agenti, { routeAgentId: "dietitian", storedAgentId: "gym-coach" }),
    ).toBe("dietitian");
    expect(pickActiveAgentId(agenti, { storedAgentId: "dietitian" })).toBe("dietitian");
    // `/fitness` nudo, primo accesso: il primo del manifest.
    expect(pickActiveAgentId(agenti, {})).toBe("gym-coach");
    expect(pickActiveAgentId([], {})).toBeNull();
  });

  test("l'etichetta della top bar: badgeLabel, altrimenti il nome", () => {
    expect(agentBadgeLabel(agenti, "dietitian")).toBe("Dieta");
    expect(agentBadgeLabel([{ id: "x", name: "Solo nome" }], "x")).toBe("Solo nome");
    expect(agentBadgeLabel(agenti, "nessuno")).toBeNull();
    expect(agentInitial(agenti[1]!)).toBe("N");
    expect(agentInitial({ id: "senza-nome" })).toBe("S");
  });

  test("il rail c'è solo con più di un agente: `books` non guadagna una colonna", () => {
    expect(agentRailVisible(agenti)).toBe(true);
    expect(agentRailVisible([agenti[0]!])).toBe(false);
    expect(agentRailVisible([])).toBe(false);
  });

  test("l'ultimo agente usato sta per account, come il resto del chrome", () => {
    expect(agentStoreKey("u1", "fitness")).toBe("fuegolab:agent:u1:fitness");
    writeStoredAgent("u1", "fitness", "dietitian");
    expect(readStoredAgent("u1", "fitness")).toBe("dietitian");
    // Lo stesso browser, un altro account: l'agente dell'altro non si eredita.
    expect(readStoredAgent("u2", "fitness")).toBeNull();
  });
});
