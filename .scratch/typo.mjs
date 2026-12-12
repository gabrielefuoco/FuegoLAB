import fs from "node:fs";
import path from "node:path";

const radice = "web/src";
const file = [];
(function cammina(dir) {
  for (const voce of fs.readdirSync(dir, { withFileTypes: true })) {
    const pieno = path.join(dir, voce.name);
    if (voce.isDirectory()) cammina(pieno);
    else if (voce.name.endsWith(".tsx") || voce.name.endsWith(".ts")) file.push(pieno);
  }
})(radice);

let toccati = 0;
let sostituzioni = 0;
for (const f of file) {
  const prima = fs.readFileSync(f, "utf8");
  // Solo dentro le stringhe di classe: `text-xs` e `text-sm` come parole intere.
  const dopo = prima
    .replace(/(?<![\w-])text-xs(?![\w-])/g, () => {
      sostituzioni += 1;
      return "text-meta";
    })
    .replace(/(?<![\w-])text-sm(?![\w-])/g, () => {
      sostituzioni += 1;
      return "text-body";
    });
  if (dopo !== prima) {
    fs.writeFileSync(f, dopo);
    toccati += 1;
  }
}
console.log(`${sostituzioni} sostituzioni in ${toccati} file`);
