import { beforeEach, describe, expect, test } from "bun:test";
import type { ChatSummary } from "@fuegolab/shared/apps";
import {
  CHAT_MIN,
  PANEL_DEFAULT,
  PANEL_MAX,
  PANEL_MIN,
  activePanel,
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
  instanceAgents,
  instanceInitial,
  instancePhase,
  instanceRailVisible,
  instanceStoreKey,
  panelMaxWidth,
  resolvePanelLayout,
  panelSegment,
  panelSlugs,
  parseShellPath,
  pickActiveAgentId,
  pickActiveInstanceId,
  readShellPrefs,
  readStoredAgent,
  readStoredInstance,
  resolveAgentId,
  shellPath,
  shellStoreKey,
  subPath,
  writeShellPrefs,
  writeStoredAgent,
  writeStoredInstance,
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
  test("l'URL dice tutto: superficie e chat aperta (ticket 183: niente più File)", () => {
    expect(parseShellPath("/", "libreria").surface).toBe("chat");
    expect(parseShellPath("/libreria", "libreria")).toEqual({
      surface: "panel",
      chatId: null,
      agentId: null,
      instanceId: null,
    });
    // Il terzo pannello è **Artefatti**: `/app/artifacts`.
    expect(parseShellPath("/artifacts", "libreria")).toEqual({
      surface: "artifacts",
      chatId: null,
      agentId: null,
      instanceId: null,
    });
    expect(parseShellPath("/chat/abc-123", "libreria").chatId).toBe("abc-123");
  });

  test("i vecchi deep link della pagina File ricadono sulla chat, senza crash", () => {
    // `/books/file` e `/books/file/artefatti` non sono più superfici (ticket 183): il
    // parser li tratta come qualunque percorso sconosciuto → chat.
    for (const legacy of ["/file", "/file/artefatti", "/file/artefatti/altro"]) {
      const route = parseShellPath(legacy, "libreria");
      expect(route.surface).toBe("chat");
      expect(route.chatId).toBeNull();
    }
    // Anche col prefisso dell'agente: il vecchio URL cade sulla chat di quell'agente.
    expect(parseShellPath("/a/dietitian/file/artefatti", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: "dietitian",
      instanceId: null,
    });
  });

  test("/a/<agente> è un prefisso, mai una superficie", () => {
    // Senza chat l'agente sta nell'URL: è l'unico posto in cui può stare.
    expect(parseShellPath("/a/dietitian", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: "dietitian",
      instanceId: null,
    });
    // Il prefisso si consuma **prima** di leggere la superficie: un agente che si chiama
    // `artifacts` non diventa la superficie Artefatti.
    expect(parseShellPath("/a/file", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: "file",
      instanceId: null,
    });
    expect(parseShellPath("/a/chat/artifacts", "libreria")).toEqual({
      surface: "artifacts",
      chatId: null,
      agentId: "chat",
      instanceId: null,
    });
    expect(parseShellPath("/a/artifacts", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: "artifacts",
      instanceId: null,
    });
    // Con il prefisso, la superficie continua a funzionare.
    expect(parseShellPath("/a/dietitian/artifacts", "libreria")).toEqual({
      surface: "artifacts",
      chatId: null,
      agentId: "dietitian",
      instanceId: null,
    });
    expect(parseShellPath("/a/dietitian/libreria", "libreria")).toEqual({
      surface: "panel",
      chatId: null,
      agentId: "dietitian",
      instanceId: null,
    });
    // Una `/a` senza id non è un prefisso: resta un percorso sconosciuto → chat.
    expect(parseShellPath("/a", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: null,
      instanceId: null,
    });
  });

  test("andata e ritorno: quello che si scrive si rilegge", () => {
    const percorsi = [
      { surface: "chat" as const, chatId: null, agentId: null, instanceId: null },
      { surface: "panel" as const, chatId: null, agentId: null, instanceId: null },
      { surface: "artifacts" as const, chatId: null, agentId: null, instanceId: null },
      { surface: "chat" as const, chatId: "abc-123", agentId: null, instanceId: null },
      { surface: "chat" as const, chatId: null, agentId: "dietitian", instanceId: null },
      { surface: "panel" as const, chatId: null, agentId: "coach", instanceId: null },
      { surface: "artifacts" as const, chatId: null, agentId: "coach", instanceId: null },
      { surface: "chat" as const, chatId: null, agentId: null, instanceId: "viaggio-1" },
      { surface: "chat" as const, chatId: null, agentId: "planner", instanceId: "viaggio-1" },
      { surface: "artifacts" as const, chatId: null, agentId: "planner", instanceId: "viaggio-1" },
      { surface: "panel" as const, chatId: null, agentId: "coach", instanceId: "casa" },
    ];
    for (const route of percorsi) {
      const path = shellPath("/books", "libreria", route);
      expect(path.startsWith("/books")).toBe(true);
      expect(parseShellPath(subPath(path, "/books"), "libreria")).toEqual(route);
    }
    // La chat senza id è la radice dell'app, non `/books/chat`.
    expect(shellPath("/books", "libreria", percorsi[0]!)).toBe("/books");
    expect(shellPath("/books", "libreria", percorsi[2]!)).toBe("/books/artifacts");
    // Con una chat aperta l'agente **non** si ripete: si deriva dalla chat.
    expect(
      shellPath("/books", "libreria", {
        surface: "chat",
        chatId: "abc-123",
        agentId: "dietitian",
        instanceId: null,
      }),
    ).toBe("/books/chat/abc-123");
    expect(parseShellPath("/a/dietitian", "libreria").agentId).toBe("dietitian");
    expect(shellPath("/fitness", "allenamento", {
      surface: "chat",
      chatId: null,
      agentId: "dietitian",
      instanceId: null,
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

  test("uno storage vecchio con la superficie `file` non rompe niente: quei campi si ignorano", () => {
    window.localStorage.setItem(
      shellStoreKey("u1", "books"),
      JSON.stringify({
        collapsed: true,
        panelWidth: 480,
        surface: "file",
        fileTab: "artifacts",
      }),
    );
    // La superficie non è mai stata una preferenza persistita: si legge il chrome, il resto
    // decade. La navigazione resta l'URL (e un vecchio `/books/file` ricade sulla chat).
    expect(readShellPrefs("u1", "books")).toEqual({ collapsed: true, panelWidth: 480 });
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

/**
 * Le istanze (ticket 175): la grammatica dell'URL con /i/<id>, il livello che salta
 * quando l'istanza è una sola, gli agenti dell'istanza e la memoria dell'ultima usata.
 */
describe("istanze: URL, rail e agenti", () => {
  const agenti = [
    { id: "gym-coach", name: "Coach", badgeLabel: "Allenamenti" },
    { id: "dietitian", name: "Nutrizionista", badgeLabel: "Dieta" },
  ];
  const istanza = (
    id: string,
    name: string,
    agents: { agentId: string; name?: string | null; sort?: number }[],
  ) => ({ id, name, agents });

  beforeEach(() => {
    window.localStorage.clear();
  });

  test("/i/<istanza> è un prefisso come /a/<agente>, in qualunque ordine", () => {
    expect(parseShellPath("/i/viaggio-1", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: null,
      instanceId: "viaggio-1",
    });
    // I due prefissi convivono: l'istanza prima, l'agente dopo (ordine canonico).
    expect(parseShellPath("/i/viaggio-1/a/planner/artifacts", "libreria")).toEqual({
      surface: "artifacts",
      chatId: null,
      agentId: "planner",
      instanceId: "viaggio-1",
    });
    // Il vecchio deep link della pagina File, con l'istanza, ricade sulla chat.
    expect(parseShellPath("/i/viaggio-1/a/planner/file/artefatti", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: "planner",
      instanceId: "viaggio-1",
    });
    // E anche nell'altro ordine: leggere non costa niente.
    expect(parseShellPath("/a/planner/i/viaggio-1/libreria", "libreria")).toEqual({
      surface: "panel",
      chatId: null,
      agentId: "planner",
      instanceId: "viaggio-1",
    });
    // Un'istanza che si chiama come una superficie non diventa mai una pagina.
    expect(parseShellPath("/i/file/a/chat/artifacts", "libreria")).toEqual({
      surface: "artifacts",
      chatId: null,
      agentId: "chat",
      instanceId: "file",
    });
    // Senza id non è un prefisso: percorso sconosciuto → chat, come oggi.
    expect(parseShellPath("/i", "libreria")).toEqual({
      surface: "chat",
      chatId: null,
      agentId: null,
      instanceId: null,
    });
  });

  test("l'URL dell'istanza: istanza + agente, e con la chat l'istanza resta", () => {
    expect(
      shellPath("/trips", "viaggio", {
        surface: "chat",
        chatId: null,
        agentId: "planner",
        instanceId: "viaggio-1",
      }),
    ).toBe("/trips/i/viaggio-1/a/planner");
    // Con la chat aperta l'agente si deriva da lei, ma l'istanza **no**: resta nell'URL,
    // o un reload tornerebbe alla prima.
    expect(
      shellPath("/trips", "viaggio", {
        surface: "chat",
        chatId: "c1",
        agentId: "planner",
        instanceId: "viaggio-1",
      }),
    ).toBe("/trips/i/viaggio-1/chat/c1");
    expect(
      shellPath("/fitness", "allenamento", {
        surface: "panel",
        chatId: null,
        agentId: "coach",
        instanceId: "casa",
      }),
    ).toBe("/fitness/i/casa/a/coach/allenamento");
    // La superficie Artefatti porta l'istanza e l'agente come le altre.
    expect(
      shellPath("/fitness", "allenamento", {
        surface: "artifacts",
        chatId: null,
        agentId: "coach",
        instanceId: "casa",
      }),
    ).toBe("/fitness/i/casa/a/coach/artifacts");
    // I deep link di oggi non cambiano: senza istanza nessun segmento in più.
    expect(
      shellPath("/fitness", "allenamento", {
        surface: "chat",
        chatId: null,
        agentId: "dietitian",
        instanceId: null,
      }),
    ).toBe("/fitness/a/dietitian");
  });

  test("andata e ritorno con l'istanza, id con caratteri da codificare compresi", () => {
    const percorsi = [
      { surface: "chat" as const, chatId: null, agentId: null, instanceId: "viaggio 1" },
      { surface: "chat" as const, chatId: null, agentId: "planner", instanceId: "viaggio-1" },
      { surface: "chat" as const, chatId: "c1", agentId: null, instanceId: "viaggio-1" },
      { surface: "artifacts" as const, chatId: null, agentId: "coach", instanceId: "casa" },
      { surface: "panel" as const, chatId: null, agentId: null, instanceId: "casa" },
    ];
    for (const route of percorsi) {
      const path = shellPath("/trips", "viaggio", route);
      expect(parseShellPath(subPath(path, "/trips"), "viaggio")).toEqual(route);
    }
  });

  test("il livello istanza salta con una sola istanza di un'app che ha il default", () => {
    const una = [istanza("inst-books-u1", "La mia libreria", [{ agentId: "librarian" }])];
    const due = [...una, istanza("lib-2", "Libri di mare", [{ agentId: "librarian" }])];
    // Libri e Fitness: un'istanza sola → il rail resta quello di oggi (solo agenti).
    expect(instanceRailVisible(una, true)).toBe(false);
    expect(instanceRailVisible([], true)).toBe(false);
    // Più istanze: il rail le elenca.
    expect(instanceRailVisible(due, true)).toBe(true);
    expect(instanceRailVisible(due, false)).toBe(true);
    // Un'app senza default (Viaggi): il livello c'è appena l'istanza esiste, per il «+».
    expect(instanceRailVisible(una, false)).toBe(true);
    expect(instanceRailVisible([], false)).toBe(false);
  });

  test("la fase: un'app con il default non aspetta e non è mai vuota", () => {
    // Libri/Fitness: come oggi anche prima che la lista arrivi, o con il default non ancora nato.
    expect(instancePhase(undefined, true)).toBe("ready");
    expect(instancePhase([], true)).toBe("ready");
    // Viaggi: aspetta la lista, e se è vuota invita a creare la prima.
    expect(instancePhase(undefined, false)).toBe("loading");
    expect(instancePhase([], false)).toBe("empty");
    expect(
      instancePhase([istanza("v1", "Cracovia", [{ agentId: "planner" }])], false),
    ).toBe("ready");
  });

  test("l'istanza attiva: l'URL, poi l'ultima usata, poi la prima", () => {
    const lista = [istanza("a", "A", []), istanza("b", "B", [])];
    expect(
      pickActiveInstanceId(lista, { routeInstanceId: "b", storedInstanceId: "a" }),
    ).toBe("b");
    expect(
      pickActiveInstanceId(lista, { routeInstanceId: "sparita", storedInstanceId: "b" }),
    ).toBe("b");
    // URL nudo e storage vuoto: la prima.
    expect(pickActiveInstanceId(lista, {})).toBe("a");
    expect(pickActiveInstanceId([], { routeInstanceId: "b" })).toBeNull();
  });

  test("gli agenti dell'istanza: ordine dell'istanza, nome dell'istanza, definizione del manifest", () => {
    const conNome = istanza("casa", "Casa", [
      { agentId: "dietitian", name: "Nutrizionista di casa", sort: 0 },
      { agentId: "gym-coach", sort: 1 },
    ]);
    const agentiIstanza = instanceAgents(agenti, conNome);
    expect(agentiIstanza.map((a) => a.id)).toEqual(["dietitian", "gym-coach"]);
    expect(agentiIstanza[0]!.name).toBe("Nutrizionista di casa");
    // Il resto della definizione (badge, icona…) resta del manifest.
    expect(agentiIstanza[0]!.badgeLabel).toBe("Dieta");
    expect(agentiIstanza[1]!.name).toBe("Coach");
    // Senza istanza (caricamento) si mostra il manifest intero, come oggi.
    expect(instanceAgents(agenti, null).map((a) => a.id)).toEqual(["gym-coach", "dietitian"]);
    // Un id che il manifest non conosce si salta; se non ne resta nessuno, il manifest intero.
    expect(
      instanceAgents(agenti, istanza("x", "X", [{ agentId: "sparito" }, { agentId: "gym-coach" }])).map(
        (a) => a.id,
      ),
    ).toEqual(["gym-coach"]);
    expect(
      instanceAgents(agenti, istanza("x", "X", [{ agentId: "sparito" }])).map((a) => a.id),
    ).toEqual(["gym-coach", "dietitian"]);
    expect(instanceInitial("  cracovia")).toBe("C");
    expect(instanceInitial("")).toBe("?");
  });

  test("l'ultima istanza usata sta per account, come il resto del chrome", () => {
    expect(instanceStoreKey("u1", "trips")).toBe("fuegolab:instance:u1:trips");
    writeStoredInstance("u1", "trips", "viaggio-1");
    expect(readStoredInstance("u1", "trips")).toBe("viaggio-1");
    // Lo stesso browser, un altro account: l'istanza dell'altro non si eredita.
    expect(readStoredInstance("u2", "trips")).toBeNull();
  });
});

describe("pannello per agente (ticket 195)", () => {
  const pannello = (label: string) => ({ label });

  test("ogni agente può dichiarare il proprio pannello; etichetta e slug sono i suoi", () => {
    const agenti = [
      { id: "coach", panel: pannello("Allenamento") },
      { id: "dietitian", panel: pannello("Dieta") },
    ];
    // Due pannelli di agente, nessun pannello condiviso del plugin.
    expect(activePanel(agenti, "coach", null)).toEqual({
      label: "Allenamento",
      agent: agenti[0],
      shared: null,
    });
    expect(activePanel(agenti, "dietitian", null)).toEqual({
      label: "Dieta",
      agent: agenti[1],
      shared: null,
    });
    // Lo slug segue il pannello dell'agente attivo.
    expect(panelSegment(activePanel(agenti, "coach", null)!.label)).toBe("allenamento");
    expect(panelSegment(activePanel(agenti, "dietitian", null)!.label)).toBe("dieta");
  });

  test("l'agente senza pannello eredita quello condiviso del plugin (Fitness, Libri)", () => {
    const condiviso = pannello("Libreria");
    const agenti = [{ id: "librarian" }];
    expect(activePanel(agenti, "librarian", condiviso)).toEqual({
      label: "Libreria",
      agent: null,
      shared: condiviso,
    });
    // Un agente con pannello proprio non usa il condiviso: vince il suo.
    const misti = [{ id: "a", panel: pannello("Suo") }, { id: "b" }];
    expect(activePanel(misti, "a", condiviso)?.label).toBe("Suo");
    expect(activePanel(misti, "b", condiviso)?.shared).toBe(condiviso);
  });

  test("senza pannello dell'agente né condiviso non c'è pannello (hasPanel: false)", () => {
    expect(activePanel([{ id: "curator" }], "curator", null)).toBeNull();
    expect(activePanel([], null, undefined)).toBeNull();
    // Un agente ignoto ricade sul condiviso, come l'URL vecchio ricade sul primo agente.
    expect(activePanel([{ id: "curator" }], "sparito", pannello("Dati"))?.label).toBe("Dati");
  });

  test("il parser riconosce lo slug di qualunque pannello dichiarato dall'app", () => {
    const slugs = panelSlugs(null, [
      { panel: pannello("Allenamento") },
      { panel: pannello("Dieta") },
    ]);
    expect(slugs).toEqual(["allenamento", "dieta"]);
    // Lo slug può stare prima o dopo il prefisso dell'agente.
    expect(parseShellPath("/a/dietitian/dieta", slugs).surface).toBe("panel");
    expect(parseShellPath("/a/dietitian/dieta", slugs).agentId).toBe("dietitian");
    expect(parseShellPath("/allenamento", slugs).surface).toBe("panel");
    // Uno slug di un altro agente resta la superficie pannello (l'agente attivo decide
    // quale contenuto mostrare); uno sconosciuto ricade sulla chat.
    expect(parseShellPath("/a/coach/dieta", slugs).surface).toBe("panel");
    expect(parseShellPath("/altro", slugs).surface).toBe("chat");
  });

  test("con un solo pannello (o nessuno) la lista degli slug è quella di sempre", () => {
    type Agente = { id: string; panel?: { label: string } };
    const senzaPannello: Agente[] = [{ id: "librarian" }];
    const conPannello: Agente[] = [{ id: "librarian", panel: pannello("Libreria") }];
    expect(panelSlugs({ label: "Libreria" }, senzaPannello)).toEqual(["libreria"]);
    expect(panelSlugs({ label: "Libreria" }, conPannello)).toEqual(["libreria"]);
    expect(panelSlugs(null, [{ id: "curator" }] as Agente[])).toEqual([]);
    // Nessun pannello condiviso (undefined) e nessun agente con pannello → nessuna superficie.
    expect(parseShellPath("/pannello", []).surface).toBe("chat");
  });
});
