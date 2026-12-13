import fs from "node:fs";
const p = "server/src/core/core.ts";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `<<<<<<< ours
import { GROUP_KILL_GRACE_MS } from "@fuegolab/shared/process";
import { EMPTY_TURN_PROCESSES_REPORT, type TurnProcessesReport } from "./process/turnProcesses";
=======
import { withWaitTools } from "./waits/tools";
>>>>>>> theirs`,
  `import { GROUP_KILL_GRACE_MS } from "@fuegolab/shared/process";
import { EMPTY_TURN_PROCESSES_REPORT, type TurnProcessesReport } from "./process/turnProcesses";
import { withWaitTools } from "./waits/tools";`,
);
fs.writeFileSync(p, s);
console.log("import sommati");
