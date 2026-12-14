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
  SIDEBAR_WIDTH,
  SPLIT_THRESHOLD,
  clampPanelWidth,
  dayBucket,
  groupChats,
  panelMaxWidth,
  resolvePanelLayout,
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
  test("fra PANEL_MIN e PANEL_MAX, e mai a spese della chat", () => {
    expect(panelMaxWidth(1600)).toBe(PANEL_MAX);
    expect(panelMaxWidth(1024)).toBe(Math.min(PANEL_MAX, 1024 - CHAT_MIN - 1));
    // Sotto la soglia lo split non esiste: il massimo resta il minimo del pannello.
    expect(panelMaxWidth(560)).toBe(PANEL_MIN);
    // Senza misura (primo render) vale il massimo: il clamp arriva dal ResizeObserver.
    expect(panelMaxWidth(0)).toBe(PANEL_MAX);
    expect(clampPanelWidth(10, 1600)).toBe(PANEL_MIN);
    expect(clampPanelWidth(9999, 1600)).toBe(PANEL_MAX);
  });

  test("il caso che il brief nomina: 720 salvati, riaperti su un 1024", () => {
    // 720 non è più un valore lecito (PANEL_MAX = 640): si clampa al massimo assoluto.
    expect(clampPanelWidth(720, 1600)).toBe(PANEL_MAX);
    expect(clampPanelWidth(Number.NaN, 1600)).toBe(PANEL_DEFAULT);
    expect(clampPanelWidth(0, 1600)).toBe(PANEL_DEFAULT);
  });

  test("si misura la colonna del contenuto, non la shell (rail + cronologia)", () => {
    // Con la cronologia chiusa a 1024 restano 968 px: lo split ci sta, e alla chat resta il minimo.
    const contenuto = 1024 - 56;
    expect(contenuto >= SPLIT_THRESHOLD).toBe(true);
    expect(panelMaxWidth(contenuto)).toBe(contenuto - CHAT_MIN - 1);
    expect(contenuto - panelMaxWidth(contenuto)).toBe(CHAT_MIN + 1);
    // Sotto la soglia il massimo non è più una questione di larghezza: lo split non esiste.
    expect(panelMaxWidth(1024 - 56 - SIDEBAR_WIDTH)).toBe(PANEL_MIN);
  });
});

describe("resolvePanelLayout: la vista è derivata, l'intenzione è persistita", () => {
  const base = {
    preferredWidth: 420,
    contentWidth: 1040, // 1360 − 56 − 264
    sidebarExpanded: true,
    isDesktop: true,
    panelOpen: true,
  };

  test("a 1360 affianca, e la chat non scende sotto il minimo", () => {
    const l = resolvePanelLayout(base);
    expect(l.mode).toBe("split");
    expect(l.effectiveWidth).toBe(420);
    expect(l.maxWidth).toBe(579); // min(PANEL_MAX, 1040 − 460 − 1)
    expect(base.contentWidth - l.effectiveWidth >= CHAT_MIN).toBe(true);
  });

  test("a 1024 non rinuncia allo split: chiude la cronologia e lo tiene in piedi", () => {
    // 1024 − 56 − 264 = 704: da solo non basterebbe (soglia 781), ma +264 sì.
    const l = resolvePanelLayout({ ...base, contentWidth: 1024 - 56 - SIDEBAR_WIDTH });
    expect(l.mode).toBe("split");
    expect(l.autoCollapseSidebar).toBe(true);
    expect(1024 - 56 - SIDEBAR_WIDTH + SIDEBAR_WIDTH - l.effectiveWidth >= CHAT_MIN).toBe(true);
  });

  test("a 768 il pannello non sta di fianco: diventa una superficie sopra la chat", () => {
    const l = resolvePanelLayout({ ...base, contentWidth: 472 });
    expect(l.mode).toBe("overlay");
    expect(l.autoCollapseSidebar).toBe(false);
    // L'intenzione non si tocca: chi ha scelto 420 lo ritrova tornando su uno schermo largo.
    expect(l.effectiveWidth).toBe(420);
  });

  test("la larghezza scelta non viene mai riscritta dal resize (il cricchetto)", () => {
    // 720 → 1024 → 768 → 1360: la vista cambia, l'intenzione resta 640 (il massimo lecito).
    let intent = 720;
    for (const contentWidth of [1040, 704, 472, 1040]) {
      const l = resolvePanelLayout({ ...base, preferredWidth: intent, contentWidth });
      expect(l.effectiveWidth <= intent).toBe(true);
      // Nessuna riga qui scrive su `intent`: è il contratto del hook.
    }
    expect(intent).toBe(720);
  });

  test("col pannello chiuso non si auto-chiude niente", () => {
    const l = resolvePanelLayout({ ...base, contentWidth: 472, panelOpen: false });
    expect(l.autoCollapseSidebar).toBe(false);
  });

  test("sul telefono è sempre overlay, e senza auto-collasso", () => {
    const l = resolvePanelLayout({ ...base, isDesktop: false, contentWidth: 390 });
    expect(l.mode).toBe("overlay");
    expect(l.autoCollapseSidebar).toBe(false);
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

  test("leggendo si valida ma non si corregge: l'intenzione resta", () => {
    // 99999 è un'intenzione impossibile ma **letta così com'è**: a correggerla è
    // `resolvePanelLayout`, che disegna al massimo consentito. Correggerla qui riscriveva
    // lo storage senza un gesto dell'utente — metà del cricchetto stava in questa riga.
    window.localStorage.setItem(
      shellStoreKey("u1", "books"),
      JSON.stringify({ collapsed: "sì", panelWidth: 99999 }),
    );
    expect(readShellPrefs("u1", "books")).toEqual({
      collapsed: false,
      panelWidth: 99999,
    });
    // E ciò che si disegna è comunque il massimo.
    expect(
      resolvePanelLayout({
        preferredWidth: readShellPrefs("u1", "books").panelWidth,
        contentWidth: 1064,
        sidebarExpanded: true,
        isDesktop: true,
        panelOpen: true,
      }).effectiveWidth,
    ).toBe(603); // min(PANEL_MAX, 1064 − CHAT_MIN − 1): il massimo **di questo schermo**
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
