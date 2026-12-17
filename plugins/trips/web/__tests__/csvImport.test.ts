import { describe, expect, test } from "bun:test";
import {
  ITINERARY_CSV_HEADERS,
  parseCsv,
  planItineraryImport,
  previewItineraryCsv,
  type ItineraryImportRow,
} from "../csvImport";

const HEADER = "Giorno,Ora Inizio,Titolo Tappa,Descrizione,Location";

describe("parseCsv", () => {
  test("intestazioni e righe, con i campi rifilati", () => {
    const parsed = parseCsv(`${HEADER}\n1, 10:00 ,Wawel, Castello , Wawel 5 \n2,15:00,Rynek,,Rynek Główny`);
    expect(parsed.fields).toEqual([...ITINERARY_CSV_HEADERS]);
    expect(parsed.rows).toEqual([
      ["1", "10:00", "Wawel", "Castello", "Wawel 5"],
      ["2", "15:00", "Rynek", "", "Rynek Główny"],
    ]);
  });

  test("virgolette: virgole, virgolette doppie e a-capo dentro il campo", () => {
    const csv = [
      HEADER,
      '1,10:00,"Castello, con guida","Disse ""vieni""\ne poi tacque",Cracovia',
    ].join("\n");
    const parsed = parseCsv(csv);
    expect(parsed.rows).toEqual([
      ["1", "10:00", "Castello, con guida", 'Disse "vieni"\ne poi tacque', "Cracovia"],
    ]);
  });

  test("BOM, CRLF, righe vuote e punto e virgola (Excel italiano)", () => {
    const csv = `\uFEFFGiorno;Ora Inizio;Titolo Tappa;Descrizione;Location\r\n1;10:00;Wawel;;\r\n\r\n2;15:00;Rynek;;\r\n`;
    const parsed = parseCsv(csv);
    expect(parsed.fields).toEqual([...ITINERARY_CSV_HEADERS]);
    expect(parsed.rows).toEqual([
      ["1", "10:00", "Wawel", "", ""],
      ["2", "15:00", "Rynek", "", ""],
    ]);
  });

  test("un file vuoto non produce righe né intestazioni", () => {
    expect(parseCsv("")).toEqual({ fields: [], rows: [] });
    expect(parseCsv("\n\n  \n")).toEqual({ fields: [], rows: [] });
  });
});

describe("previewItineraryCsv", () => {
  test("righe valide: ognuna produce il suo `parsed` con il numero di riga del file", () => {
    const preview = previewItineraryCsv(
      `${HEADER}\n1,10:00,Wawel,Visita,Wawel 5\n2,15:00,Rynek,,`,
    );
    expect(preview.error).toBeNull();
    expect(preview.rows).toHaveLength(2);
    expect(preview.rows[0]!.errors).toEqual([]);
    expect(preview.rows[0]!.parsed).toEqual({
      rowNumber: 2,
      day: 1,
      timeSlot: "10:00",
      activityTitle: "Wawel",
      description: "Visita",
      location: "Wawel 5",
    });
    expect(preview.rows[1]!.rowNumber).toBe(3);
  });

  test("colonne mancanti: errore complessivo, nessuna riga", () => {
    const preview = previewItineraryCsv("Giorno,Titolo Tappa\n1,Wawel");
    expect(preview.rows).toEqual([]);
    expect(preview.error).toContain("Colonne mancanti");
    expect(preview.error).toContain("Ora Inizio");
    expect(preview.error).toContain("Location");
  });

  test("file senza righe di dati: errore complessivo", () => {
    const preview = previewItineraryCsv(HEADER);
    expect(preview.rows).toEqual([]);
    expect(preview.error).toContain("vuoto");
  });

  test("righe sbagliate: ognuna porta i suoi errori e resta senza `parsed`", () => {
    const preview = previewItineraryCsv(
      `${HEADER}\n0,10:00,Wawel,,,\n1,10:00,,,,\n1,11:00,Rynek,,`,
    );
    expect(preview.error).toBeNull();
    expect(preview.rows[0]!.errors).toHaveLength(1);
    expect(preview.rows[0]!.errors[0]).toContain("Giorno non valido");
    expect(preview.rows[0]!.parsed).toBe(undefined);
    expect(preview.rows[1]!.errors).toEqual(["Titolo tappa obbligatorio"]);
    expect(preview.rows[1]!.parsed).toBe(undefined);
    expect(preview.rows[2]!.errors).toEqual([]);
    expect(preview.rows[2]!.parsed?.activityTitle).toBe("Rynek");
  });

  test("le colonne si leggono per intestazione, non per posizione", () => {
    const csv = [
      "Titolo Tappa,Location,Giorno,Ora Inizio,Descrizione",
      "Wawel,Wawel 5,1,10:00,Visita",
    ].join("\n");
    const preview = previewItineraryCsv(csv);
    expect(preview.rows[0]!.parsed).toEqual({
      rowNumber: 2,
      day: 1,
      timeSlot: "10:00",
      activityTitle: "Wawel",
      description: "Visita",
      location: "Wawel 5",
    });
  });
});

function row(over: Partial<ItineraryImportRow> = {}): ItineraryImportRow {
  return {
    rowNumber: 2,
    day: 1,
    timeSlot: "10:00",
    activityTitle: "Wawel",
    description: "",
    location: "",
    ...over,
  };
}

describe("planItineraryImport", () => {
  test("crea i giorni che mancano in coda e riusa quelli esistenti", () => {
    const plan = planItineraryImport(
      [
        row({ day: 1 }),
        row({ rowNumber: 3, day: 3, activityTitle: "Rynek", timeSlot: "15:00", description: "  ", location: "Rynek Główny" }),
      ],
      1,
    );
    expect(plan.newDayTitles).toEqual(["Giorno 2", "Giorno 3"]);
    expect(plan.stages).toEqual([
      {
        daySlot: 0,
        timeSlot: "10:00",
        activityTitle: "Wawel",
        description: null,
        locationAddress: null,
      },
      {
        daySlot: 2,
        timeSlot: "15:00",
        activityTitle: "Rynek",
        description: null,
        locationAddress: "Rynek Główny",
      },
    ]);
  });

  test("un viaggio vuoto crea tutti i giorni del CSV, in ordine", () => {
    const plan = planItineraryImport([row({ day: 1 }), row({ day: 2 })], 0);
    expect(plan.newDayTitles).toEqual(["Giorno 1", "Giorno 2"]);
    expect(plan.stages.map((stage) => stage.daySlot)).toEqual([0, 1]);
  });

  test("un CSV che sta nei giorni esistenti non crea giorni", () => {
    const plan = planItineraryImport([row({ day: 2 })], 3);
    expect(plan.newDayTitles).toEqual([]);
    expect(plan.stages[0]!.daySlot).toBe(1);
  });

  test("le tappe senza titolo non entrano nel piano", () => {
    const plan = planItineraryImport([row({ activityTitle: "   " }), row({ day: 2 })], 0);
    expect(plan.stages).toHaveLength(1);
    expect(plan.stages[0]!.daySlot).toBe(1);
  });
});
