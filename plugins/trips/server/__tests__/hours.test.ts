import { describe, expect, test } from "bun:test";
import { formatHourLineIt, formatHoursIt } from "../hours";

describe("orari del POI in italiano 24h", () => {
  test("converte giorni, AM/PM, Chiuso e Aperto 24 ore", () => {
    expect(
      formatHoursIt([
        "Monday: 9 AM–5 PM",
        "Tuesday: 12 PM–12 AM",
        "Wednesday: 12 AM–11:30 AM",
        "Sunday: Closed",
        "Saturday: Open 24 hours",
      ]),
    ).toEqual([
      "Lunedì: 09:00–17:00",
      "Martedì: 12:00–00:00",
      "Mercoledì: 00:00–11:30",
      "Domenica: Chiuso",
      "Sabato: Aperto 24 ore",
    ]);
  });

  test("gestisce più intervalli separati da virgola e separatore `to`/trattino", () => {
    expect(
      formatHoursIt([
        "Friday: 8 AM–12 PM, 1 PM–6:30 PM",
        "Thursday: 9:15 AM to 5:45 PM",
        "Monday: 9 AM-5 PM",
      ]),
    ).toEqual([
      "Venerdì: 08:00–12:00, 13:00–18:30",
      "Giovedì: 09:15–17:45",
      "Lunedì: 09:00–17:00",
    ]);
  });

  test("righe non riconosciute passano invariate; null/vuoto → null", () => {
    expect(formatHourLineIt("lun 12:00–16:00")).toBeNull();
    expect(formatHourLineIt("Monday: BOH")).toBeNull();
    expect(
      formatHoursIt(["Monday: BOH", "lun 12:00–16:00", "Domenica: Chiuso"]),
    ).toEqual(["Monday: BOH", "lun 12:00–16:00", "Domenica: Chiuso"]);
    expect(formatHoursIt(null)).toBeNull();
    expect(formatHoursIt([])).toBeNull();
    expect(formatHoursIt(["  "])).toBeNull();
  });
});
