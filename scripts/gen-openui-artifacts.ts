#!/usr/bin/env bun
/**
 * Genera gli **artefatti OpenUI** committati: lo schema per il parser, la libreria
 * serializzata, il preambolo minimo e — soprattutto — l'**albero della skill**.
 *
 * Perché una skill e non un system prompt: il prompt completo pesa 36.000 caratteri
 * (~9,5k token) su **ogni turno**, anche quando l'agente risponde in prosa. Messa come
 * skill, il prompt porta solo nome + descrizione (~150 caratteri) e il modello legge i
 * file che gli servono, quando gli servono. FuegoLAB ha già il meccanismo: `loadSkills`
 * del Pi SDK scopre `<workspace>/skills/<nome>/SKILL.md` e `formatSkillsForPrompt` mette
 * nel prompt solo il frontmatter.
 *
 * Rigenerare con: `bun run openui:gen` (dopo ogni aggiornamento di `@openuidev/*`).
 */
import fs from "node:fs";
import path from "node:path";
import { generateSystemPrompt, type LibrarySpec } from "@openuidev/lang-core";
import { openuiChatLibrary, openuiChatPromptOptions } from "@openuidev/react-ui/genui-lib";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const OUT_DIR = path.join(REPO_ROOT, "shared", "src", "openui");

// ── Opzioni del prompt completo (che qui è solo la *sorgente* da cui si ritaglia) ──

const PREAMBOLO_FRASE =
  "Never invent data: if a number is not available, say it in text instead of drawing a chart.";

/** Le loro regole contengono una riga che per noi è sbagliata: `generate realistic/plausible data`. */
const REGOLE_CONTRARIE = ["realistic/plausible"];

const OPZIONI = {
  ...openuiChatPromptOptions,
  preamble: PREAMBOLO_FRASE,
  examples: [] as string[],
  additionalRules: (openuiChatPromptOptions.additionalRules ?? []).filter(
    (rule) => !REGOLE_CONTRARIE.some((bad) => rule.toLowerCase().includes(bad)),
  ),
  inlineMode: true,
  // `Query()` è il motivo per cui i widget possono leggere dati a runtime. Le sezioni che
  // aggiunge finiscono in `references/`, non nel prompt: si leggono solo quando il modello
  // disegna. `Mutation` resta fuori: le scritture sono un turno dell'agente, non un widget.
  toolCalls: true,
  bindings: false,
} as const;

/**
 * Componenti che il modello **non deve vedere**, perché doppioni di un altro con lo stesso
 * ruolo. Restano nel renderer (i messaggi già salvati li usano) ma escono dal vocabolario:
 * meno scelta, prompt più corto, e nessuna possibilità di prendere quello con lo stile
 * sbagliato. `TextCallout` è il caso trovato sul campo: stessa forma di `Callout`, ma con
 * la barra laterale che il craft floor rifiuta.
 */
const FUORI_VOCABOLARIO = ["TextCallout"];

/**
 * Vocabolario minimo: quello che serve per una risposta con dati. Fuori restano i
 * componenti che nella pratica non si usano (caroselli, modali, date picker, slider,
 * gallerie, radar, scatter…) e che quindi costano prompt e offrono solo scelte sbagliate.
 * Misurato: le firme passano da ~23,5 kB a ~7 kB.
 */
const PRESET_MINIMAL = [
  "Card",
  "CardHeader",
  "InlineHeader",
  "TextContent",
  "Callout",
  "Separator",
  "Table",
  "Col",
  "BarChart",
  "LineChart",
  "AreaChart",
  "Series",
  "OverviewCardBlock",
  "OverviewCardItem",
  "SnippetCardBlock",
  "SnippetCardItem",
  "MetricIndicatorInline",
  "IconText",
  "Icon",
  "BoldText",
];

// ── Ritaglio del prompt in sezioni ───────────────────────────────────────────────

type Sezione = { titolo: string; corpo: string };

function sezioni(prompt: string): Sezione[] {
  const out: Sezione[] = [];
  const righe = prompt.split("\n");
  let titolo = "testa";
  let buffer: string[] = [];

  const chiudi = () => {
    if (buffer.length) out.push({ titolo, corpo: buffer.join("\n").trim() });
    buffer = [];
  };

  for (const riga of righe) {
    const h2 = /^##\s+(.*)$/.exec(riga);
    if (h2) {
      chiudi();
      titolo = h2[1]!.trim();
      continue;
    }
    buffer.push(riga);
  }
  chiudi();
  return out;
}

/** "Charts (2D)" → "charts-2d"; "Lists & Follow-ups" → "lists". */
function slug(testo: string): string {
  return testo
    .toLowerCase()
    .replace(/[()]/g, " ")
    .replace(/&.*$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Firma del componente raggruppata: "### Content" separa i gruppi. */
function gruppiFirme(corpo: string): { intro: string; gruppi: { nome: string; testo: string }[] } {
  const righe = corpo.split("\n");
  const intro: string[] = [];
  const gruppi: { nome: string; testo: string[] }[] = [];
  let corrente: { nome: string; testo: string[] } | null = null;

  for (const riga of righe) {
    const h3 = /^###\s+(.*)$/.exec(riga);
    if (h3) {
      corrente = { nome: h3[1]!.trim(), testo: [] };
      gruppi.push(corrente);
      continue;
    }
    if (corrente) corrente.testo.push(riga);
    else intro.push(riga);
  }
  return {
    intro: intro.join("\n").trim(),
    gruppi: gruppi.map((g) => ({ nome: g.nome, testo: g.testo.join("\n").trim() })),
  };
}

/**
 * Spezza una sezione di firme in righe-componente. Una riga-componente è
 * `Nome(...) — descrizione`; le righe che iniziano con `- ` sono note e vengono agganciate
 * al componente che nominano (o al primo del gruppo, se sono regole generali).
 */
function righeFirme(corpo: string): { nome: string; riga: string; note: string[] }[] {
  const { gruppi } = gruppiFirme(corpo);
  const righe: { nome: string; riga: string; note: string[] }[] = [];

  for (const gruppo of gruppi) {
    const componenti: { nome: string; riga: string; note: string[] }[] = [];
    const note: string[] = [];
    for (const riga of gruppo.testo.split("\n")) {
      const firma = /^([A-Z][A-Za-z0-9]*)\s*\(/.exec(riga);
      if (firma) {
        componenti.push({ nome: firma[1]!, riga, note: [] });
        continue;
      }
      if (/^-\s/.test(riga)) note.push(riga);
    }
    for (const riga of note) {
      const bersaglio = /^-\s*([A-Z][A-Za-z0-9]*)[\s:—-]/.exec(riga)?.[1];
      const scelta = componenti.find((c) => c.nome === bersaglio) ?? componenti[0];
      if (scelta) scelta.note.push(riga);
    }
    righe.push(...componenti);
  }
  return righe;
}

// ── Il contratto: la parte di SKILL.md che non dipende dalla libreria ────────────

const SKILL_FRONTMATTER = `---
name: widget
description: Show data or ask structured input inside the chat as a live widget, using OpenUI Lang. Use when numbers, tables, charts, cards or forms communicate better than prose.
---
`;

function skillMd(sintassi: string, indice: { file: string; quando: string; routing: boolean }[]): string {
  return `${SKILL_FRONTMATTER}
# OpenUI widgets

A widget is an **OpenUI Lang** program inside a \`\`\`openui-lang fence in your reply. It is not
an image: the person sees it rendered in the message and can interact with it.

## Contract

- Answer in **prose** when the question asks for an explanation, a confirmation or an opinion:
  do not open a fence.
- Open a fence when numbers, a comparison or structured input read better drawn than told.
- **Never invent data.** If a number is not available, say so in text instead of drawing.
- At most 3 KPI cards per block. \`BarChart\` for comparisons, \`LineChart\` for trends.
- Keep the text around the fence short: the widget is the content, not an illustration.
- Arguments that are **components** are calls, not strings: \`IconText(Icon("book-open", "text"),
  "neutral", "m", "Letture", "oggi", false, "horizontal")\` — **not** \`IconText("book-open", …)\`.
- **Never \`null\`**: if an optional argument is not needed, omit it from the end. \`null\` fails
  validation and the widget does not appear at all.
- Live data comes from \`Query("<name>", {})\`: the names are exactly the ones listed in your
  instructions, and that list is the whole vocabulary. Never \`Mutation(...)\`.
- A widget **answers this turn**: numbers you computed now are fine, and the widget is a
  picture of that answer.
- A widget that becomes a **page** keeps living after the turn: it must draw from
  \`Query("name", {})\` and never from numbers written into the spec, or it turns into a lie
  the first time the person adds a row.
- The first arguments are **positional and constrained**. If you have not read a signature, do
  not guess: a label in a \`variant\` slot makes the whole widget disappear.

## Artifacts: documents that stay

An **artifact** is a document in your workspace the person finds again in the Artifacts
surface: markdown (prose, widgets in a \`\`\`openui-lang fence) or an HTML page.

- Write it with \`write\` in a **folder per goal** (\`briefings/2026-12-16.md\`), properties in
  the frontmatter (\`title\`, \`date\`, \`tags\`, \`status\`, \`order\`).
- Register it with \`save_artifact\` passing its \`path\`: the same path is the same artifact
  (updates silently, no new notification); a new path is a new one.
- Widgets inside it read from \`Query("name", {})\`, never frozen numbers.
- **Save directly**: briefing, lesson, report. Ask in chat only when saving is *her* decision.

## Minimal syntax

${sintassi}

## Read what you need, and only when you need it

| You need\u2026 | Read |
| --- | --- |
${indice.filter((v) => v.routing).map((v) => `| ${v.quando} | \`references/${v.file}\` |`).join("\n")}

Anything else — layout, sections, tags, the other charts, the other card kinds — is in
\`references/index.md\`, one line per component: \`grep -i barre references/index.md\`.

Read **before** writing the first fence of the conversation: an argument out of place is
dropped silently and the person sees nothing.
`;
}

// ── Costruzione degli artefatti ──────────────────────────────────────────────────

/**
 * Le guide sono divise **per compito**, non per gruppo della libreria: i gruppi sono dei
 * fornitori (le card stanno in un file da 6 kB), i compiti sono le scelte che il modello deve
 * fare davvero ("voglio un KPI"). Ogni file resta sotto i ~1,5 kB, così se ne legge uno solo.
 *
 * `routing: true` = compare anche nella tabella di `SKILL.md`, che deve restare corta: le
 * rotte di tutti gli altri stanno in `references/index.md`, che si interroga col grep.
 */
const FAMIGLIE: {
  file: string;
  titolo: string;
  quando: string;
  componenti: string[];
  routing?: boolean;
  /** Avviso in testa al file: serve dove il modello sbaglia per analogia con un'altra guida. */
  avviso?: string;
}[] = [
  { file: "tela.md", titolo: "La tela: card, intestazione, primitivi", componenti: ["Card", "CardHeader", "InlineHeader", "Separator", "Icon"], quando: "the card frame every widget lives in", routing: true },
  { file: "testo.md", titolo: "Testo", componenti: ["TextContent", "MarkDownRenderer", "Text", "BoldText"], quando: "plain or bold text, markdown", routing: true, avviso: "In \`Text\` and \`BoldText\` the text is the **second** argument: \`Text(\"text\", \"ciao\")\`. The first is the variant, and it accepts only \`\"text\"\` or \`\"number\"\`. For a paragraph of prose use \`TextContent\`." },
  { file: "kpi.md", titolo: "KPI e metriche", componenti: ["OverviewCardBlock", "OverviewCardItem", "MetricIndicatorInline", "MetricIndicatorWithStrikethrough", "IconText"], quando: "KPI cards and headline metrics", routing: true, avviso: "`OverviewCardItem(id, top, bottom?)` always takes a string `id` as its **first** argument (e.g. `OverviewCardItem(\"tot\", top, metric)`), never `IconText`/`ImageText`/`Text` directly in slot 1." },
  { file: "card-elenco.md", titolo: "Card compatte: snippet e contesto", componenti: ["SnippetCardBlock", "SnippetCardItem", "ContextCardBlock", "ContextCardItem"], quando: "compact label/value or summary cards" },
  { file: "card-ricche.md", titolo: "Card ricche e visive", componenti: ["CompositeCardBlock", "CompositeCardItem", "VisualCardBlock", "VisualCardItem", "ImageText", "ImageTextLarge"], quando: "rich product cards, photo-first cards" },
  { file: "immagini.md", titolo: "Immagini e codice", componenti: ["Image", "ImageBlock", "ImageGallery", "CodeBlock"], quando: "an image, a gallery, a code block" },
  { file: "callout.md", titolo: "Callout", componenti: ["Callout"], quando: "a highlighted note or warning" },
  { file: "tabella.md", titolo: "Tabelle", componenti: ["Table", "Col", "EditableTable"], quando: "a table, editable or not", routing: true, avviso: "\`Col\` exists only inside \`Table\`. Charts do **not** take columns: see \`grafico-cartesiano.md\`." },
  { file: "grafico-cartesiano.md", titolo: "Grafici cartesiani: barre, linee, aree", componenti: ["BarChart", "LineChart", "AreaChart", "HorizontalBarChart", "RadarChart", "Series"], quando: "bar, line, area, horizontal, radar", routing: true, avviso: "Charts take **labels + Series**, never columns: \`BarChart([\"2025\", \"2026\"], [Series(\"Letti\", [3, 6])])\`. \`Col\` belongs to tables only. The third argument of every chart is \`variant\` (only \`\"grouped\"\` or \`\"stacked\"\`), then \`xLabel\`, \`yLabel\`, \`height\` — never a title: a chart has no title slot, put it in \`CardHeader\`." },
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

export function buildArtifacts(): Record<string, string> {
  const vocabolario = openuiChatLibrary.extend({
    components: { remove: FUORI_VOCABOLARIO.filter((n) => openuiChatLibrary.components[n]) },
  });
  // Lo SCHEMA è il contratto del parser e vale anche per i messaggi già salvati: deve
  // contenere tutto (compreso TextCallout). È il VOCABOLARIO (spec + skill) a essere ridotto.
  const schema = openuiChatLibrary.toJSONSchema();
  const spec = vocabolario.toSpec() as unknown as LibrarySpec;
  const promptCompleto = generateSystemPrompt({ library: spec, promptOptions: OPZIONI });

  const files: Record<string, string> = {
    "chat.json-schema.json": `${JSON.stringify(schema, null, 2)}\n`,
    "chat.spec.json": `${JSON.stringify(spec, null, 2)}\n`,
    "preamble.ts": `/* GENERATO — rigenera con: bun run openui:gen */
/**
 * Ciò che resta nel system prompt quando OpenUI è una skill: due righe, non 36.000
 * caratteri. Il resto lo legge il modello quando gli serve.
 */
export const WIDGET_PREAMBLE = ${JSON.stringify(
      "When numbers, a comparison or structured input would explain better than prose, answer with an OpenUI widget: read the `widget` skill first, then reply with a ```openui-lang block. " +
        PREAMBOLO_FRASE,
    )};
`,
  };

  const trovata = sezioni(promptCompleto);
  const firme = trovata.find((s) => s.titolo === "Component Signatures");
  const regole = trovata.find((s) => s.titolo === "Important Rules");
  const inline = trovata.find((s) => s.titolo === "Inline Mode");
  const azioni = trovata.find((s) => s.titolo.startsWith("Action"));
  const sintassi = trovata.find((s) => s.titolo === "Syntax Rules");
  const verifica = trovata.find((s) => s.titolo === "Final Verification");
  if (!firme || !regole || !sintassi) {
    throw new Error("Il formato del prompt di OpenUI è cambiato: mancano le sezioni attese.");
  }

  const righe = righeFirme(firme.corpo);
  const perNome = new Map(righe.map((r) => [r.nome, r]));
  const famigliaDi = new Map<string, (typeof FAMIGLIE)[number]>();
  for (const famiglia of FAMIGLIE) {
    for (const nome of famiglia.componenti) famigliaDi.set(nome, famiglia);
  }

  // Invariante: ogni componente del vocabolario sta in una e una sola famiglia. Se la
  // libreria aggiunge un componente, questo test esplode invece di lasciarlo invisibile.
  const fuori = Object.keys(vocabolario.components).filter((n) => !famigliaDi.has(n));
  if (fuori.length) throw new Error(`Componenti senza guida: ${fuori.join(", ")}`);

  // Seconda metà dell'invariante: nessuna famiglia può nominare un componente che poi non ha
  // una riga di firma. Senza questo controllo il file uscirebbe più corto e zitto.
  const righePerNome = new Set(righe.map((r) => r.nome));
  const fantasmi = FAMIGLIE.flatMap((f) => f.componenti).filter((n) => !righePerNome.has(n));
  if (fantasmi.length) throw new Error(`Famiglie con componenti inesistenti: ${fantasmi.join(", ")}`);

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

  // ── Sorgenti dati a runtime ────────────────────────────────────────────────
  // Esistono nel prompt solo con `toolCalls: true`. **Quali** query esistono non lo sa la
  // skill (è globale): lo dice il system prompt del plugin, una riga per query. Qui sta la
  // sola sintassi di `Query()`, e le funzioni per derivarne i numeri.
  const query = trovata.find((s) => s.titolo.startsWith("Query"));
  if (query) {
    // Il terzo argomento di `Query` è documentato come «valore mostrato finché i dati non
    // arrivano», ma **resta sullo schermo** anche dopo: misurato, `Query("library", {}, {versioni: []})`
    // non ha mai mostrato i libri veri, mentre `Query("library", {})` sì. Due argomenti e basta.
    const avvisoQuery = [
      "**Due argomenti, sempre**: `Query(\"name\", {})`. Il terzo argomento (il default) non",
      "viene sostituito dai dati veri: resta sullo schermo e nasconde tutto. Nessun default.",
      "Se i dati tardano, il widget mostra da solo il caricamento.",
    ].join("\n");
    files["skill/references/query.md"] = `# Leggere dati a runtime\n\n${avvisoQuery}\n\n${query.corpo}\n`;
    indice.push({
      file: "query.md",
      quando: "show live app data instead of numbers written by hand",
      routing: true,
    });
  }

  const funzioni = trovata.find((s) => s.titolo === "Built-in Functions");
  if (funzioni) {
    // Due errori misurati, entrambi **silenziosi**: il widget non fallisce, mostra 0. Un numero
    // sbagliato che sembra un dato è peggio di un widget rotto, quindi l'avviso sta in testa.
    const avvisoFunzioni = [
      "Due errori che valgono zero, in silenzio — il widget si disegna lo stesso:",
      "",
      '- `@Filter` vuole **quattro** argomenti, con l\'operatore: `@Filter(books, "status", "==", "read")`.',
      '  Con tre argomenti il risultato è una lista vuota, e la card mostra 0.',
      "- `@Avg`/`@Sum`/`@Min`/`@Max` vogliono un **array di numeri**: `@Avg(books.rating)`,",
      '  non `@Avg(books, "rating")`.',
      "",
      "Se un numero esce 0 e i dati ci sono, è quasi sempre uno di questi due.",
    ].join("\n");
    files["skill/references/functions.md"] = `# Funzioni (@Count, @Filter, …)\n\n${avvisoFunzioni}\n\n${funzioni.corpo}\n`;
    indice.push({
      file: "functions.md",
      quando: "count, average, filter or sort query results",
      routing: false,
    });
  }

  // `Mutation — Write Operations` e `Data Workflow` restano **fuori**: il plugin non dichiara
  // azioni di scrittura, quindi un `Mutation()` non avrebbe nessuno da chiamare.
  for (const famiglia of FAMIGLIE) {
    const corpi = famiglia.componenti
      .map((nome) => perNome.get(nome)?.riga)
      .filter((r): r is string => Boolean(r));
    const note = (notePerFamiglia.get(famiglia.file) ?? []).filter((n) => !corpi.includes(n));
    const generale = note.filter((n) => !/^- [A-Z]/.test(n));
    const specifiche = note.filter((n) => /^- [A-Z]/.test(n));
    const testo = [
      `# ${famiglia.titolo}`,
      "",
      ...(famiglia.avviso ? [famiglia.avviso, ""] : []),
      ...corpi,
      ...(specifiche.length ? ["", ...specifiche] : []),
      ...(generale.length ? ["", ...generale] : []),
    ].join("\n");
    files[`skill/references/${famiglia.file}`] = `${testo}\n`;
    indice.push({ file: famiglia.file, quando: famiglia.quando, routing: Boolean(famiglia.routing) });
  }

  // L'indice completo: un componente per riga. È il file da interrogare col grep quando la
  // tabella di SKILL.md non basta.
  files["skill/references/index.md"] = `# Indice: dove sta ogni componente

\`grep\` qui quando non sai quale guida leggere: la seconda colonna è il file da aprire.

| Componente | Guida |
| --- | --- |
${FAMIGLIE.flatMap((f) => f.componenti.map((c) => `| \`${c}\` | \`${f.file}\` |`)).join("\n")}
`;
  indice.push({ file: "index.md", quando: "find which guide holds a component", routing: false });

  files["skill/references/rules.md"] = `# Regole e vincoli\n\n${regole.corpo}\n`;
  indice.push({ file: "rules.md", quando: "the rules and constraints" });

  if (azioni) {
    files["skill/references/actions.md"] = `# Azioni dei bottoni\n\n${azioni.corpo}\n`;
    indice.push({ file: "actions.md", quando: "make a button do something" });
  }

  if (inline) {
    files["skill/references/inline-mode.md"] = `# Testo o widget, e come convivono\n\n${inline.corpo}\n`;
    indice.push({ file: "inline-mode.md", quando: "decide between text and widget" });
  }

  if (verifica) {
    files["skill/references/verification.md"] = `# Controlli prima di consegnare\n\n${verifica.corpo}\n`;
    indice.push({ file: "verification.md", quando: "check a complex widget before sending" });
  }

  files["skill/references/examples.md"] = `# Esempi che funzionano

## Tabella

\`\`\`openui-lang
root = Card([head, tbl])
head = CardHeader("Da leggere", "3 volumi")
tbl = Table([Col("Libro", titoli), Col("Pagine", pagine)])
titoli = ["Le città invisibili", "Il nome della rosa"]
pagine = [176, 512]
\`\`\`

## KPI e grafico

\`\`\`openui-lang
root = Card([head, kpis, chart])
head = CardHeader("Lettura", "Ultimi 3 mesi")
kpis = OverviewCardBlock([k1], "grid", true)
k1 = OverviewCardItem("pages", k1top, k1metric)
k1top = IconText(k1icon, "neutral", "m", "Pagine", "ultimi 3 mesi", false, "horizontal")
k1icon = Icon("book-open", "text")
k1metric = MetricIndicatorInline("4.312", "pagine", { direction: "up", value: 12 })
chart = BarChart(labels, [s1], "grouped")
labels = ["Gen", "Feb", "Mar"]
s1 = Series("Pagine", [320, 410, 280])
\`\`\`
`;
  indice.push({ file: "examples.md", quando: "see a complete program that works" });

  files["skill/SKILL.md"] = skillMd(sintassi.corpo, indice);

  // ── Preset ──────────────────────────────────────────────────────────────────
  // `minimal`: solo i gruppi che contengono almeno un componente del vocabolario
  // minimo. Il calcolo è **automatico** (niente lista di file a mano da tenere allineata):
  // se un componente entra nel minimal, entra anche il suo file di firme.
  // Reference non di firme: nel minimal restano solo quelle di contratto
  // (`verification.md` sono 6,7 kB di checklist, ha senso solo col vocabolario completo).
  const CONTRATTO = [
    "rules.md",
    "actions.md",
    "inline-mode.md",
    "examples.md",
    "index.md",
    "query.md",
    "functions.md",
  ];
  const semprePresenti = indice.filter((v) => CONTRATTO.includes(v.file));
  const refsMinimal = FAMIGLIE.filter((f) =>
    f.componenti.some((nome) => PRESET_MINIMAL.includes(nome)),
  ).map((f) => ({ file: f.file, quando: f.quando, routing: Boolean(f.routing) }));
  const indiceMinimal = [...refsMinimal, ...semprePresenti];
  files["skill/SKILL.minimal.md"] = skillMd(sintassi.corpo, indiceMinimal);

  const presets = {
    full: { skill: "SKILL.md", references: indice.map((v) => v.file) },
    minimal: { skill: "SKILL.minimal.md", references: indiceMinimal.map((v) => v.file) },
  };

  // Forma runtime: la skill intera come mappa di stringhe. Il server la scrive nel
  // workspace senza dipendere da percorsi del repo (gira anche in container).
  const skillFiles = Object.entries(files)
    .filter(([rel]) => rel.startsWith("skill/"))
    .map(([rel, contenuto]) => [rel.replace(/^skill\//, ""), contenuto] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  files["skillFiles.ts"] = `/* GENERATO — rigenera con: bun run openui:gen */
/**
 * La skill OpenUI in forma runtime: \`percorso relativo → contenuto\`.
 *
 * Il core la scrive in \`<workspace>/skills/openui/\` quando il plugin dichiara \`ui\`, così il
 * modello la scopre con \`loadSkills\` e la legge col tool \`read\` solo quando gli serve.
 */
export const OPENUI_SKILL_FILES: Readonly<Record<string, string>> = {
${skillFiles.map(([rel, contenuto]) => `  "${rel}": ${JSON.stringify(contenuto)},`).join("\n")}
};

/**
 * Quali file scrivere per ogni preset: il seeder usa questa mappa. Per \`minimal\` porta nel
 * workspace solo le firme che servono; il file della skill cambia nome perché \`loadSkills\`
 * cerca sempre \`SKILL.md\`.
 */
export const OPENUI_SKILL_PRESETS = ${JSON.stringify(presets, null, 2)} as const;
`;
  return files;
}

function scrivi(relativo: string, contenuto: string): "scritto" | "invariato" {
  const file = path.join(OUT_DIR, relativo);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === contenuto) return "invariato";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contenuto);
  return "scritto";
}

if (import.meta.main) {
  const files = buildArtifacts();
  let scritti = 0;
  for (const [relativo, contenuto] of Object.entries(files)) {
    const esito = scrivi(relativo, contenuto);
    if (esito === "scritto") scritti += 1;
  }
  // Le guide sono state riorganizzate più volte: un file rimasto da un giro precedente
  // resterebbe nel workspace e confonderebbe il modello. La cartella è generata per intero.
  const attesi = new Set(Object.keys(files).filter((f) => f.startsWith("skill/")).map((f) => path.join(OUT_DIR, f)));
  const cartella = path.join(OUT_DIR, "skill");
  const avanzi: string[] = [];
  const cammina = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const voce of fs.readdirSync(dir, { withFileTypes: true })) {
      const pieno = path.join(dir, voce.name);
      if (voce.isDirectory()) cammina(pieno);
      else if (!attesi.has(pieno)) fs.rmSync(pieno, { force: true });
    }
  };
  cammina(cartella);

  // Il prompt piatto non serve più: il suo contenuto è nell'albero della skill.
  const vecchio = path.join(OUT_DIR, "chat.prompt.ts");
  if (fs.existsSync(vecchio)) fs.unlinkSync(vecchio);

  const skill = files["skill/SKILL.md"] ?? "";
  const refs = Object.keys(files).filter((f) => f.startsWith("skill/references/"));
  const preamble = files["preamble.ts"] ?? "";
  console.log(`${Object.keys(files).length} file (${scritti} aggiornati)`);
  console.log(`SKILL.md:               ${skill.length} caratteri`);
  console.log(`references:             ${refs.length} file, ${refs
    .map((r) => `${path.basename(r)} ${files[r]!.length}`)
    .join(" · ")}`);
  console.log(`preamble (nel prompt):  ${(preamble.match(/WIDGET_PREAMBLE = "(.*)";/s)?.[1] ?? "").replace(/\\"/g, '"').length} caratteri`);
}
