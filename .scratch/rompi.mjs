import fs from "node:fs";
const p = "web/src/core/ui/useFocusTrap.ts";
const s = fs.readFileSync(p, "utf8");
// tolgo il ripristino del focus alla chiusura
fs.writeFileSync(p, s.replace("if (provenienza?.isConnected) provenienza.focus({ preventScroll: true });", "// tolto"));
