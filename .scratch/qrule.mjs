import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
const BT = String.fromCharCode(96);
let s = fs.readFileSync(p, "utf8");

const vecchio = `- Live data comes from ${BT}Query("<name>", {})${BT}: the names are exactly the ones listed in your
  instructions, and that list is the whole vocabulary. Never ${BT}Mutation(...)${BT}.`;

// Escapato, com'è nel sorgente del generatore (dentro il template literal).
const vecchioEsc = vecchio.split(BT).join("\\" + BT);

const nuovo = `- Live data comes from ${BT}Query("<name>", {})${BT}: the names are exactly the ones listed in your
  instructions, and that list is the whole vocabulary. Never ${BT}Mutation(...)${BT}.
- **Draw from ${BT}Query${BT} whenever the number can change.** A library, a list, a count, a total: the
  person adds a book tomorrow and a number written into the spec becomes a lie. Use the
  numbers from your tool call only when they are a calculation of this turn that cannot be
  re-run. If nothing in your instructions fits, say the number in prose instead of freezing it.`;
const nuovoEsc = nuovo.split(BT).join("\\" + BT);

if (!s.includes(vecchioEsc)) throw new Error("regola Query non trovata");
s = s.replace(vecchioEsc, nuovoEsc);
fs.writeFileSync(p, s);
console.log("regola scritta");
