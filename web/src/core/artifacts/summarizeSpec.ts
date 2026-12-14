/**
 * Una sintesi leggibile di uno spec OpenUI, **senza montarlo**.
 *
 * L'anteprima nella griglia degli artefatti clippava un `WidgetRenderer` intero dentro 160 px con
 * `overflow: hidden` e `pointer-events: none`: la tabella cominciava a `y=511` e il 50–100% delle
 * colonne era **irraggiungibile**. E ogni card montata faceva partire una `Query()`.
 *
 * Qui si legge il sorgente — è una DSL in testo, `Type(args…)` per riga — e si restituisce cosa
 * c'è dentro. Non è un parser: è una **classificazione**, e degrada in silenzio (se non riconosce
 * niente, `blocks` resta vuoto e la card mostra solo il titolo, che è già la sintesi minima).
 */

export type WidgetBlockKind = "kpi" | "table" | "chart" | "form" | "list";

export interface WidgetSpecSummary {
  /** Il sottotitolo della card, se lo spec ne dichiara uno. */
  subtitle: string | null;
  blocks: WidgetBlockKind[];
  /** `true` se il widget interroga il server: è un'informazione che pesa sul costo dell'anteprima. */
  live: boolean;
}

const FIRME: Array<[WidgetBlockKind, RegExp]> = [
  ["kpi", /\bOverviewCard(?:Block|Item)\b|\bMetricIndicator\b/],
  ["table", /\bTable\b|\bEditableTable\b/],
  ["chart", /\b(?:Bar|Line|Area|Pie|Radial|HorizontalBar|Scatter|Radar)Chart\b/],
  ["form", /\bForm\b|\bFormField\b|\bInputField\b/],
  ["list", /\bListBlock\b|\bEntityList\b|\bCarousel\b/],
];

export function summarizeWidgetSpec(spec: string): WidgetSpecSummary {
  const blocks = FIRME.filter(([, firma]) => firma.test(spec)).map(([kind]) => kind);

  // `CardHeader("Titolo", "sottotitolo")` — il secondo argomento è la riga che l'anteprima mostra.
  const intestazione = /CardHeader\(\s*"(?:[^"\\]|\\.)*"\s*,\s*"((?:[^"\\]|\\.)*)"/.exec(spec);
  const subtitle = intestazione?.[1]?.replace(/\\"/g, '"').trim() || null;

  return { subtitle, blocks, live: /\bQuery\s*\(/.test(spec) };
}
