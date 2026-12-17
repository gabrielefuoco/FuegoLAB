import { describe, expect, test } from "bun:test";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import type { ChatSummary } from "@fuegolab/shared/apps";
import {
  CHAT_LIMIT,
  activeChatIdFor,
  buildCommands,
  flattenCommands,
  matchesQuery,
  nextIndex,
  normalize,
  optionId,
  resolveAppRoute,
  searchCommands,
  type CommandApp,
  type CommandItem,
  type CommandSources,
} from "../commands";

/**
 * Le regole della palette (ticket 166), senza DOM.
 *
 * Tre cose che nessun test di rendering direbbe: quali fonti compaiono **dove** (dal
 * launcher non ci sono né agenti né chat né azioni del guscio), come si filtra, e quale
 * chat è «quella aperta» quando l'URL non la nomina.
 */

const APPS: CommandApp[] = [
  {
    id: "books",
    name: "Libri",
    tagline: "La tua libreria",
    basePath: "/books",
    agents: [{ id: "librarian", name: "Bibliotecario", description: "Cerca fra i libri" }],
  },
  {
    id: "fitness",
    name: "Fitness",
    tagline: "Allenamento e dieta",
    basePath: "/fitness",
    agents: [
      { id: "coach", name: "Coach", description: "Scheda e progressi" },
      { id: "dietitian", name: "Dietista", description: "Ricette e macro" },
    ],
  },
];

function chat(over: Partial<ChatSummary> = {}): ChatSummary {
  return {
    id: "chat-1",
    appId: "books",
    agentId: "librarian",
    title: "Chat della libreria",
    archived: false,
    lastContextTokens: null,
    pendingCount: 0,
    updatedAt: "2026-12-16T10:00:00.000Z",
    ...over,
  };
}

function artefatto(over: Partial<ArtifactDto> = {}): ArtifactDto {
  return {
    id: "a1",
    instanceId: "inst-books-a",
    appId: "books",
    path: "briefings/2026-12-16.md",
    kind: "md",
    title: "Il briefing di oggi",
    createdByKind: "agent",
    createdBy: "curatore",
    chatId: "chat-1",
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    date: "2026-12-16T10:00:00.000Z",
    tags: [],
    status: null,
    order: null,
    frontmatter: {},
    ...over,
  };
}

function sorgenti(over: Partial<CommandSources> = {}): CommandSources {
  return {
    apps: APPS,
    currentAppId: "books",
    chats: [chat()],
    routeChatId: null,
    routeAgentId: null,
    storedAgentId: null,
    artifacts: [],
    shellConnected: true,
    queue: null,
    ...over,
  };
}

const ids = (items: CommandItem[]) => items.map((item) => item.id);

describe("resolveAppRoute", () => {
  test("dal launcher nessuna app: si naviga soltanto", () => {
    const route = resolveAppRoute("/", APPS);
    expect(route.app).toBeNull();
    expect(route.chatId).toBeNull();
    expect(route.agentId).toBeNull();
  });

  test("legge chat e agente dall'URL della cornice", () => {
    const chatRoute = resolveAppRoute("/books/chat/chat-7", APPS);
    expect(chatRoute.app?.id).toBe("books");
    expect(chatRoute.chatId).toBe("chat-7");
    expect(chatRoute.agentId).toBeNull();

    const agenteRoute = resolveAppRoute("/fitness/a/dietitian", APPS);
    expect(agenteRoute.app?.id).toBe("fitness");
    expect(agenteRoute.chatId).toBeNull();
    expect(agenteRoute.agentId).toBe("dietitian");

    const artifactsRoute = resolveAppRoute("/books/artifacts", APPS);
    expect(artifactsRoute.app?.id).toBe("books");
    expect(artifactsRoute.chatId).toBeNull();
    // Il vecchio percorso della pagina File non è più una superficie: resta l'app, chat.
    const legacyRoute = resolveAppRoute("/books/file/artefatti", APPS);
    expect(legacyRoute.app?.id).toBe("books");
    expect(legacyRoute.chatId).toBeNull();
  });

  test("confronta il segmento, non il prefisso di testo: /bookshelf non è /books", () => {
    expect(resolveAppRoute("/bookshelf", APPS).app).toBeNull();
  });

  test("/routines non è un'app", () => {
    expect(resolveAppRoute("/routines", APPS).app).toBeNull();
  });
});

describe("buildCommands: le fonti, secondo dove sei", () => {
  test("dentro un'app: azioni, app, agenti dell'app corrente, chat, artefatti", () => {
    const items = buildCommands(
      sorgenti({ artifacts: [artefatto(), artefatto({ id: "a2", title: "Report", path: "report/index.html", kind: "html" })] }),
    );
    expect(ids(items)).toEqual([
      "action:new-chat",
      "action:settings",
      "app:books",
      "app:fitness",
      "agent:books:librarian",
      "chat:chat-1",
      "artifact:a1",
      "artifact:a2",
    ]);
  });

  test("dal launcher: niente agenti, chat, artefatti né azioni del guscio", () => {
    const items = buildCommands(
      sorgenti({ currentAppId: null, shellConnected: false, chats: [chat()], artifacts: [artefatto()] }),
    );
    expect(ids(items)).toEqual(["app:books", "app:fitness"]);
  });

  test("ogni artefatto dell'istanza apre il documento nella superficie Artefatti", () => {
    const items = buildCommands(sorgenti({ artifacts: [artefatto()] }));
    const voce = items.find((item) => item.id === "artifact:a1");
    expect(voce?.action).toEqual({
      type: "navigate",
      to: "/books/artifacts?artefatto=a1",
    });
  });

  test("la coda compare solo se la chat attiva ne ha una (o è ferma)", () => {
    const ferma = buildCommands(
      sorgenti({ queue: { chatId: "chat-1", paused: true, waiting: 2 } }),
    ).find((item) => item.id.startsWith("action:queue:"));
    expect(ferma?.label).toBe("Riprendi la coda");
    expect(ferma?.hint).toBe("2 messaggi in coda");
    expect(ferma?.action).toEqual({ type: "queue", chatId: "chat-1", paused: true });

    const vuota = buildCommands(sorgenti({ queue: { chatId: "chat-1", paused: false, waiting: 0 } }));
    expect(ids(vuota).some((id) => id.startsWith("action:queue:"))).toBe(false);

    const inCorso = buildCommands(
      sorgenti({ queue: { chatId: "chat-1", paused: false, waiting: 1 } }),
    ).find((item) => item.id.startsWith("action:queue:"));
    expect(inCorso?.label).toBe("Ferma la coda");
    expect(inCorso?.hint).toBe("1 messaggio in coda");
  });

  test("nessuna azione distruttiva: cancella e archivia non esistono nella palette", () => {
    const items = buildCommands(sorgenti({ queue: { chatId: "chat-1", paused: true, waiting: 3 } }));
    const vietate = ["elimina", "archivia", "rimuovi", "cancella", "delete", "archive"];
    // Le azioni sono il gruppo che agisce: le altre voci navigano soltanto.
    const azioni = items.filter((item) => item.group === "actions");
    expect(azioni.length).toBe(3);
    for (const azione of azioni) {
      expect(["shell", "queue"].includes(azione.action.type)).toBe(true);
      for (const parola of vietate) {
        expect(`${azione.label} ${azione.keywords}`.toLowerCase().includes(parola)).toBe(false);
      }
      expect(JSON.stringify(azione.action).toLowerCase().includes("delete")).toBe(false);
    }
  });

  test("i risultati navigano davvero: rotta dell'app, dell'agente e della chat", () => {
    const items = buildCommands(sorgenti());
    const to = (id: string) => {
      const action = items.find((item) => item.id === id)?.action;
      return action?.type === "navigate" ? action.to : null;
    };
    expect(to("app:fitness")).toBe("/fitness");
    expect(to("agent:books:librarian")).toBe("/books/a/librarian");
    expect(to("chat:chat-1")).toBe("/books/chat/chat-1");
  });
});

describe("filtro", () => {
  test("minuscole e senza accenti: «citta» trova «Città»", () => {
    const item: CommandItem = {
      id: "chat:c",
      group: "chats",
      label: "Città di carta",
      keywords: "",
      action: { type: "navigate", to: "/books/chat/c" },
    };
    expect(matchesQuery(item, "citta")).toBe(true);
    expect(matchesQuery(item, "CITTÀ")).toBe(true);
    expect(normalize(" Perché ")).toBe("perche");
  });

  test("più termini: devono esserci tutti", () => {
    const item: CommandItem = {
      id: "chat:c",
      group: "chats",
      label: "Chat della libreria",
      hint: "Bibliotecario",
      keywords: "librarian",
      action: { type: "navigate", to: "/books/chat/c" },
    };
    expect(matchesQuery(item, "libr chat")).toBe(true);
    expect(matchesQuery(item, "libr fitness")).toBe(false);
  });

  test("«dietist» filtra agente e chat; i gruppi vuoti spariscono", () => {
    const groups = searchCommands(
      sorgenti({
        currentAppId: "fitness",
        chats: [
          chat({ id: "c-coach", appId: "fitness", agentId: "coach", title: "Scheda" }),
          chat({ id: "c-dieta", appId: "fitness", agentId: "dietitian", title: "Ricette" }),
        ],
      }),
      "dietist",
    );
    expect(groups.map((g) => g.id)).toEqual(["agents", "chats"]);
    expect(flattenCommands(groups).map((i) => i.label)).toEqual(["Dietista", "Ricette"]);
  });

  test("«libr» trova anche l'app Libri: il filtro guarda etichetta e parole chiave", () => {
    const groups = searchCommands(sorgenti(), "libr");
    expect(groups.map((g) => g.id)).toEqual(["actions", "apps", "agents", "chats"]);
    expect(flattenCommands(groups).some((i) => i.id === "app:books")).toBe(true);
  });

  test("ricerca vuota: tutti i gruppi, nell'ordine deciso", () => {
    const groups = searchCommands(sorgenti({ artifacts: [artefatto()] }), "   ");
    expect(groups.map((g) => g.id)).toEqual([
      "actions",
      "apps",
      "agents",
      "chats",
      "artifacts",
    ]);
  });

  test("nessun risultato: nessun gruppo (la palette mostra il vuoto)", () => {
    expect(searchCommands(sorgenti(), "zzzznulla")).toEqual([]);
  });

  test("le chat hanno un tetto, il resto no", () => {
    const tante = Array.from({ length: CHAT_LIMIT + 5 }, (_, i) =>
      chat({ id: `chat-${i}`, title: `Conversazione ${i}` }),
    );
    const gruppi = searchCommands(sorgenti({ chats: tante }), "");
    const voci = flattenCommands(gruppi).filter((i) => i.group === "chats");
    expect(voci.length).toBe(CHAT_LIMIT);
    expect(voci[0]?.label).toBe("Conversazione 0");
    // Il tetto vale sulle chat, non sull'elenco delle app.
    expect(flattenCommands(gruppi).filter((i) => i.group === "apps").length).toBe(2);
  });
});

describe("voce attiva", () => {
  test("le frecce girano in tondo, e da «niente attivo» partono dal primo o dall'ultimo", () => {
    expect(nextIndex(0, 1, 3)).toBe(1);
    expect(nextIndex(2, 1, 3)).toBe(0);
    expect(nextIndex(0, -1, 3)).toBe(2);
    expect(nextIndex(-1, 1, 3)).toBe(0);
    expect(nextIndex(-1, -1, 3)).toBe(2);
    expect(nextIndex(0, 1, 0)).toBe(-1);
  });

  test("l'id dell'opzione è un id DOM valido anche se la voce ha «:» e «/»", () => {
    const id = optionId({
      id: "agent:books:librarian/x",
      group: "agents",
      label: "Bibliotecario",
      keywords: "",
      action: { type: "navigate", to: "/books" },
    });
    expect(id).toBe("command-option-agent-books-librarian-x");
  });
});

describe("quale chat è quella aperta", () => {
  test("se l'URL la nomina, vince l'URL", () => {
    expect(
      activeChatIdFor({
        routeChatId: "chat-9",
        chats: [chat()],
        agentId: "librarian",
        multiAgent: false,
      }),
    ).toBe("chat-9");
  });

  test("senza chat nell'URL: l'ultima non archiviata dell'agente attivo", () => {
    const chats = [
      chat({ id: "c-arch", title: "Archiviata", archived: true }),
      chat({ id: "c-altro", title: "Di un altro agente", agentId: "coach" }),
      chat({ id: "c-mia", title: "Mia" }),
    ];
    expect(
      activeChatIdFor({ routeChatId: null, chats, agentId: "librarian", multiAgent: true }),
    ).toBe("c-mia");
  });

  test("con un agente solo non si filtra per agente", () => {
    const chats = [chat({ id: "c-uno", title: "Unica", agentId: "qualsiasi" })];
    expect(
      activeChatIdFor({ routeChatId: null, chats, agentId: "librarian", multiAgent: false }),
    ).toBe("c-uno");
  });

  test("senza chat: nessuna", () => {
    expect(
      activeChatIdFor({ routeChatId: null, chats: [], agentId: "librarian", multiAgent: false }),
    ).toBeNull();
  });
});
