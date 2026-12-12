import fs from "node:fs";
import path from "node:path";

const radici = ["web/src", "plugins/books/web", "plugins/fitness/web", "plugins/files/web"];
const file = [];
const cammina = (d) => {
  if (!fs.existsSync(d)) return;
  for (const v of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, v.name);
    if (v.isDirectory()) cammina(p);
    else if (v.name.endsWith(".tsx") || v.name.endsWith(".ts")) file.push(p);
  }
};
radici.forEach(cammina);

let n = 0;
let toccati = 0;
for (const f of file) {
  const prima = fs.readFileSync(f, "utf8");
  // 11px è esattamente `text-micro` (0.6875rem); 10px stanno sotto la scala e vanno a micro.
  const dopo = prima
    .replace(/(?<![\w-])text-\[11px\](?![\w-])/g, () => (n++, "text-micro"))
    .replace(/(?<![\w-])text-\[10px\](?![\w-])/g, () => (n++, "text-micro"));
  if (dopo !== prima) {
    fs.writeFileSync(f, dopo);
    toccati += 1;
  }
}
console.log(`${n} font arbitrari → text-micro, in ${toccati} file`);
