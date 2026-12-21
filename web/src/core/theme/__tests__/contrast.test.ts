import { describe, expect, test } from "bun:test";
import {
  BG_STOPS,
  accentTokens,
  contrastRatio,
  surfaceTokens,
} from "../appearance";

/**
 * La guardia del contrasto (D10, T03/T06): il motore è puro, quindi si misura tutto.
 * Se un caso non sta nella soglia si corregge il clamp della funzione, **non** il test.
 */

const HUES = Array.from({ length: 360 }, (_, i) => i);

describe("contrasto del testo sugli stop", () => {
  test("primario ≥ 7:1 e secondario ≥ 4.5:1 su tutti i 10 sfondi", () => {
    const failures: string[] = [];
    for (const stop of BG_STOPS) {
      const surf = surfaceTokens(stop.index);
      const primary = contrastRatio(surf.text, surf.bg);
      const secondary = contrastRatio(surf.textSecondary, surf.bg);
      if (primary < 7) {
        failures.push(`stop ${stop.index} ${stop.label}: primario ${primary.toFixed(2)}:1 < 7:1`);
      }
      if (secondary < 4.5) {
        failures.push(
          `stop ${stop.index} ${stop.label}: secondario ${secondary.toFixed(2)}:1 < 4.5:1`,
        );
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("contrasto dell'accento a tinta", () => {
  test("360 tinte × 10 sfondi × 2 polarità: ink ≥ 4.5:1 su bg, on ≥ 4.5:1 su accent", () => {
    const failures: string[] = [];
    for (const stop of BG_STOPS) {
      const surf = surfaceTokens(stop.index);
      for (const hue of HUES) {
        const acc = accentTokens(hue, surf);
        const ink = contrastRatio(acc.ink, surf.bg);
        const on = contrastRatio(acc.on, acc.accent);
        if (ink < 4.5) {
          failures.push(
            `tinta ${hue} · stop ${stop.index} (${stop.label}): accent-ink ${ink.toFixed(2)}:1 < 4.5:1`,
          );
        }
        if (on < 4.5) {
          failures.push(
            `tinta ${hue} · stop ${stop.index} (${stop.label}): accent-on ${on.toFixed(2)}:1 < 4.5:1`,
          );
        }
        if (failures.length > 20) break;
      }
      if (failures.length > 20) break;
    }
    expect(failures).toEqual([]);
  });

  test("mono: l'accento è inchiostro, su chiaro e scuro", () => {
    const failures: string[] = [];
    for (const stop of BG_STOPS) {
      const surf = surfaceTokens(stop.index);
      for (const hue of [0, 90, 180, 355]) {
        const acc = accentTokens(hue, surf, true);
        if (acc.accent !== surf.text) failures.push(`stop ${stop.index}: accent non è inchiostro`);
        if (acc.ink !== surf.text) failures.push(`stop ${stop.index}: ink non è inchiostro`);
        if (contrastRatio(acc.ink, surf.bg) < 4.5) failures.push(`stop ${stop.index}: ink sotto 4.5`);
        if (contrastRatio(acc.on, acc.accent) < 4.5) failures.push(`stop ${stop.index}: on sotto 4.5`);
      }
    }
    expect(failures).toEqual([]);
  });
});
