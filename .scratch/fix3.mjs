import fs from "node:fs";

const i18n = "web/src/core/i18n/strings.it.ts";
let s = fs.readFileSync(i18n, "utf8");
if (!s.includes("resizePanel")) {
  s = s.replace(`    shrinkHint: "Riduci (F)",`, `    shrinkHint: "Riduci (F)",\n    resizePanel: "Ridimensiona il pannello",`);
  fs.writeFileSync(i18n, s);
  console.log("resizePanel");
}

const shell = "web/src/core/layout/WorkspaceShell.tsx";
let w = fs.readFileSync(shell, "utf8");
if (!w.includes('from "@/core/i18n/strings.it"')) {
  w = w.replace(/^(import .*\n)/, '$1import { t } from "@/core/i18n/strings.it";\n');
  fs.writeFileSync(shell, w);
  console.log("import t in WorkspaceShell");
}
