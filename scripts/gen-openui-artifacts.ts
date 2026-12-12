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
  toolCalls: false,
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

// ── Il contratto: la parte di SKILL.md che non dipende dalla libreria ────────────

const SKILL_FRONTMATTER = `---
name: openui
description: Show data or ask structured input inside the chat as a live widget, using OpenUI Lang. Use when numbers, tables, charts, cards or forms communicate better than prose.
---
`;

function skillMd(sintassi: string, indice: { file: string; quando: string }[]): string {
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

## Minimal syntax

${sintassi}

## Read what you need, and only when you need it

| You need\u2026 | Read |
| --- | --- |
${indice.map((v) => `| ${v.quando} | \`references/${v.file}\` |`).join("\n")}

Read **before** writing the first fence of the conversation: an argument out of place is
dropped silently and the person sees nothing.
`;
}

// ── Costruzione degli artefatti ──────────────────────────────────────────────────

const QUANDO: Record<string, string> = {
  content: "headings and text (CardHeader, TextContent, Callout)",
  tables: "a table",
  "charts-2d": "a bar, line or area chart",
  "charts-1d": "a pie or radial gauge",
  "charts-scatter": "a scatter or radar chart",
  forms: "a form or input field",
  buttons: "buttons and actions",
  lists: "lists, sections, follow-up suggestions",
  sections: "collapsible sections",
  layout: "carousels, tabs, steps, modals",
  "data-display": "data display, tags, icons",
  cards: "KPI, composite, context, visual cards",
  other: "the remaining components",
};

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
      "When numbers, a comparison or structured input would explain better than prose, answer with an OpenUI widget: read the `openui` skill first, then reply with a ```openui-lang block. " +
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

  const { gruppi } = gruppiFirme(firme.corpo);
  const indice: { file: string; quando: string }[] = [];

  for (const gruppo of gruppi) {
    const file = `signatures-${slug(gruppo.nome)}.md`;
    files[`skill/references/${file}`] = `# ${gruppo.nome}\n\n${gruppo.testo}\n`;
    indice.push({ file, quando: QUANDO[slug(gruppo.nome)] ?? `${gruppo.nome} components` });
  }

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
  const CONTRATTO = ["rules.md", "actions.md", "inline-mode.md", "examples.md"];
  const semprePresenti = indice.filter((v) => CONTRATTO.includes(v.file));
  const firmePerGruppo = indice.filter((v) => v.file.startsWith("signatures-"));

  const refsMinimal = firmePerGruppo.filter((voce) => {
    const testo = files[`skill/references/${voce.file}`] ?? "";
    return PRESET_MINIMAL.some((nome) => new RegExp(`\\b${nome}\\(`).test(testo));
  });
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
