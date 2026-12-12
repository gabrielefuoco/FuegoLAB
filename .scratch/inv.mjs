import fs from "node:fs";
import path from "node:path";
const radici = ["web/src", "plugins/books/web", "plugins/fitness/web", "plugins/files/web"];
const file = [];
const cammina = (d) => { if (!fs.existsSync(d)) return; for (const v of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, v.name); if (v.isDirectory()) cammina(p); else if (v.name.endsWith(".tsx")) file.push(p); } };
radici.forEach(cammina);

const icona = [], riga = [];
for (const f of file) {
  if (f.includes("core/ui/")) continue;
  const s = fs.readFileSync(f, "utf8");
  const re = /<button\b[\s\S]*?<\/button>/g;
  let m;
  while ((m = re.exec(s))) {
    const b = m[0];
    const rigaN = s.slice(0, m.index).split("\n").length;
    const cls = (/className=\{?["'`]([^"'`]*)/.exec(b)?.[1] ?? "");
    const testo = b.replace(/<[^>]*>/g, " ").replace(/\{[^}]*\}/g, "x").replace(/\s+/g, " ").trim();
    const voce = `${f.replace(/\\/g, "/")}:${rigaN} | ${cls.slice(0, 80)}`;
    if (/h-8 w-8|h-9 w-9|p-1\.5|p-2|h-7 w-7/.test(cls) && testo.length <= 2) icona.push(voce);
    else if (/w-full/.test(cls) && /text-left/.test(cls)) riga.push(voce);
  }
}
console.log("ICONE (" + icona.length + ")"); icona.forEach((x) => console.log("  " + x));
console.log("\nRIGHE (" + riga.length + ")"); riga.forEach((x) => console.log("  " + x));
