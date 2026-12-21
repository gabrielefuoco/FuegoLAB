/**
 * Palette categorica dei grafici (DESIGN.md → «Grafici»).
 *
 * Due vincoli concreti, scoperti leggendo il loro codice:
 *
 * 1. `getDistributedColors` con **una sola serie** prende l'indice centrale della palette
 *    (`Math.floor(n/2)`), non il primo. Con una palette di 6, il colore di un grafico a
 *    serie singola è quindi la quarta tinta: per questo l'**accento va in quella
 *    posizione**, così una barra sola è del colore del prodotto.
 * 2. Le tinte devono alternare le famiglie (nessun rosso accanto a un verde) perché le
 *    serie restino leggibili anche con deuteranopia. Il colore non è mai l'unico
 *    portatore d'informazione: ogni serie ha etichetta o legenda.
 *
 * Niente colori letterali: le sei tinte sono **derivate dal motore** `accentTokens` con lo
 * sfondo attivo. L'accento dell'utente sta in posizione centrale; le altre quattro sono le
 * stesse famiglie di prima (blu, viola, giallo, verde) passate per lo stesso motore, così
 * seguono polarità, temperatura e Mono; la sesta è il testo secondario del tema.
 */
import { accentTokens, surfaceTokens } from "@/core/theme/appearance";

/** Tinte delle quattro serie neutre rispetto all'accento (la quinta è l'accento utente). */
const ANCHOR_HUES = { blue: 215, purple: 272, yellow: 45, green: 150 } as const;

/**
 * Sei tinte: `[blu, viola, giallo, ACCENTO, verde, neutro]`.
 * L'indice 3 è il centro letto da `getDistributedColors` per una serie sola.
 */
export function chartPalette(
  hue: number,
  stopIndex: number,
  mono = false,
): string[] {
  const surf = surfaceTokens(stopIndex);
  const tint = (anchor: number) => accentTokens(anchor, surf, false).accent;
  return [
    tint(ANCHOR_HUES.blue),
    tint(ANCHOR_HUES.purple),
    tint(ANCHOR_HUES.yellow),
    accentTokens(hue, surf, mono).accent,
    tint(ANCHOR_HUES.green),
    surf.textSecondary,
  ];
}

/** Le otto chiavi che `@openuidev/react-components` conosce, tutte sulla stessa scala. */
export function chartColors(palette: readonly string[]) {
  const colors = [...palette];
  return {
    defaultChartPalette: colors,
    barChartPalette: colors,
    lineChartPalette: colors,
    areaChartPalette: colors,
    pieChartPalette: colors,
    radarChartPalette: colors,
    radialChartPalette: colors,
    horizontalBarChartPalette: colors,
  } as Record<string, string[]>;
}
