import fs from "node:fs";

const i18n = "web/src/core/i18n/strings.it.ts";
let s = fs.readFileSync(i18n, "utf8");
if (!s.includes("repairPrompt")) {
  s = s.replace(
    `    followUpLabel: "Puoi chiedermi",`,
    `    followUpLabel: "Puoi chiedermi",
    pinDone: "Fissato negli artefatti",
    pinFailed: "Non sono riuscito a fissarlo",
    /**
     * Il turno che chiede al modello di correggersi. Il nome della skill è \`widget\`: quando si
     * chiamava \`openui\` questa frase puntava a un'altra skill, quella di documentazione della
     * libreria, installata a livello utente.
     */
    repairPrompt:
      "Il blocco openui-lang non è valido: {error}. Leggi la skill \\\`widget\\\` e riscrivilo.",`,
  );
  fs.writeFileSync(i18n, s);
  console.log("strings: repair + pin");
}

const p = "web/src/core/chat/ChatWorkspace.tsx";
let c = fs.readFileSync(p, "utf8");
c = c.replace(`        showToast("Fissato negli artefatti");`, `        showToast(t("widget.pinDone"));`);
c = c.replace(
  `        showToast(e instanceof Error ? e.message : "Non sono riuscito a fissarlo", "error");`,
  `        showToast(e instanceof Error ? e.message : t("widget.pinFailed"), "error");`,
);
c = c.replace(
  '        `Il blocco openui-lang non è valido: ${error}. Leggi la skill \\`openui\\` e riscrivilo.`,',
  '        t("widget.repairPrompt", { error }),',
);
fs.writeFileSync(p, c);
console.log("ChatWorkspace: stringhe + nome della skill");
