import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
let s = fs.readFileSync(p, "utf8");

// A) righeFirme: dal gruppo alle singole righe-componente
const ancora = "// ── Il contratto: la parte di SKILL.md che non dipende dalla libreria ────────────";
const nuova = `/**
 * Spezza una sezione di firme in righe-componente. Una riga-componente è
 * \`Nome(...) — descrizione\`; le righe che iniziano con \`- \` sono note e vengono agganciate
 * al componente che nominano (o al primo del gruppo, se sono regole generali).
 */
function righeFirme(corpo: string): { nome: string; riga: string; note: string[] }[] {
  const { gruppi } = gruppiFirme(corpo);
  const righe: { nome: string; riga: string; note: string[] }[] = [];

  for (const gruppo of gruppi) {
    const componenti: { nome: string; riga: string; note: string[] }[] = [];
    const note: string[] = [];
    for (const riga of gruppo.testo.split("\\n")) {
      const firma = /^([A-Z][A-Za-z0-9]*)\\s*\\(/.exec(riga);
      if (firma) {
        componenti.push({ nome: firma[1]!, riga, note: [] });
        continue;
      }
      if (/^-\\s/.test(riga)) note.push(riga);
    }
    for (const riga of note) {
      const bersaglio = /^-\\s*([A-Z][A-Za-z0-9]*)[\\s:—-]/.exec(riga)?.[1];
      const scelta = componenti.find((c) => c.nome === bersaglio) ?? componenti[0];
      if (scelta) scelta.note.push(riga);
    }
    righe.push(...componenti);
  }
  return righe;
}

${ancora}`;
if (!s.includes(ancora)) throw new Error("ancora contratto non trovata");
s = s.replace(ancora, nuova);

// B) skillMd: tabella corta + rimando all'indice
const vecchiaTabella = `| You need\\u2026 | Read |
| --- | --- |
\${indice.map((v) => \`| \${v.quando} | \\\`references/\${v.file}\\\` |\`).join("\\n")}`;
const nuovaTabella = `| You need\\u2026 | Read |
| --- | --- |
\${indice.filter((v) => v.routing).map((v) => \`| \${v.quando} | \\\`references/\${v.file}\\\` |\`).join("\\n")}

Anything else — layout, sections, tags, the other charts, the other card kinds — is in
\\\`references/index.md\\\`, one line per component: \\\`grep -i barre references/index.md\\\`.`;
if (!s.includes(vecchiaTabella)) throw new Error("tabella non trovata");
s = s.replace(vecchiaTabella, nuovaTabella);

// C) la firma di skillMd accetta la forma nuova dell'indice
s = s.replace(
  "function skillMd(sintassi: string, indice: { file: string; quando: string }[]): string {",
  "function skillMd(sintassi: string, indice: { file: string; quando: string; routing: boolean }[]): string {",
);

// D) contratto: index.md c'è sempre, dentro il preset che sia
s = s.replace(
  'const CONTRATTO = ["rules.md", "actions.md", "inline-mode.md", "examples.md"];',
  'const CONTRATTO = ["rules.md", "actions.md", "inline-mode.md", "examples.md", "index.md"];',
);

// E) il minimal si calcola sui componenti, non sul testo del file
const vecchioPreset = `  const firmePerGruppo = indice.filter((v) => v.file.startsWith("signatures-"));

  const refsMinimal = firmePerGruppo.filter((voce) => {
    const testo = files[\`skill/references/\${voce.file}\`] ?? "";
    return PRESET_MINIMAL.some((nome) => new RegExp(\`\\\\b\${nome}\\\\(\`).test(testo));
  });`;
const nuovoPreset = `  const refsMinimal = FAMIGLIE.filter((f) =>
    f.componenti.some((nome) => PRESET_MINIMAL.includes(nome)),
  ).map((f) => ({ file: f.file, quando: f.quando, routing: Boolean(f.routing) }));`;
if (!s.includes(vecchioPreset)) throw new Error("preset non trovato");
s = s.replace(vecchioPreset, nuovoPreset);

// F) pulizia: i file generati che non esistono più vanno rimossi dal disco
s = s.replace(
  `  // Il prompt piatto non serve più: il suo contenuto è nell'albero della skill.`,
  `  // Le guide sono state riorganizzate più volte: un file rimasto da un giro precedente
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

  // Il prompt piatto non serve più: il suo contenuto è nell'albero della skill.`,
);

fs.writeFileSync(p, s);
console.log("ok");
