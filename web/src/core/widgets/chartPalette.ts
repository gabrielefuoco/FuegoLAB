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
 * L'accento è letto dal CSS a runtime (`--accent`), quindi segue l'app: libri gialli,
 * palestra rossa, file blu — senza duplicare i valori qui.
 */

type Mode = "light" | "dark";

/** Quattro tinte neutre rispetto all'accento + un neutro caldo di chiusura. */
const HUES: Record<Mode, { a: string; b: string; c: string; d: string; neutral: string }> = {
  dark: { a: "#7aaee8", b: "#ba96e6", c: "#deb354", d: "#5cc48b", neutral: "#998f82" },
  light: { a: "#2d5c96", b: "#6b4296", c: "#8e6112", d: "#197449", neutral: "#6f6457" },
};

/**
 * Sei tinte: `[blu, viola, giallo, ACCENTO, verde, neutro]`.
 * L'indice 3 è il centro letto da `getDistributedColors` per una serie sola.
 */
export function chartPalette(accent: string | null, mode: Mode): string[] {
  const h = HUES[mode];
  return [h.a, h.b, h.c, accent ?? h.d, h.d, h.neutral];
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
