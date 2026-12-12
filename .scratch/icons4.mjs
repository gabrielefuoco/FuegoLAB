import fs from "node:fs";
const p = "web/src/core/layout/AppHeader.tsx";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
      /* 36px visibili, 44px di area toccabile: il marchio resta compatto, il dito no. */
      className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-elevated text-secondary transition-colors after:absolute after:-inset-1 after:content-[''] hover:bg-elevated hover:text-primary"
    >
      {children}
    </button>`,
  `    /* 36px visibili sul puntatore, 44px col dito: ci pensa \`tap-target\` di \`IconButton\`.
       Prima era un trucco locale (\`after:-inset-1\`), riscritto qui e in nessun altro posto. */
    <IconButton
      size="md"
      variant="surface"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
    >
      {children}
    </IconButton>`,
);
if (!s.includes("IconButton")) throw new Error("sostituzione fallita");
s = s.replace(/import \{ Chip, +cn, SegmentedControl \} from "@\/core\/ui";/, 'import { Chip, cn, IconButton, SegmentedControl } from "@/core/ui";');
fs.writeFileSync(p, s);
console.log("AppHeader helper → IconButton");
