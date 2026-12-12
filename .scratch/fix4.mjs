import fs from "node:fs";
const p = "server/src/core/workspace/__tests__/openuiSkill.test.ts";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `expect(fs.readFileSync(skillFile, "utf8").startsWith("---\\nname: openui\\n")).toBe(true);`,
  `expect(fs.readFileSync(skillFile, "utf8").startsWith("---\\nname: widget\\n")).toBe(true);`,
);
fs.writeFileSync(p, s);
console.log("ok");
