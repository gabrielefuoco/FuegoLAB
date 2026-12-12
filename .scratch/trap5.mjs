import fs from "node:fs";
const p = "web/src/core/ui/useFocusTrap.ts";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `    window.addEventListener("keydown", handleKeyDown);`,
  `    // Fase di **capture**: un altro ascoltatore (i devtools di una libreria, un editor) che
    // ferma l'evento in bubbling non deve poter disattivare Escape e il Tab del modale.
    window.addEventListener("keydown", handleKeyDown, true);`,
);
s = s.replace(
  `      window.removeEventListener("keydown", handleKeyDown);`,
  `      window.removeEventListener("keydown", handleKeyDown, true);`,
);
fs.writeFileSync(p, s);
console.log("capture phase");
