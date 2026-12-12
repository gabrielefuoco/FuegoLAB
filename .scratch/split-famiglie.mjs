import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
let s = fs.readFileSync(p, "utf8");

// 1) QUANDO (una riga per gruppo) → FAMIGLIE (una riga per compito)
const inizioQuado = s.indexOf("const QUANDO: Record<string, string> = {");
const fineQuado = s.indexOf("};", inizioQuado) + 3;
if (inizioQuado < 0) throw new Error("QUANDO non trovato");

const famiglie = `/**
 * Le guide sono divise **per compito**, non per gruppo della libreria: i gruppi sono dei
 * fornitori (le card stanno in un file da 6 kB), i compiti sono le scelte che il modello deve
 * fare davvero ("voglio un KPI"). Ogni file resta sotto i ~1,5 kB, così se ne legge uno solo.
 *
 * \`routing: true\` = compare anche nella tabella di \`SKILL.md\`, che deve restare corta: le
 * rotte di tutti gli altri stanno in \`references/index.md\`, che si interroga col grep.
 */
const FAMIGLIE: {
  file: string;
  titolo: string;
  quando: string;
  componenti: string[];
  routing?: boolean;
}[] = [
  { file: "tela.md", titolo: "La tela: card, intestazione, primitivi", componenti: ["Card", "CardHeader", "InlineHeader", "Separator", "Icon"], quando: "the card frame every widget lives in", routing: true },
  { file: "testo.md", titolo: "Testo", componenti: ["TextContent", "MarkDownRenderer", "Text", "BoldText"], quando: "plain or bold text, markdown", routing: true },
  { file: "kpi.md", titolo: "KPI e metriche", componenti: ["OverviewCardBlock", "OverviewCardItem", "MetricIndicatorInline", "MetricIndicatorWithStrikethrough", "IconText"], quando: "KPI cards and headline metrics", routing: true },
  { file: "card-elenco.md", titolo: "Card compatte: snippet e contesto", componenti: ["SnippetCardBlock", "SnippetCardItem", "ContextCardBlock", "ContextCardItem"], quando: "compact label/value or summary cards" },
  { file: "card-ricche.md", titolo: "Card ricche e visive", componenti: ["CompositeCardBlock", "CompositeCardItem", "VisualCardBlock", "VisualCardItem", "ImageText", "ImageTextLarge"], quando: "rich product cards, photo-first cards" },
  { file: "immagini.md", titolo: "Immagini e codice", componenti: ["Image", "ImageBlock", "ImageGallery", "CodeBlock"], quando: "an image, a gallery, a code block" },
  { file: "callout.md", titolo: "Callout", componenti: ["Callout"], quando: "a highlighted note or warning" },
  { file: "tabella.md", titolo: "Tabelle", componenti: ["Table", "Col", "EditableTable"], quando: "a table, editable or not", routing: true },
  { file: "grafico-cartesiano.md", titolo: "Grafici cartesiani: barre, linee, aree", componenti: ["BarChart", "LineChart", "AreaChart", "HorizontalBarChart", "RadarChart", "Series"], quando: "bar, line, area, horizontal, radar", routing: true },
  { file: "grafico-radiale.md", titolo: "Grafici radiali", componenti: ["PieChart", "RadialChart", "SingleStackedBarChart", "Slice"], quando: "pie, donut, gauge" },
  { file: "grafico-dispersione.md", titolo: "Dispersione", componenti: ["ScatterChart", "ScatterSeries", "Point"], quando: "scatter plot" },
  { file: "form.md", titolo: "Form", componenti: ["Form", "FormControl", "Label"], quando: "a form that asks the person something", routing: true },
  { file: "campi-testo.md", titolo: "Campi di testo e data", componenti: ["Input", "TextArea", "Select", "SelectItem", "DatePicker", "Slider"], quando: "text, number, date, slider fields" },
  { file: "campi-scelta.md", titolo: "Campi di scelta", componenti: ["CheckBoxGroup", "CheckBoxItem", "RadioGroup", "RadioItem", "SwitchGroup", "SwitchItem"], quando: "checkbox, radio, switch" },
  { file: "campi-visivi.md", titolo: "Scelte visive", componenti: ["Chips", "ChipItem", "OptionCards", "OptionCard"], quando: "chips, option cards" },
  { file: "bottoni.md", titolo: "Bottoni", componenti: ["Button", "Buttons", "IconButton"], quando: "a button, a row of buttons", routing: true },
  { file: "liste.md", titolo: "Liste e domande di rilancio", componenti: ["ListBlock", "ListItem", "FollowUpBlock", "FollowUpItem"], quando: "a list, suggested follow-ups", routing: true },
  { file: "sezioni.md", titolo: "Sezioni", componenti: ["SectionBlock", "SectionItem"], quando: "a boxed section" },
  { file: "tab-e-accordion.md", titolo: "Tab e accordion", componenti: ["Tabs", "TabItem", "Accordion", "AccordionItem"], quando: "tabs, collapsible panels" },
  { file: "passi-e-carosello.md", titolo: "Passi e carosello", componenti: ["Steps", "StepsItem", "Carousel"], quando: "a stepper, a carousel" },
  { file: "dati.md", titolo: "Etichette ed elenchi di entità", componenti: ["TagBlock", "Tag", "EntityList"], quando: "tags, entity lists" },
];
`;

s = s.slice(0, inizioQuado) + famiglie + s.slice(fineQuado);

// 2) Il ciclo sui gruppi diventa un impianto per famiglie
const vecchioCiclo = `  const { gruppi } = gruppiFirme(firme.corpo);
  const indice: { file: string; quando: string }[] = [];

  for (const gruppo of gruppi) {
    const file = \`signatures-\${slug(gruppo.nome)}.md\`;
    files[\`skill/references/\${file}\`] = \`# \${gruppo.nome}\\n\\n\${gruppo.testo}\\n\`;
    indice.push({ file, quando: QUANDO[slug(gruppo.nome)] ?? \`\${gruppo.nome} components\` });
  }
`;

const nuovoCiclo = `  const righe = righeFirme(firme.corpo);
  const perNome = new Map(righe.map((r) => [r.nome, r]));
  const famigliaDi = new Map<string, (typeof FAMIGLIE)[number]>();
  for (const famiglia of FAMIGLIE) {
    for (const nome of famiglia.componenti) famigliaDi.set(nome, famiglia);
  }

  // Invariante: ogni componente del vocabolario sta in una e una sola famiglia. Se la
  // libreria aggiunge un componente, questo test esplode invece di lasciarlo invisibile.
  const fuori = Object.keys(vocabolario.components).filter((n) => !famigliaDi.has(n));
  if (fuori.length) throw new Error(\`Componenti senza guida: \${fuori.join(", ")}\`);

  const notePerFamiglia = new Map<string, string[]>();
  for (const riga of righe) {
    const famiglia = famigliaDi.get(riga.nome);
    if (!famiglia) continue;
    const elenco = notePerFamiglia.get(famiglia.file) ?? [];
    elenco.push(...riga.note);
    notePerFamiglia.set(famiglia.file, elenco);
  }

  // Le note generiche (che non iniziano con un componente) vanno alla famiglia del primo
  // componente che nominano; se non ne nominano nessuno, restano nel file della famiglia
  // che le ha ricevute per prime.
  const indice: { file: string; quando: string; routing: boolean }[] = [];
  for (const famiglia of FAMIGLIE) {
    const corpi = famiglia.componenti
      .map((nome) => perNome.get(nome)?.riga)
      .filter((r): r is string => Boolean(r));
    const note = (notePerFamiglia.get(famiglia.file) ?? []).filter((n) => !corpi.includes(n));
    const generale = note.filter((n) => !/^- [A-Z]/.test(n));
    const specifiche = note.filter((n) => /^- [A-Z]/.test(n));
    const testo = [
      \`# \${famiglia.titolo}\`,
      "",
      ...corpi,
      ...(specifiche.length ? ["", ...specifiche] : []),
      ...(generale.length ? ["", ...generale] : []),
    ].join("\\n");
    files[\`skill/references/\${famiglia.file}\`] = \`\${testo}\\n\`;
    indice.push({ file: famiglia.file, quando: famiglia.quando, routing: Boolean(famiglia.routing) });
  }

  // L'indice completo: un componente per riga. È il file da interrogare col grep quando la
  // tabella di SKILL.md non basta.
  files["skill/references/index.md"] = \`# Indice: dove sta ogni componente

\\\`grep\\\` qui quando non sai quale guida leggere: la seconda colonna è il file da aprire.

| Componente | Guida |
| --- | --- |
\${FAMIGLIE.flatMap((f) => f.componenti.map((c) => \`| \\\`\${c}\\\` | \\\`\${f.file}\\\` |\`)).join("\\n")}
\`;
  indice.push({ file: "index.md", quando: "find which guide holds a component", routing: false });
`;

if (!s.includes(vecchioCiclo)) throw new Error("ciclo non trovato");
s = s.replace(vecchioCiclo, nuovoCiclo);
fs.writeFileSync(p, s);
console.log("famiglie inserite");
