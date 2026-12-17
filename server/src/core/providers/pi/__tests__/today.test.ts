import { describe, expect, test } from "bun:test";
import { todayIsoInRome, todayHumanInRome, todayPromptLine } from "../today";

describe("core/providers/pi — la data di oggi nel prompt", () => {
  test("dà il giorno ISO e quello in chiaro nel fuso Europe/Rome", () => {
    // 2026-12-17 21:30 UTC = 22:30 a Roma; 2026-12-17 23:30 UTC = 18 dicembre a Roma.
    expect(todayIsoInRome(new Date("2026-12-17T21:30:00.000Z"))).toBe("2026-12-17");
    expect(todayIsoInRome(new Date("2026-12-17T23:30:00.000Z"))).toBe("2026-12-18");
    expect(todayHumanInRome(new Date("2026-12-17T21:30:00.000Z"))).toContain(
      "17 dicembre 2026",
    );
    expect(todayPromptLine(new Date("2026-12-17T21:30:00.000Z"))).toContain(
      "2026-12-17",
    );
  });
});
