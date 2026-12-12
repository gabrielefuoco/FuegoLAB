import fs from "node:fs";

// ResponsiveSheet: passa all'hook, togliendo le ~40 righe copiate
{
  const p = "web/src/core/ui/ResponsiveSheet.tsx";
  let s = fs.readFileSync(p, "utf8");
  const inizio = s.indexOf("const FOCUSABLE =");
  const fine = s.indexOf("export interface ResponsiveSheetProps");
  s = s.slice(0, inizio) + s.slice(fine);
  s = s.replace(
    /  const pannelloRef = useRef<HTMLDivElement \| null>\(null\);\n[\s\S]*?\}, \[open, onClose\]\);/,
    "  const pannelloRef = useFocusTrap<HTMLDivElement>(open, onClose);",
  );
  s = s.replace(
    `import { useEffect, useRef, type ReactNode } from "react";`,
    `import type { ReactNode } from "react";`,
  );
  s = s.replace(
    `import { IconButton } from "./IconButton";`,
    `import { IconButton } from "./IconButton";\nimport { useFocusTrap } from "./useFocusTrap";`,
  );
  fs.writeFileSync(p, s);
  console.log("ResponsiveSheet → hook");
}

// HistoryDrawer: la stessa cosa, dove mancava del tutto
{
  const p = "web/src/core/chat/HistoryDrawer.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `    <div
      className="fixed inset-0 z-50 flex bg-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("chat.historyDialogAria")}
    >`,
    `    <div
      className="fixed inset-0 z-50 flex bg-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("chat.historyDialogAria")}
    >`,
  );
  s = s.replace(
    `      <aside
        className="flex h-full w-80 max-w-[85vw] flex-col rounded-r-panel bg-surface shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)]"`,
    `      <aside
        ref={pannelloRef}
        tabIndex={-1}
        aria-label={t("chat.historyDialogAria")}
        className="flex h-full w-80 max-w-[85vw] flex-col rounded-r-panel bg-surface shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)] focus:outline-none"`,
  );
  fs.writeFileSync(p, s);
  console.log("HistoryDrawer: contenitore pronto");
}
