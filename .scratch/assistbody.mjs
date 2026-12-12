import fs from "node:fs";
const p = "web/src/core/widgets/AssistantBody.tsx";
let s = fs.readFileSync(p, "utf8");

// «Riprova» → Button (eredita disabled/type/stati)
s = s.replace(
  `          <button
            type="button"
            onClick={() => {
              setError(null);
              onRepair(error);
            }}
            className="rounded-pill bg-elevated px-3 py-1.5 text-meta font-medium text-secondary transition-colors hover:text-primary"
          >
            Riprova
          </button>`,
  `          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setError(null);
              onRepair(error);
            }}
          >
            Riprova
          </Button>`,
);

// «Fissa» → Button discreto, con l'icona come leadingIcon
s = s.replace(
  `        <button
          type="button"
          onClick={() => onPin(spec)}
          title="Fissa negli artefatti"
          aria-label="Fissa il widget negli artefatti"
          className="tap-actions absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-pill bg-elevated px-2 py-1 text-micro font-medium text-secondary transition-colors hover:text-primary"
        >
          <Pin className="h-3 w-3" aria-hidden />
          Fissa
        </button>`,
  `        <Button
          size="sm"
          variant="secondary"
          onClick={() => onPin(spec)}
          title="Fissa negli artefatti"
          aria-label="Fissa il widget negli artefatti"
          className="tap-actions absolute right-2 top-2 z-10 text-micro"
          leadingIcon={<Pin className="h-3 w-3" aria-hidden />}
        >
          Fissa
        </Button>`,
);
if (!s.includes("<Button")) throw new Error("sostituzione fallita");
if (!s.includes('from "@/core/ui"')) {
  s = s.replace(`import { WidgetRenderer } from "./WidgetRenderer";`, `import { Button } from "@/core/ui";\nimport { WidgetRenderer } from "./WidgetRenderer";`);
}
fs.writeFileSync(p, s);
console.log("AssistantBody: due Button");
