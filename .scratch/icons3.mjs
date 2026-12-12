import fs from "node:fs";
const p = "web/src/core/layout/AppWorkspace.tsx";
let s = fs.readFileSync(p, "utf8");
s = s.replace(/variant="secondary"\n(\s+)onClick=\{state\.toggleFullscreen\}/, 'variant="surface"\n$1onClick={state.toggleFullscreen}');
s = s.replace(/variant="secondary"\n(\s+)onClick=\{state\.close\}/, 'variant="surface"\n$1onClick={state.close}');
fs.writeFileSync(p, s);
console.log("variante surface");
