import fs from "node:fs";
const p = "server/src/core/workspace/__tests__/openuiSkill.test.ts";
let s = fs.readFileSync(p, "utf8");
const prima = s.split("signatures-forms.md").length - 1;
// `verification.md` è l'unica reference di contratto che resta fuori dal minimal.
s = s.split("signatures-forms.md").join("verification.md");
fs.writeFileSync(p, s);
console.log("sostituzioni:", prima);
