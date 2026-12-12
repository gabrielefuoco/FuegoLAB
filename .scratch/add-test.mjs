import fs from "node:fs";
const p = "scripts/__tests__/genOpenuiArtifacts.test.ts";
let s = fs.readFileSync(p, "utf8");
const ancora = `  test("le rotte frequenti stanno in SKILL.md, il resto nell'indice", () => {`;
const nuovo = `  test("la skill spiega Query() ma non le scritture: nessuna Mutation", () => {
    const tutto = Object.values(files).join("\\n");
    expect(files["skill/references/query.md"]).toContain("Query(");
    // Il plugin non dichiara \`actions\`: un \`Mutation()\` non avrebbe nessuno da chiamare.
    expect(tutto).not.toContain("Mutation — Write Operations");
    expect(files["skill/references/query.md"]!.length).toBeLessThan(1500);
    // I nomi delle query sono del plugin, non della skill globale: qui non compaiono.
    expect(tutto).not.toContain('"library"');
  });

${ancora}`;
if (!s.includes(ancora)) throw new Error("ancora test non trovata");
s = s.replace(ancora, nuovo);
fs.writeFileSync(p, s);
console.log("test Query aggiunto");
