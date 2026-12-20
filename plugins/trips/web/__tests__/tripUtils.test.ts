import { describe, expect, test } from "bun:test";
import type { TripDay, TripDocument, TripStage } from "../../types";
import {
  buildStageModificationPrompt,
  dayMetaLine,
  dayTabLabel,
  descriptionPreview,
  findTimeCollisions,
  groupDocumentsByStage,
  groupStagesByDay,
  hasValidStagePhotoCoordinates,
  mapsUrl,
  parseTimeSlot,
  resolveSelectedDayId,
  sortDays,
  sortStages,
  stagePhotoUrl,
  stagePhotosListUrl,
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
});

describe("luoghi, foto e bozze chat", () => {
  test("descriptionPreview toglie i simboli markdown e accorcia", () => {
    expect(descriptionPreview("## Titolo\n\n**Bello** [qui](https://x.test)")).toBe(
      "Titolo Bello qui",
    );
    expect(descriptionPreview("```codes``` e testo")).toBe("e testo");
    expect(descriptionPreview("a".repeat(30), 10)).toBe(`${"a".repeat(9)}…`);
  });

  test("mapsUrl preferisce le coordinate, ripiega sull'indirizzo, niente senza luogo", () => {
    // Con coordinate valide il link punta al punto esatto, anche se l'indirizzo è parziale
    // (QA1 BUG-3: «1100-148 Lisbona, Portogallo» non identifica la Praça do Comércio).
    expect(
      mapsUrl(
        makeStage({
          activityTitle: "Praça do Comércio",
          locationAddress: "1100-148 Lisbona, Portogallo",
          lat: 38.7072828,
          lng: -9.1363613,
        }),
      ),
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=38.7072828%2C-9.1363613",
    );
    // Vienna: indirizzo completo ma le coordinate restano la sorgente più precisa.
    expect(
      mapsUrl(
        makeStage({
          activityTitle: "Stephansdom",
          locationAddress: "Stephansplatz 3, 1010 Wien, Austria",
          lat: 48.2085,
          lng: 16.3731,
        }),
      ),
    ).toBe("https://www.google.com/maps/search/?api=1&query=48.2085%2C16.3731");
    // Senza coordinate si usa l'indirizzo (comportamento di prima).
    expect(mapsUrl(makeStage({ locationAddress: "Wawel 5, Cracovia" }))).toBe(
      "https://www.google.com/maps/search/?api=1&query=Wawel%205%2C%20Cracovia",
    );
    // Coordinate non finite = come se non ci fossero.
    expect(
      mapsUrl(makeStage({ locationAddress: "Wawel 5, Cracovia", lat: Number.NaN, lng: 19.93 })),
    ).toBe("https://www.google.com/maps/search/?api=1&query=Wawel%205%2C%20Cracovia");
    expect(mapsUrl(makeStage())).toBeNull();
  });

  test("stagePhotoUrl e stagePhotosListUrl supportano coordinate valide o nome+indirizzo e omettono (0,0)", () => {
    expect(stagePhotoUrl(makeStage({ activityTitle: "Cattedrale" }))).toBeNull();
    expect(stagePhotosListUrl(makeStage({ activityTitle: "Cattedrale" }))).toBeNull();
    expect(
      stagePhotoUrl(makeStage({ activityTitle: "Cattedrale", lat: 0, lng: 0 })),
    ).toBeNull();
    expect(
      stagePhotosListUrl(makeStage({ activityTitle: "Cattedrale", lat: 0, lng: 0 })),
    ).toBeNull();
    expect(hasValidStagePhotoCoordinates(makeStage({ lat: 0, lng: 0 }))).toBe(false);

    expect(
      stagePhotoUrl(
        makeStage({ activityTitle: "Cattedrale di Santo Stefano", lat: 48.2085, lng: 16.3731 }),
        2,
      ),
    ).toBe(
      "/api/places/photo?name=Cattedrale%20di%20Santo%20Stefano&lat=48.2085&lng=16.3731&i=2",
    );

    // Coordinate (0,0) ma indirizzo presente: usa nome+indirizzo senza lat=0,lng=0
    expect(
      stagePhotoUrl(
        makeStage({
          activityTitle: "PARÉMI",
          locationAddress: "Bäckerstraße 10, 1010 Wien",
          lat: 0,
          lng: 0,
        }),
      ),
    ).toBe(
      "/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&i=0",
    );
    expect(
      stagePhotosListUrl(
        makeStage({
          activityTitle: "PARÉMI",
          locationAddress: "Bäckerstraße 10, 1010 Wien",
          lat: 0,
          lng: 0,
        }),
      ),
    ).toBe(
      "/api/places/photos?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&limit=6",
    );
    expect(
      stagePhotosListUrl(
        makeStage({
          activityTitle: "Wawel",
          locationAddress: "Wawel 5, Cracovia",
          lat: 50.0546,
          lng: 19.9354,
        }),
      ),
    ).toBe(
      "/api/places/photos?name=Wawel&address=Wawel%205%2C%20Cracovia&lat=50.0546&lng=19.9354&limit=6",
    );
  });

  test("buildStageModificationPrompt formatta la bozza con titolo e giorno", () => {
    expect(buildStageModificationPrompt({ activityTitle: "Hofburg" }, "Giorno 1")).toBe(
      'Vorrei modificare la tappa "Hofburg" (Giorno 1): ',
    );
    expect(buildStageModificationPrompt({ activityTitle: "Hofburg" })).toBe(
      'Vorrei modificare la tappa "Hofburg": ',
    );
  });
});
