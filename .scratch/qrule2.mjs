import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
const BT = String.fromCharCode(96);
let s = fs.readFileSync(p, "utf8");

const vecchio = `- **Draw from QUERY whenever the number can change.** A library, a list, a count, a total: the
  person adds a book tomorrow and a number written into the spec becomes a lie. Use the
  numbers from your tool call only when they are a calculation of this turn that cannot be
  re-run. If nothing in your instructions fits, say the number in prose instead of freezing it.`.replace(/QUERY/g, BT + "Query" + BT);
const vecchioEsc = vecchio.split(BT).join("\\" + BT);

const nuovo = `- A widget **answers this turn**: numbers you computed now are fine, and the widget is a
  picture of that answer.
- A widget that becomes a **page** keeps living after the turn: it must draw from
  QUERY and never from numbers written into the spec, or it turns into a lie the first
  time the person adds a row. Never propose a page whose spec has frozen numbers.`.replace(/QUERY/g, BT + "Query(<name>", {})" + BT);

const nuovoEsc = nuovo.split(BT).join("\\" + BT);
if (!s.includes(vecchioEsc)) throw new Error("regola non trovata");
s = s.replace(vecchioEsc, nuovoEsc);
fs.writeFileSync(p, s);
console.log("regola ristretta al caso pagina");
