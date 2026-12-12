import fs from "node:fs";
const p = "scripts/__tests__/genOpenuiArtifacts.test.ts";
let s = fs.readFileSync(p, "utf8");

const vecchio1 = `  test("il vocabolario non offre il doppione del callout", () => {
    const content = files["skill/references/signatures-content.md"]!;
    expect(content).toContain("Callout(");
    expect(content).not.toContain("TextCallout");
  });`;
const nuovo1 = `  test("il vocabolario non offre il doppione del callout", () => {
    const content = files["skill/references/callout.md"]!;
    expect(content).toContain("Callout(");
    expect(content).not.toContain("TextCallout");
  });

  test("ogni componente del vocabolario ha la sua riga di firma, in un solo file", () => {
    const vocabolario = Object.keys(
      JSON.parse(files["chat.spec.json"]!).components as Record<string, unknown>,
    );
    expect(vocabolario.length).toBe(83);

    const guide = Object.entries(files)
      .filter(([rel]) => rel.startsWith("skill/references/") && !rel.endsWith("index.md"))
      .flatMap(([rel, contenuto]) =>
        [...contenuto.matchAll(/^([A-Z][A-Za-z0-9]*)\\s*\\(/gm)].map((m) => ({
          nome: m[1]!,
          file: rel.replace("skill/references/", ""),
        })),
      );

    for (const nome of vocabolario) {
      const dove = guide.filter((g) => g.nome === nome);
      expect(dove.length, \`\${nome}: \${dove.length} guide (deve essere esattamente 1)\`).toBe(1);
    }
  });

  test("l'indice mappa ogni componente al suo file", () => {
    const indice = files["skill/references/index.md"]!;
    const vocabolario = Object.keys(
      JSON.parse(files["chat.spec.json"]!).components as Record<string, unknown>,
    );
    for (const nome of vocabolario) {
      expect(indice, \`\${nome} manca dall'indice\`).toContain(\`| \\\`\${nome}\\\` |\`);
    }
  });

  test("le guide sono piccole: ognuna si legge da sola", () => {
    const guide = Object.entries(files).filter(
      ([rel]) => rel.startsWith("skill/references/") && !rel.endsWith("index.md"),
    );
    for (const [rel, contenuto] of guide) {
      expect(contenuto.length, \`\${rel} è lunga: non si può leggere a pezzi\`).toBeLessThan(2600);
    }
  });`;

const vecchio2 = `  test("la tabella di routing elenca ogni reference, e nessuna è orfana", () => {
    const skill = files["skill/SKILL.md"]!;
    const references = Object.keys(files)
      .filter((f) => f.startsWith("skill/references/"))
      .map((f) => path.basename(f));

    expect(references.length).toBeGreaterThan(10);
    for (const file of references) {
      expect(skill, \`\${file} non è citato in SKILL.md: il modello non lo troverebbe.\`).toContain(
        \`references/\${file}\`,
      );
    }
  });`;
const nuovo2 = `  test("le rotte frequenti stanno in SKILL.md, il resto nell'indice", () => {
    const skill = files["skill/SKILL.md"]!;
    // Le guide che si usano spesso devono essere raggiungibili senza un grep.
    for (const file of ["tela.md", "kpi.md", "tabella.md", "grafico-cartesiano.md", "form.md"]) {
      expect(skill, \`\${file} non è nella tabella di routing\`).toContain(\`references/\${file}\`);
    }
    // Le altre si trovano dall'indice, che è citato esplicitamente.
    expect(skill).toContain("references/index.md");
    expect(files["skill/references/index.md"]!.length).toBeGreaterThan(1000);
  });`;

for (const [v, n] of [[vecchio1, nuovo1], [vecchio2, nuovo2]]) {
  if (!s.includes(v)) throw new Error("blocco non trovato: " + v.slice(0, 50));
  s = s.replace(v, n);
}
fs.writeFileSync(p, s);
console.log("test aggiornati");
