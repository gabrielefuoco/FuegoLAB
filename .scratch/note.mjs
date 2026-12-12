import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
let s = fs.readFileSync(p, "utf8");

// A) le famiglie accettano un avviso in testa
s = s.replace(
  `const FAMIGLIE: {
  file: string;
  titolo: string;
  quando: string;
  componenti: string[];
  routing?: boolean;
}[] = [`,
  `const FAMIGLIE: {
  file: string;
  titolo: string;
  quando: string;
  componenti: string[];
  routing?: boolean;
  /** Avviso in testa al file: serve dove il modello sbaglia per analogia con un'altra guida. */
  avviso?: string;
}[] = [`,
);

// B) gli avvisi misurati (drill a freddo: 1/3 → mescolava tabella e grafico)
s = s.replace(
  `{ file: "testo.md", titolo: "Testo", componenti: ["TextContent", "MarkDownRenderer", "Text", "BoldText"], quando: "plain or bold text, markdown", routing: true },`,
  `{ file: "testo.md", titolo: "Testo", componenti: ["TextContent", "MarkDownRenderer", "Text", "BoldText"], quando: "plain or bold text, markdown", routing: true, avviso: "In \\\`Text\\\` and \\\`BoldText\\\` the text is the **second** argument: \\\`Text(\\"text\\", \\"ciao\\")\\\`. The first is the variant, and it accepts only \\\`\\"text\\"\\\` or \\\`\\"number\\"\\\`. For a paragraph of prose use \\\`TextContent\\\`." },`,
);
s = s.replace(
  `{ file: "tabella.md", titolo: "Tabelle", componenti: ["Table", "Col", "EditableTable"], quando: "a table, editable or not", routing: true },`,
  `{ file: "tabella.md", titolo: "Tabelle", componenti: ["Table", "Col", "EditableTable"], quando: "a table, editable or not", routing: true, avviso: "\\\`Col\\\` exists only inside \\\`Table\\\`. Charts do **not** take columns: see \\\`grafico-cartesiano.md\\\`." },`,
);
s = s.replace(
  `{ file: "grafico-cartesiano.md", titolo: "Grafici cartesiani: barre, linee, aree", componenti: ["BarChart", "LineChart", "AreaChart", "HorizontalBarChart", "RadarChart", "Series"], quando: "bar, line, area, horizontal, radar", routing: true },`,
  `{ file: "grafico-cartesiano.md", titolo: "Grafici cartesiani: barre, linee, aree", componenti: ["BarChart", "LineChart", "AreaChart", "HorizontalBarChart", "RadarChart", "Series"], quando: "bar, line, area, horizontal, radar", routing: true, avviso: "Charts take **labels + Series**, never columns: \\\`BarChart([\\"2025\\", \\"2026\\"], [Series(\\"Letti\\", [3, 6])])\\\`. \\\`Col\\\` belongs to tables only." },`,
);

// C) l'avviso finisce nel file, sopra le firme
s = s.replace(
  `    const testo = [
      \`# \${famiglia.titolo}\`,
      "",
      ...corpi,`,
  `    const testo = [
      \`# \${famiglia.titolo}\`,
      "",
      ...(famiglia.avviso ? [famiglia.avviso, ""] : []),
      ...corpi,`,
);

fs.writeFileSync(p, s);
console.log("avvisi inseriti");
