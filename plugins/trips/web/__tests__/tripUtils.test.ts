import { describe, expect, test } from "bun:test";
import type { TripDay, TripDocument, TripStage } from "../../types";
import {
  compactDayDate,
  dayTabLabel,
  descriptionPreview,
  findTimeCollisions,
  groupDocumentsByStage,
  groupStagesByDay,
  hasValidStagePhotoCoordinates,
  isGenericDayTitle,
  mapsUrl,
  parseTimeSlot,
  resolveSelectedDayId,
  sortDays,
  sortStages,
  formatRatingIt,
  formatReviewsIt,
  stageAddresses,
  stageHours,
  stagePhotoUrl,
  stagePhotosListUrl,
  tripDateRange,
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
    anchorApprox: false,
    sortOrder: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeStage(
  over: Partial<TripStage & { placeId?: string | null }> = {},
): TripStage & { placeId?: string | null } {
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
    placeId: null,
    subSteps: [],
    imageUrl: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  } as TripStage & { placeId?: string | null };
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

  test("dayTabLabel mostra solo Giorno N per titoli generici e il titolo se personalizzato", () => {
    expect(dayTabLabel(makeDay({ title: "Giorno 1 — Vienna" }), 0)).toBe("Giorno 1");
    expect(dayTabLabel(makeDay({ title: "Giorno 2 – Centro" }), 1)).toBe("Giorno 2");
    expect(dayTabLabel(makeDay({ title: "Giorno 3 Vienna" }), 2)).toBe("Giorno 3");
    expect(dayTabLabel(makeDay({ title: "  Arrivo a Vienna  " }), 0)).toBe("Arrivo a Vienna");
    expect(dayTabLabel(makeDay({ title: "   " }), 2)).toBe("Giorno 3");

    expect(isGenericDayTitle("Giorno 1 — Vienna")).toBe(true);
    expect(isGenericDayTitle("Giorno 1")).toBe(true);
    expect(isGenericDayTitle("Arrivo a Vienna")).toBe(false);
  });

  test("tripDateRange e compactDayDate formattano intervalli e date compatte", () => {
    const viennaDays = [
      makeDay({ id: "d1", dateStr: "2027-01-14" }),
      makeDay({ id: "d2", dateStr: "2027-01-15" }),
      makeDay({ id: "d3", dateStr: "2027-01-16" }),
      makeDay({ id: "d4", dateStr: "2027-01-17" }),
    ];
    expect(tripDateRange(viennaDays)).toBe("14–17 gennaio 2027");
    expect(
      tripDateRange([
        makeDay({ id: "d1", dateStr: "2027-01-30" }),
        makeDay({ id: "d2", dateStr: "2027-02-02" }),
      ]),
    ).toBe("30 gen – 2 feb 2027");
    expect(tripDateRange([makeDay({ id: "d1", dateStr: "2027-01-14" })])).toBe(
      "14 gennaio 2027",
    );
    expect(tripDateRange([makeDay()])).toBeNull();

    expect(compactDayDate(makeDay({ dateStr: "2027-01-14" }))).toBe("gio 14 gen");
    expect(
      compactDayDate(makeDay({ dayName: "Sabato", dateStr: "12 luglio", zones: "Kazimierz" })),
    ).toBe("sab 12 lug");
    expect(compactDayDate(makeDay({ dayName: "Sabato" }))).toBe("Sabato");
    expect(compactDayDate(makeDay())).toBeNull();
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

  test("mapsUrl costruisce nome+indirizzo senza duplicazioni, aggiunge query_place_id e ripiega su coordinate", () => {
    expect(
      mapsUrl(
        makeStage({
          activityTitle: "Cattedrale di Santo Stefano",
          locationAddress: "Stephansplatz 3, 1010 Wien",
          lat: 48.2085,
          lng: 16.3731,
          placeId: "ChIJ-stephansdom",
        }),
      ),
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=Cattedrale%20di%20Santo%20Stefano%2C%20Stephansplatz%203%2C%201010%20Wien&query_place_id=ChIJ-stephansdom",
    );

    // Se l'indirizzo contiene già il titolo (case-insensitive), nessuna duplicazione
    expect(
      mapsUrl(
        makeStage({
          activityTitle: "Wawel",
          locationAddress: "Wawel 5, Cracovia",
        }),
      ),
    ).toBe("https://www.google.com/maps/search/?api=1&query=Wawel%205%2C%20Cracovia");

    // Se il titolo contiene già l'indirizzo, usa il titolo
    expect(
      mapsUrl(
        makeStage({
          activityTitle: "Caffè in Piazza Navona, Roma",
          locationAddress: "piazza navona, roma",
        }),
      ),
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=Caff%C3%A8%20in%20Piazza%20Navona%2C%20Roma",
    );

    // Solo titolo o solo indirizzo
    expect(
      mapsUrl(makeStage({ activityTitle: "Hofburg", locationAddress: null })),
    ).toBe("https://www.google.com/maps/search/?api=1&query=Hofburg");
    expect(
      mapsUrl(makeStage({ activityTitle: "  ", locationAddress: "Herrengasse 14" })),
    ).toBe("https://www.google.com/maps/search/?api=1&query=Herrengasse%2014");

    // Senza titolo né indirizzo: ripiega sulle coordinate valide (+ placeId se presente)
    expect(
      mapsUrl(
        makeStage({
          activityTitle: "",
          locationAddress: null,
          lat: 38.7072828,
          lng: -9.1363613,
          placeId: "ChIJ-praca",
        }),
      ),
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=38.7072828%2C-9.1363613&query_place_id=ChIJ-praca",
    );

    // Coordinate non finite o (0,0) senza testo -> null
    expect(
      mapsUrl(makeStage({ activityTitle: "", lat: Number.NaN, lng: 19.93 })),
    ).toBeNull();
    expect(mapsUrl(makeStage({ activityTitle: "", lat: 0, lng: 0 }))).toBeNull();
    expect(mapsUrl(makeStage({ activityTitle: "" }))).toBeNull();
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
      "/api/places/photos?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&limit=10",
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
      "/api/places/photos?name=Wawel&address=Wawel%205%2C%20Cracovia&lat=50.0546&lng=19.9354&limit=10",
    );

    // placeId incluso nelle URL foto quando presente (anche da solo senza coordinate né indirizzo)
    expect(
      stagePhotoUrl(
        makeStage({
          activityTitle: "Partenone",
          placeId: "ChIJ-parthenon",
        }),
      ),
    ).toBe("/api/places/photo?placeId=ChIJ-parthenon&name=Partenone&i=0");
    expect(
      stagePhotosListUrl(
        makeStage({
          activityTitle: "Wawel",
          locationAddress: "Wawel 5, Cracovia",
          lat: 50.0546,
          lng: 19.9354,
          placeId: "ChIJ-wawel",
        }),
      ),
    ).toBe(
      "/api/places/photos?placeId=ChIJ-wawel&name=Wawel&address=Wawel%205%2C%20Cracovia&lat=50.0546&lng=19.9354&limit=10",
    );
  });

  test("stageAddresses, stageHours, formatRatingIt e formatReviewsIt (ticket 251)", () => {
    // Indirizzo locale principale + EN secondario se diverso
    expect(
      stageAddresses(
        makeStage({
          locationAddress: "vecchio indirizzo",
          place: {
            name: "Partenone",
            addressLocal: "Διονυσίου Αρεοπαγίτου, Αθήνα",
            addressEn: "Dionysiou Areopagitou, Athens",
            hours: ["Lunedì: 08:00–20:00", "  "],
            rating: 4.6,
            reviews: 1487,
            photos: [],
            approx: false,
          },
        }),
      ),
    ).toEqual({
      primary: "Διονυσίου Αρεοπαγίτου, Αθήνα",
      secondary: "Dionysiou Areopagitou, Athens",
    });

    // Niente riga secondaria se EN coincide col locale (case-insensitive)
    expect(
      stageAddresses(
        makeStage({
          place: {
            name: "Wawel",
            addressLocal: "Wawel 5, Kraków",
            addressEn: "wawel 5, kraków",
            hours: null,
            rating: null,
            reviews: null,
            photos: [],
            approx: false,
          },
        }),
      ),
    ).toEqual({ primary: "Wawel 5, Kraków", secondary: null });

    // Tappa vecchia senza place → fallback su locationAddress
    expect(
      stageAddresses(makeStage({ locationAddress: "Stephansplatz 3, Wien" })),
    ).toEqual({ primary: "Stephansplatz 3, Wien", secondary: null });

    // Solo addressEn
    expect(
      stageAddresses(
        makeStage({
          locationAddress: null,
          place: {
            name: "X",
            addressLocal: "",
            addressEn: "Main Street 1",
            hours: null,
            rating: null,
            reviews: null,
            photos: [],
            approx: true,
          },
        }),
      ),
    ).toEqual({ primary: "Main Street 1", secondary: null });

    // Orari filtrati
    expect(
      stageHours(
        makeStage({
          place: {
            name: "Museo",
            addressLocal: "Via Roma 1",
            addressEn: null,
            hours: ["Lunedì: chiuso", "", "Martedì: 09:00–18:00"],
            rating: null,
            reviews: null,
            photos: [],
            approx: false,
          },
        }),
      ),
    ).toEqual(["Lunedì: chiuso", "Martedì: 09:00–18:00"]);
    expect(stageHours(makeStage())).toEqual([]);

    // Formattazione italiana di rating e recensioni
    expect(formatRatingIt(4.6)).toBe("4,6");
    expect(formatRatingIt(4)).toBe("4,0");
    expect(formatReviewsIt(1487)).toBe("1.487");
    expect(formatReviewsIt(12)).toBe("12");
  });
});
