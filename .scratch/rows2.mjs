import fs from "node:fs";
const p = "web/src/core/chat/ChatWorkspace.tsx";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `import {
  Button,
  CopyButton,
  IconButton,
  ResponsiveSheet,
  useToast,
} from "@/core/ui";`,
  `import {
  Button,
  CopyButton,
  IconButton,
  ListRow,
  ResponsiveSheet,
  useToast,
} from "@/core/ui";`,
);
fs.writeFileSync(p, s);
console.log("import ListRow");
