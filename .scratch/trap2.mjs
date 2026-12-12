import fs from "node:fs";
const p = "web/src/core/chat/HistoryDrawer.tsx";
let s = fs.readFileSync(p, "utf8");

// l'hook si aggancia al pannello: Escape chiude il drawer (come la sheet)
s = s.replace(
  `  const [busyChatId, setBusyChatId] = useState<string | null>(null);`,
  `  const [busyChatId, setBusyChatId] = useState<string | null>(null);

  /**
   * Il drawer è un overlay con \`aria-modal\`: senza trap il \`Tab\` usciva nella chat dietro,
   * che per la tastiera era ancora raggiungibile mentre lo schermo la copriva. La logica è la
   * stessa della sheet, quindi sta in un hook solo (`core/ui/useFocusTrap`).
   */
  const pannelloRef = useFocusTrap<HTMLElement>(true, onClose);`,
);
s = s.replace(
  `import { cn, IconButton, SegmentedControl } from "@/core/ui";`,
  `import { cn, IconButton, SegmentedControl, useFocusTrap } from "@/core/ui";`,
);
fs.writeFileSync(p, s);
console.log("hook agganciato");
