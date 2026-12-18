import { describe, expect, test } from "bun:test";
import {
  SHARED_BEHAVIOUR_RULES,
  composeAgentSystemPrompt,
  todayIsoInRome,
  todayHumanInRome,
  todayPromptLine,
} from "../today";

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

  test("la guida condivisa entra nel system prompt composto (con e senza skill) e resta breve", () => {
    const lines = SHARED_BEHAVIOUR_RULES.split("\n").filter((l) => l.trim().length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(lines.length).toBeLessThanOrEqual(8);

    const fixedNow = new Date("2026-12-18T10:00:00.000Z");
    const withoutSkills = composeAgentSystemPrompt("Prompt agente.", "", fixedNow);
    expect(withoutSkills).toContain("Prompt agente.");
    expect(withoutSkills).toContain("2026-12-18");
    expect(withoutSkills).toContain(SHARED_BEHAVIOUR_RULES);
    expect(withoutSkills).toContain("Card HITL:");
    expect(withoutSkills).toContain("hitl_wait");
    expect(withoutSkills).toContain("hitl_status");
    expect(withoutSkills).toContain("Dati essenziali:");
    expect(withoutSkills).toContain("Date:");

    const withSkills = composeAgentSystemPrompt(
      "Prompt agente.",
      "<available_skills>...</available_skills>",
      fixedNow,
    );
    expect(withSkills).toContain(SHARED_BEHAVIOUR_RULES);
    expect(withSkills.endsWith("<available_skills>...</available_skills>")).toBe(true);
  });
});
