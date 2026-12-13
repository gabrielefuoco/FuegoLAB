import { beforeEach, describe, expect, test } from "bun:test";
import type { ChatSummary } from "@fuegolab/shared/apps";
import {
  CHAT_MIN,
  PANEL_DEFAULT,
  PANEL_MAX,
  PANEL_MIN,
  chatTimeLabel,
  clampPanelWidth,
  dayBucket,
  groupChats,
  panelMaxWidth,
  panelSegment,
  parseShellPath,
  readShellPrefs,
  shellPath,
  shellStoreKey,
  subPath,
  writeShellPrefs,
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
    });
    expect(parseShellPath("/file", "libreria")).toEqual({
      surface: "file",
      fileTab: "file",
      chatId: null,
    });
    expect(parseShellPath("/file/artefatti", "libreria")).toEqual({
      surface: "file",
      fileTab: "artifacts",
      chatId: null,
    });
    expect(parseShellPath("/chat/abc-123", "libreria").chatId).toBe("abc-123");
  });

  test("andata e ritorno: quello che si scrive si rilegge", () => {
    const percorsi = [
      { surface: "chat" as const, fileTab: "file" as const, chatId: null },
      { surface: "panel" as const, fileTab: "file" as const, chatId: null },
      { surface: "file" as const, fileTab: "artifacts" as const, chatId: null },
      { surface: "chat" as const, fileTab: "file" as const, chatId: "abc-123" },
    ];
    for (const route of percorsi) {
      const path = shellPath("/books", "libreria", route);
      expect(path.startsWith("/books")).toBe(true);
      expect(parseShellPath(subPath(path, "/books"), "libreria")).toEqual(route);
    }
    // La chat senza id è la radice dell'app, non `/books/chat`.
    expect(shellPath("/books", "libreria", percorsi[0]!)).toBe("/books");
    expect(shellPath("/books", "libreria", percorsi[2]!)).toBe("/books/file/artefatti");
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
