import fs from "node:fs";

/** (file, vecchio, nuovo) — un raggio per caso, non una sed global. */
const mosse = [
  // Avvisi e riquadri d'errore: superficie piccola dentro un contenuto → `control`.
  ["web/src/core/auth/LoginPage.tsx", "rounded-lg border border-danger", "rounded-control border border-danger"],
  ["web/src/core/chat/ChatWorkspace.tsx", "rounded-lg border border-subtle", "rounded-control border border-subtle"],
  ["web/src/core/chat/ChatWorkspace.tsx", "rounded-lg border border-danger", "rounded-control border border-danger"],
  ["web/src/core/chat/HistoryDrawer.tsx", "rounded-md border border-strong", "rounded-control border border-strong"],
  ["web/src/core/hitl/HitlCarousel.tsx", "mt-2 rounded-md border border-danger", "mt-2 rounded-control border border-danger"],
  ["web/src/core/hitl/HitlCarousel.tsx", "rounded-lg border border-danger", "rounded-control border border-danger"],
  // La lista delle voci della ricevuta è un contenitore → `card`.
  ["web/src/core/hitl/HitlCarousel.tsx", "divide-y divide-subtle rounded-lg border", "divide-y divide-subtle rounded-card border"],
  // La card HITL è una superficie: il token `panel`, non un primitivo.
  ["web/src/core/hitl/HitlCarousel.tsx", "overflow-hidden rounded-2xl border", "overflow-hidden rounded-panel border"],
  ["web/src/core/workspace/WorkspaceSkillsSheet.tsx", "rounded-2xl bg-elevated", "rounded-card bg-elevated"],
  ["web/src/core/workspace/WorkspaceSkillsSheet.tsx", "resize-y rou", "resize-y rou"],
];

for (const [file, da, a] of mosse) {
  let s = fs.readFileSync(file, "utf8");
  if (!s.includes(da)) {
    console.log("SALTATO (non trovato):", file, "→", da);
    continue;
  }
  s = s.split(da).join(a);
  fs.writeFileSync(file, s);
}
console.log("raggi sistemati");
