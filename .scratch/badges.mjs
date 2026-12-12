import fs from "node:fs";

// HitlCarousel: due badge → Chip size="sm" (il primitivo che sa già fare il badge)
{
  const p = "web/src/core/hitl/HitlCarousel.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `            <span\n              className={cn(\n                "rounded-md px-2 py-0.5 text-meta font-medium",\n                headerBadgeTone,\n              )}\n            >\n              {header?.label}\n            </span>`,
    `            <Chip size="sm" className={headerBadgeTone}>\n              {header?.label}\n            </Chip>`,
  );
  // il vecchio caso con text-xs, se il precedente non ha combaciato
  s = s.replace(
    `            <span\n              className={cn(\n                "rounded-md px-2 py-0.5 text-xs font-medium",\n                headerBadgeTone,\n              )}\n            >\n              {header?.label}\n            </span>`,
    `            <Chip size="sm" className={headerBadgeTone}>\n              {header?.label}\n            </Chip>`,
  );
  s = s.replace(
    `              <span className="rounded-md bg-elevated px-2 py-0.5 text-xs font-medium text-muted">\n                {statusLabel(action.status)}\n              </span>`,
    `              <Chip size="sm">{statusLabel(action.status)}</Chip>`,
  );
  if (!s.includes('from "@/core/ui"')) throw new Error("import ui mancante in HitlCarousel");
  s = s.replace(`import { Button, cn } from "@/core/ui";`, `import { Button, Chip, cn } from "@/core/ui";`);
  fs.writeFileSync(p, s);
  console.log("HitlCarousel");
}

// AppWorkspace: contatore del pannello
{
  const p = "web/src/core/layout/AppWorkspace.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `            <span className="shrink-0 rounded-full bg-elevated px-2 py-0.5 text-micro font-medium tabular-nums text-secondary">\n              {panel.count}\n            </span>`,
    `            <Chip size="sm" className="tabular-nums">\n              {panel.count}\n            </Chip>`,
  );
  if (!s.includes("Chip")) throw new Error("Chip non inserito in AppWorkspace");
  s = s.replace(`import { t } from "@/core/i18n/strings.it";`, `import { t } from "@/core/i18n/strings.it";\nimport { Chip } from "@/core/ui";`);
  fs.writeFileSync(p, s);
  console.log("AppWorkspace");
}

// AppHeader: la targhetta dell'agente
{
  const p = "web/src/core/layout/AppHeader.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `              <span className="shrink-0 rounded-pill bg-accent-soft px-2 py-0.5 text-micro font-medium text-accent">\n                {agentBadge}\n              </span>`,
    `              <Chip size="sm" tone="accent">\n                {agentBadge}\n              </Chip>`,
  );
  if (!s.includes('tone="accent"')) throw new Error("badge agente non sostituito");
  if (!s.includes('from "@/core/ui"')) {
    s = s.replace(`import { t } from "@/core/i18n/strings.it";`, `import { t } from "@/core/i18n/strings.it";\nimport { Chip } from "@/core/ui";`);
  } else {
    s = s.replace(/\{([^}]*)\} from "@\/core\/ui";/, "{ Chip, $1 } from \"@/core/ui\";");
  }
  fs.writeFileSync(p, s);
  console.log("AppHeader");
}
