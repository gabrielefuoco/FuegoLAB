import fs from "node:fs";
import path from "node:path";
const radici = ["web/src", "plugins/books/web", "plugins/fitness/web", "plugins/files/web"];
const file = [];
const cammina = (d) => { if (!fs.existsSync(d)) return; for (const v of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, v.name); if (v.isDirectory()) cammina(p); else if (v.name.endsWith(".tsx")) file.push(p); } };
radici.forEach(cammina);

let senzaType = 0;
for (const f of file) {
  const s = fs.readFileSync(f, "utf8");
  const re = /<button\b([\s\S]*?)>/g;
  let m;
  while ((m = re.exec(s))) {
    const apertura = m[1];
    if (/type=/.test(apertura)) continue;
    const riga = s.slice(0, m.index).split("\n").length;
    console.log(`SENZA TYPE  ${f.replace(/\\/g, "/")}:${riga}`);
    senzaType += 1;
  }
}
console.log("totale:", senzaType);
