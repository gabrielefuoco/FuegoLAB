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

const senzaEtichetta = [];
const soloIcona = [];
for (const f of file) {
  if (f.endsWith("core/ui/Button.tsx") || f.endsWith("core/ui/IconButton.tsx")) continue;
  const s = fs.readFileSync(f, "utf8");
  const righe = s.split("\n");
  for (let i = 0; i < righe.length; i++) {
    if (!/<button\b/.test(righe[i])) continue;
    // blocco del bottone: fino a </button>
    let blocco = righe.slice(i, i + 14).join("\n");
    const fine = blocco.indexOf("</button>");
    blocco = fine >= 0 ? blocco.slice(0, fine) : blocco;
    const haAria = /aria-label=|aria-labelledby=/.test(blocco);
    const testo = /<\/?[A-Za-z][^>]*>/.test(blocco) ? blocco.replace(/<[^>]+>/g, "").trim() : "";
    const haIcona = /<[A-Z][A-Za-z]*\s/.test(blocco) || /lucide/.test(blocco) || /className="h-[34]/.test(blocco);
    if (!haAria && testo.length < 2 && haIcona) senzaEtichetta.push(`${f}:${i + 1}`);
    else if (haIcona && testo.length < 2) soloIcona.push(`${f}:${i + 1}`);
  }
}
console.log("SOLO ICONA SENZA aria-label:", senzaEtichetta.length);
senzaEtichetta.slice(0, 12).forEach((x) => console.log("  ", x));
