import fs from "node:fs";

// Righe cliccabili rimaste: bersaglio comodo col dito (sono tutte full-width)
const mosse = [
  ["web/src/core/chat/StreamSteps.tsx", `className="flex w-full items-center gap-2 px-3 py-2 text-left text-meta text-secondary"`, `className="tap-target flex w-full items-center gap-2 px-3 py-2 text-left text-meta text-secondary"`],
  ["web/src/core/chat/StreamSteps.tsx", `className="w-full rounded-control px-2 py-1 text-left text-micro text-muted"`, `className="tap-target w-full rounded-control px-2 py-1 text-left text-micro text-muted"`],
  ["plugins/fitness/web/components/LiveWorkoutView.tsx", `className="flex w-full items-center justify-between px-4 py-3 text-left text-meta font-medium`, `className="tap-target flex w-full items-center justify-between px-4 py-3 text-left text-meta font-medium`],
  ["plugins/fitness/web/components/LiveWorkoutView.tsx", `className="flex w-full items-center justify-between gap-2 text-left transition-colors hover`, `className="tap-target flex w-full items-center justify-between gap-2 text-left transition-colors hover`],
  ["plugins/fitness/web/components/MetricsView.tsx", `className="flex w-full items-start justify-between gap-2 text-left`, `className="tap-target flex w-full items-start justify-between gap-2 text-left`],
];
for (const [f, da, a] of mosse) {
  let s = fs.readFileSync(f, "utf8");
  if (!s.includes(da)) {
    console.log("SALTATO:", f, "→", da.slice(0, 50));
    continue;
  }
  s = s.split(da).join(a);
  fs.writeFileSync(f, s);
}
console.log("tap-target sulle righe cliccabili");
