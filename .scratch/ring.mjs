import fs from "node:fs";
import path from "node:path";

const radici = ["web/src", "plugins/books/web", "plugins/fitness/web", "plugins/files/web"];
const file = [];
const cammina = (d) => { if (!fs.existsSync(d)) return; for (const v of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, v.name); if (v.isDirectory()) cammina(p); else if (v.name.endsWith(".tsx")) file.push(p); } };
radici.forEach(cammina);

const ANELLO = "focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none";
let n = 0;
for (const f of file) {
  let s = fs.readFileSync(f, "utf8");
  const prima = s;
  // campo con bordo in focus e outline spento → bordo **più** anello morbido
  s = s.replace(/(focus:border-(?:strong|accent)) focus:outline-none/g, (_, b) => (n++, `${b} ${ANELLO}`));
  if (s !== prima) fs.writeFileSync(f, s);
}
console.log(`${n} campi con anello di focus visibile`);
