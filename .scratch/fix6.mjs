import fs from "node:fs";
const p = "scripts/__tests__/genOpenuiArtifacts.test.ts";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `expect(skill.startsWith("---\\nname: openui\\n")).toBe(true);`,
  `// Il nome è \`widget\`: \`openui\` collideva con la skill personale dell'utente.
    expect(skill.startsWith("---\\nname: widget\\n")).toBe(true);`,
);
fs.writeFileSync(p, s);
console.log("ok");
