import fs from "node:fs";
const p = "web/src/core/chat/HistoryDrawer.tsx";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  "const pannelloRef = useFocusTrap<HTMLElement>(true, onClose);",
  "const pannelloRef = useFocusTrap<HTMLElement>(open, onClose);",
);
fs.writeFileSync(p, s);
console.log("attivo = open");
