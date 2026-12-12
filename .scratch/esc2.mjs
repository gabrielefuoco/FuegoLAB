import fs from "node:fs";
const p = "scripts/gen-openui-artifacts.ts";
const BT = String.fromCharCode(96);
let s = fs.readFileSync(p, "utf8");
const vecchio = `- Live data comes from ${BT}Query("<name>", {})${BT}: the names are exactly the ones listed in your
  instructions, and that list is the whole vocabulary. Never ${BT}Mutation(...)${BT}.`;
if (!s.includes(vecchio)) throw new Error("non trovato");
s = s.replace(vecchio, vecchio.split(BT).join("\\" + BT));
fs.writeFileSync(p, s);
console.log("escapato");
