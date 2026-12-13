import fs from "node:fs";
// Prova che il test non è vacuo: rompo una regola e verifico che fallisca.
const p = "web/src/core/ui/Button.tsx";
const originale = fs.readFileSync(p, "utf8");
fs.writeFileSync(p, originale.replace('"tap-target inline-flex', '"inline-flex').replace("rounded-pill", "rounded-lg"));
