import fs from "node:fs";
import path from "node:path";

const radici = ["web/src", "plugins/books/web", "plugins/fitness/web", "plugins/files/web"];
const file = [];
const cammina = (d) => {
  if (!fs.existsSync(d)) return;
  for (const v of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, v.name);
    if (v.isDirectory()) cammina(p);
    else if (v.name.endsWith(".tsx")) file.push(p);
  }
};
radici.forEach(cammina);

const senzaVoce = [];
for (const f of file) {
  const s = fs.readFileSync(f, "utf8");
  const re = /<button\b[\s\S]*?<\/button>/g;
  let m;
  while ((m = re.exec(s))) {
    const blocco = m[0];
    const riga = s.slice(0, m.index).split("\n").length;
    const aria = /aria-label=|aria-labelledby=/.test(blocco);
    // testo visibile: tutto ciò che non è dentro un tag, tolto lo spazio
    const testo = blocco.replace(/<[^>]*>/g, " ").replace(/\{[^}]*\}/g, " ").replace(/\s+/g, " ").trim();
    if (!aria && testo.length === 0) senzaVoce.push(`${f}:${riga}`);
  }
}
console.log("bottoni senza né testo né aria-label:", senzaVoce.length);
senzaVoce.forEach((x) => console.log("  ", x));
