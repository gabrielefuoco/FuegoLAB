import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
let s = fs.readFileSync(p, "utf8");

// A) accendere toolCalls
s = s.replace("  toolCalls: false,", `  // \`Query()\` è il motivo per cui i widget possono leggere dati a runtime. Le sezioni che
  // aggiunge finiscono in \`references/\`, non nel prompt: si leggono solo quando il modello
  // disegna. \`Mutation\` resta fuori: le scritture sono un turno dell'agente, non un widget.
  toolCalls: true,`);

// B) regola nel contratto
s = s.replace(
  `- The first arguments are **positional and constrained**.`,
  `- Live data comes from \`Query("<name>", {})\`: the names are exactly the ones listed in your
  instructions, and that list is the whole vocabulary. Never \`Mutation(...)\`.
- The first arguments are **positional and constrained**.`,
);

// C) le due sezioni nuove del prompt: query e funzioni
const ancora = `  const indice: { file: string; quando: string; routing: boolean }[] = [];`;
const nuovo = `  const indice: { file: string; quando: string; routing: boolean }[] = [];

  // ── Sorgenti dati a runtime ────────────────────────────────────────────────
  // Esistono nel prompt solo con \`toolCalls: true\`. **Quali** query esistono non lo sa la
  // skill (è globale): lo dice il system prompt del plugin, una riga per query. Qui sta la
  // sola sintassi di \`Query()\`, e le funzioni per derivarne i numeri.
  const query = trovata.find((s) => s.titolo.startsWith("Query"));
  if (query) {
    files["skill/references/query.md"] = \`# Leggere dati a runtime\\n\\n\${query.corpo}\\n\`;
    indice.push({
      file: "query.md",
      quando: "show live app data instead of numbers written by hand",
      routing: true,
    });
  }

  const funzioni = trovata.find((s) => s.titolo === "Built-in Functions");
  if (funzioni) {
    files["skill/references/functions.md"] = \`# Funzioni (@Count, @Filter, …)\\n\\n\${funzioni.corpo}\\n\`;
    indice.push({
      file: "functions.md",
      quando: "count, average, filter or sort query results",
      routing: false,
    });
  }

  // \`Mutation — Write Operations\` e \`Data Workflow\` restano **fuori**: il plugin non dichiara
  // azioni di scrittura, quindi un \`Mutation()\` non avrebbe nessuno da chiamare.`;
if (!s.includes(ancora)) throw new Error("indice non trovato");
s = s.replace(ancora, nuovo);

// D) nel minimal ci vanno: senza Query() il widget con dati freschi non si scrive
s = s.replace(
  'const CONTRATTO = ["rules.md", "actions.md", "inline-mode.md", "examples.md", "index.md"];',
  'const CONTRATTO = [\n    "rules.md",\n    "actions.md",\n    "inline-mode.md",\n    "examples.md",\n    "index.md",\n    "query.md",\n    "functions.md",\n  ];',
);

fs.writeFileSync(p, s);
console.log("generatore: Query + funzioni");
