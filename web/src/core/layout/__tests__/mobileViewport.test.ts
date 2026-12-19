import { describe, expect, test } from "bun:test";
import { computeMobileViewportState } from "../AppWorkspace";

describe("computeMobileViewportState", () => {
  test("lascia invariato su desktop e su browser senza visualViewport", () => {
    expect(
      computeMobileViewportState({
        isMobile: false,
        innerHeight: 900,
        visualHeight: 500,
      }),
    ).toEqual({ keyboardOpen: false, viewportHeight: null });

    expect(
      computeMobileViewportState({
        isMobile: true,
        innerHeight: 844,
        visualHeight: null,
      }),
    ).toEqual({ keyboardOpen: false, viewportHeight: null });
  });

  test("rileva tastiera aperta su resizes-visual (iOS/Chrome) e azzera alla chiusura", () => {
    expect(
      computeMobileViewportState({
        isMobile: true,
        innerHeight: 844,
        visualHeight: 512,
        baselineHeight: 844,
        screenHeight: 844,
      }),
    ).toEqual({ keyboardOpen: true, viewportHeight: 512 });

    expect(
      computeMobileViewportState({
        isMobile: true,
        innerHeight: 844,
        visualHeight: 844,
        baselineHeight: 844,
        screenHeight: 844,
      }),
    ).toEqual({ keyboardOpen: false, viewportHeight: null });
  });

  test("rileva tastiera aperta su resizes-content solo quando la riduzione è da tastiera", () => {
    expect(
      computeMobileViewportState({
        isMobile: true,
        innerHeight: 520,
        visualHeight: 520,
        baselineHeight: 844,
        screenHeight: 844,
        isEditableFocused: true,
      }),
    ).toEqual({ keyboardOpen: true, viewportHeight: 520 });

    // Piccola riduzione (es. barra URL) senza focus: nessuna tastiera
    expect(
      computeMobileViewportState({
        isMobile: true,
        innerHeight: 770,
        visualHeight: 770,
        baselineHeight: 844,
        screenHeight: 844,
        isEditableFocused: false,
      }),
    ).toEqual({ keyboardOpen: false, viewportHeight: null });
  });
});
