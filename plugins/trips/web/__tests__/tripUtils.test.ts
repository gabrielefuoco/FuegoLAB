import { describe, expect, test } from "bun:test";
import type { TripDay, TripDocument, TripStage } from "../../types";
import {
  dayMetaLine,
  dayTabLabel,
  descriptionPreview,
  findTimeCollisions,
  groupDocumentsByStage,
  groupStagesByDay,
  mapsUrl,
  mimeFromFilename,
  moveStageToDay,
  moveStageWithinDay,
  parentWorkspacePath,
  parseTimeSlot,
  resolveSelectedDayId,
  sortDays,
  sortStages,
  subStepsToText,
  textToSubSteps,
} from "../tripUtils";

function makeDay(over: Partial<TripDay> = {}): TripDay {
  return {
    id: "d1",
    title: "Giorno 1",
    subtitle: null,
    zones: null,
    dateStr: null,
    dayName: null,
    anchorAddress: null,
    anchorLat: null,
    anchorLng: null,
    sortOrder: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeStage(over: Partial<TripStage> = {}): TripStage {
  return {
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    timeSlot: null,
    icon: null,
    activityTitle: "Tappa",
    description: null,
    lat: null,
    lng: null,
    locationAddress: null,
    subSteps: [],
    imageUrl: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeDocument(over: Partial<TripDocument> = {}): TripDocument {
  return {
    id: "doc1",
    stageId: "s1",
    file: "inbox/biglietto.pdf",
    fileName: "biglietto.pdf",
    fileType: "application/pdf",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

describe("ordine e raggruppamento", () => {
  test("sortDays ordina per sortOrder, poi creazione, poi id", () => {
    const days = [
      makeDay({ id: "b", sortOrder: 1, createdAt: "2026-12-02T10:00:00.000Z" }),
      makeDay({ id: "a", sortOrder: 0 }),
      makeDay({ id: "c", sortOrder: 1, createdAt: "2026-12-01T10:00:00.000Z" }),
    ];
    expect(sortDays(days).map((day) => day.id)).toEqual(["a", "c", "b"]);
  });

  test("sortStages e groupStagesByDay rispettano sortOrder dentro il giorno", () => {
    const stages = [
      makeStage({ id: "s3", dayId: "d2", sortOrder: 0 }),
      makeStage({ id: "s2", dayId: "d1", sortOrder: 1 }),
      makeStage({ id: "s1", dayId: "d1", sortOrder: 0 }),
    ];
    expect(sortStages(stages).map((stage) => stage.id)).toEqual(["s1", "s3", "s2"]);
    const grouped = groupStagesByDay(stages);
    expect(Object.keys(grouped).sort()).toEqual(["d1", "d2"]);
    expect(grouped.d1!.map((stage) => stage.id)).toEqual(["s1", "s2"]);
    expect(grouped.d2!.map((stage) => stage.id)).toEqual(["s3"]);
  });

  test("groupDocumentsByStage indicizza per tappa", () => {
    const docs = [
      makeDocument({ id: "a", stageId: "s1" }),
      makeDocument({ id: "b", stageId: "s2" }),
      makeDocument({ id: "c", stageId: "s1" }),
    ];
    const grouped = groupDocumentsByStage(docs);
    expect(grouped.s1!.map((doc) => doc.id)).toEqual(["a", "c"]);
    expect(grouped.s2!.map((doc) => doc.id)).toEqual(["b"]);
    expect(grouped.s3).toBe(undefined);
  });

  test("resolveSelectedDayId tiene il giorno scelto se esiste, altrimenti il primo", () => {
    const days = [makeDay({ id: "d1" }), makeDay({ id: "d2", sortOrder: 1 })];
    expect(resolveSelectedDayId(days, "d2")).toBe("d2");
    expect(resolveSelectedDayId(days, "cancellato")).toBe("d1");
    expect(resolveSelectedDayId(days, null)).toBe("d1");
    expect(resolveSelectedDayId([], "d1")).toBeNull();
  });

  test("dayTabLabel e dayMetaLine compongono le etichette del giorno", () => {
    expect(dayTabLabel(makeDay({ title: "  Cracovia  " }), 0)).toBe("Cracovia");
    expect(dayTabLabel(makeDay({ title: "   " }), 2)).toBe("Giorno 3");
    expect(
      dayMetaLine(
        makeDay({ dayName: "Sabato", dateStr: "12 luglio", zones: "Kazimierz" }),
      ),
    ).toBe("Sabato · 12 luglio · Kazimierz");
    expect(dayMetaLine(makeDay({ dayName: "Sabato", zones: "  " }))).toBe("Sabato");
    expect(dayMetaLine(makeDay())).toBe("");
  });
});

describe("spostamenti delle tappe", () => {
  test("moveStageWithinDay riscrive solo le tappe che cambiano posto", () => {
    const stages = [
      makeStage({ id: "a", sortOrder: 0 }),
      makeStage({ id: "b", sortOrder: 1 }),
      makeStage({ id: "c", sortOrder: 2 }),
    ];
    // b sale sopra a: b→0, a→1; c resta 2 e non compare fra le patch.
    expect(moveStageWithinDay(stages, "b", "up")).toEqual([
      { id: "b", sortOrder: 0 },
      { id: "a", sortOrder: 1 },
    ]);
    expect(moveStageWithinDay(stages, "a", "down")).toEqual([
      { id: "b", sortOrder: 0 },
      { id: "a", sortOrder: 1 },
    ]);
  });

  test("moveStageWithinDay non muove oltre i bordi né id sconosciuti", () => {
    const stages = [makeStage({ id: "a", sortOrder: 0 }), makeStage({ id: "b", sortOrder: 1 })];
    expect(moveStageWithinDay(stages, "a", "up")).toBeNull();
    expect(moveStageWithinDay(stages, "b", "down")).toBeNull();
    expect(moveStageWithinDay(stages, "ghost", "up")).toBeNull();
    expect(moveStageWithinDay([], "a", "up")).toBeNull();
  });

  test("moveStageToDay accoda nel giorno di arrivo e ricompatta quello di partenza", () => {
    const stages = [
      makeStage({ id: "a", dayId: "d1", sortOrder: 0 }),
      makeStage({ id: "b", dayId: "d1", sortOrder: 1 }),
      makeStage({ id: "c", dayId: "d1", sortOrder: 2 }),
      makeStage({ id: "x", dayId: "d2", sortOrder: 0 }),
    ];
    // b va in d2: d1 si ricompatta (c→1), b prende sortOrder 1 in d2 (dopo x).
    const patches = moveStageToDay(stages, "b", "d2")!;
    expect(patches).toEqual([
      { id: "c", dayId: "d1", sortOrder: 1 },
      { id: "b", dayId: "d2", sortOrder: 1 },
    ]);
  });

  test("moveStageToDay non fa niente se la tappa è già lì o non esiste", () => {
    const stages = [makeStage({ id: "a", dayId: "d1", sortOrder: 0 })];
    expect(moveStageToDay(stages, "a", "d1")).toBeNull();
    expect(moveStageToDay(stages, "ghost", "d2")).toBeNull();
  });
});

describe("orari", () => {
  test("parseTimeSlot legge un'ora sola, un intervallo e più orari", () => {
    expect(parseTimeSlot("10:00")).toEqual({ start: 600, end: 630 });
    expect(parseTimeSlot("10:00 - 12:00")).toEqual({ start: 600, end: 720 });
    expect(parseTimeSlot("10:00; 15:00")).toEqual({ start: 600, end: 900 });
    expect(parseTimeSlot("9:30")).toEqual({ start: 570, end: 600 });
  });

  test("parseTimeSlot ignora il testo senza orari e ripara la fine prima dell'inizio", () => {
    expect(parseTimeSlot(null)).toBeNull();
    expect(parseTimeSlot("")).toBeNull();
    expect(parseTimeSlot("al mattino")).toBeNull();
    expect(parseTimeSlot("12:00 - 11:00")).toEqual({ start: 720, end: 750 });
  });

  test("findTimeCollisions segnala le coppie che si sovrappongono, non le adiacenti", () => {
    const stages = [
      makeStage({ id: "a", timeSlot: "10:00 - 12:00" }),
      makeStage({ id: "b", timeSlot: "11:30 - 13:00" }),
      makeStage({ id: "c", timeSlot: "13:00 - 14:00" }),
      makeStage({ id: "d", timeSlot: null }),
      makeStage({ id: "e", timeSlot: "15:00" }),
    ];
    const colliding = findTimeCollisions(stages);
    expect([...colliding].sort()).toEqual(["a", "b"]);
  });

  test("findTimeCollisions senza orari non segnala niente", () => {
    expect(findTimeCollisions([makeStage({ id: "a" })]).size).toBe(0);
  });
});

describe("sotto-passi, luoghi, file", () => {
  test("sotto-passi: testo ↔ elenco, una riga non vuota per passo", () => {
    const steps = ["Comprare i biglietti", "Visitare la cappella"];
    expect(subStepsToText(steps)).toBe("Comprare i biglietti\nVisitare la cappella");
    expect(textToSubSteps("  Comprare i biglietti \r\n\n Visitare la cappella\n")).toEqual(steps);
    expect(textToSubSteps("")).toEqual([]);
  });

  test("descriptionPreview toglie i simboli markdown e accorcia", () => {
    expect(descriptionPreview("## Titolo\n\n**Bello** [qui](https://x.test)")).toBe(
      "Titolo Bello qui",
    );
    expect(descriptionPreview("```codes``` e testo")).toBe("e testo");
    expect(descriptionPreview("a".repeat(30), 10)).toBe(`${"a".repeat(9)}…`);
  });

  test("mapsUrl preferisce l'indirizzo, ripiega sulle coordinate, niente senza luogo", () => {
    expect(mapsUrl(makeStage({ locationAddress: "Wawel 5, Cracovia" }))).toBe(
      "https://www.google.com/maps/search/?api=1&query=Wawel%205%2C%20Cracovia",
    );
    expect(mapsUrl(makeStage({ lat: 50.05, lng: 19.93 }))).toBe(
      "https://www.google.com/maps/search/?api=1&query=50.05%2C19.93",
    );
    expect(mapsUrl(makeStage())).toBeNull();
  });

  test("mimeFromFilename riconosce i documenti di viaggio e ripiega su octet-stream", () => {
    expect(mimeFromFilename("biglietto.PDF")).toBe("application/pdf");
    expect(mimeFromFilename("foto.jpeg")).toBe("image/jpeg");
    expect(mimeFromFilename("prenotazione.csv")).toBe("text/csv");
    expect(mimeFromFilename("strano.bin")).toBe("application/octet-stream");
    expect(mimeFromFilename("senzaEstensione")).toBe("application/octet-stream");
  });

  test("parentWorkspacePath risale di una cartella, mai oltre la radice", () => {
    expect(parentWorkspacePath("inbox/tickets/biglietto.pdf")).toBe("inbox/tickets");
    expect(parentWorkspacePath("inbox/tickets")).toBe("inbox");
    expect(parentWorkspacePath("inbox")).toBeNull();
  });
});
