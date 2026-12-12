import fs from "node:fs";

// ── 1. Il grafico: ordine posizionale esplicito ────────────────────────────────
{
  const p = "scripts/gen-openui-artifacts.ts";
  let s = fs.readFileSync(p, "utf8");
  const vecchio = `avviso: "Charts take **labels + Series**, never columns: \\\`BarChart([\\"2025\\", \\"2026\\"], [Series(\\"Letti\\", [3, 6])])\\\`. \\\`Col\\\` belongs to tables only." },`;
  const nuovo = `avviso: "Charts take **labels + Series**, never columns: \\\`BarChart([\\"2025\\", \\"2026\\"], [Series(\\"Letti\\", [3, 6])])\\\`. \\\`Col\\\` belongs to tables only. The third argument of every chart is \\\`variant\\\` (only \\\`\\"grouped\\"\\\` or \\\`\\"stacked\\"\\\`), then \\\`xLabel\\\`, \\\`yLabel\\\`, \\\`height\\\` — never a title: a chart has no title slot, put it in \\\`CardHeader\\\`." },`;
  if (!s.includes(vecchio)) throw new Error("avviso grafico non trovato");
  s = s.replace(vecchio, nuovo);

  // Regola generale nel contratto: è il difetto ricorrente, non un caso isolato.
  const vecchiaRegola = `- **Never \\\`null\\\`**: if an optional argument is not needed, omit it from the end. \\\`null\\\` fails
  validation and the widget does not appear at all.`;
  const nuovaRegola = `${vecchiaRegola}
- The first arguments are **positional and constrained**. If you have not read a signature, do
  not guess: a label in a \\\`variant\\\` slot makes the whole widget disappear.`;
  if (!s.includes(vecchiaRegola)) throw new Error("regola null non trovata");
  s = s.replace(vecchiaRegola, nuovaRegola);

  // ── 2. Il nome della skill: `openui` collide con la skill personale dell'utente ──
  s = s.replace("name: openui\n", "name: widget\n");
  s = s.replace(
    "When numbers, a comparison or structured input would explain better than prose, answer with an OpenUI widget: read the `openui` skill first",
    "When numbers, a comparison or structured input would explain better than prose, answer with an OpenUI widget: read the `widget` skill first",
  );
  fs.writeFileSync(p, s);
  console.log("generatore: avviso grafico + regola + nome skill");
}

// ── 3. Il seeder scrive in `skills/widget/` e toglie la vecchia `skills/openui/` ──
{
  const p = "server/src/core/workspace/openuiSkill.ts";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `export const OPENUI_SKILL_DIRNAME = "openui";`,
    `/**
 * Il nome è \`widget\` e non \`openui\`: esiste anche una skill \`openui\` a livello utente
 * (\`~/.agents/skills/openui\`), che parla della libreria e del Gateway. Due skill con lo stesso
 * nome nello stesso prompt confondono il modello — misurato: leggeva l'una credendo l'altra.
 */
export const OPENUI_SKILL_DIRNAME = "widget";`,
  );
  // Pulizia una volta sola della cartella col vecchio nome: altrimenti il modello continuerebbe
  // a vedere due skill.
  s = s.replace(
    `  try {
    // Cambiare preset (full → minimal) deve togliere i file di troppo, non lasciarli lì.`,
    `  try {
    const legacy = path.join(workspaceDir, "skills", "openui");
    if (fs.existsSync(legacy)) fs.rmSync(legacy, { recursive: true, force: true });

    // Cambiare preset (full → minimal) deve togliere i file di troppo, non lasciarli lì.`,
  );
  fs.writeFileSync(p, s);
  console.log("seeder: cartella widget + pulizia legacy");
}
