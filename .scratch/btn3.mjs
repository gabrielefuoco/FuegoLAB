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

const categoria = { pulsante: [], riga: [], icona: [], altro: [] };
for (const f of file) {
  if (f.includes("core/ui/")) continue;
  const s = fs.readFileSync(f, "utf8");
  const re = /<button\b[\s\S]*?<\/button>/g;
  let m;
  while ((m = re.exec(s))) {
    const b = m[0];
    const riga = s.slice(0, m.index).split("\n").length;
    const cls = (/className=\{?["'`]([^"'`]*)/.exec(b)?.[1] ?? "") + " " + b;
    const testo = b.replace(/<[^>]*>/g, " ").replace(/\{[^}]*\}/g, "x").replace(/\s+/g, " ").trim();
    const voce = `${f.replace(/\\/g, "/")}:${riga}`;
    if (/rounded-pill|rounded-full/.test(cls) && /bg-(accent|elevated|danger|transparent)/.test(cls) && testo.length > 1) categoria.pulsante.push(voce);
    else if (/w-full/.test(cls) && /text-left/.test(cls)) categoria.riga.push(voce);
    else if (testo.length <= 2) categoria.icona.push(voce);
    else categoria.altro.push(voce);
  }
}
for (const [k, v] of Object.entries(categoria)) console.log(`${k}: ${v.length}`);
console.log("\nrighe cliccabili (w-full text-left):");
categoria.riga.slice(0, 10).forEach((x) => console.log("  ", x));
