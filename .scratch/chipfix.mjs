import fs from "node:fs";
const p = "web/src/core/hitl/HitlCarousel.tsx";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `            <Chip size="sm" className={headerBadgeTone}>`,
  `            <Chip size="sm" {...(headerTone ? { tone: headerTone } : {})}>`,
);
s = s.replace(
  `import { Button, Chip, cn } from "@/core/ui";`,
  `import { Button, Chip, cn } from "@/core/ui";\nimport type { ChipTone } from "@/core/ui";`,
);
fs.writeFileSync(p, s);
console.log("ok");
