---
id: 231
title: "Fitness: Nutrizionista chat-first — il pannello legge, la chat scrive"
label: wayfinder:task
status: open
assignee: null
blocked_by: [230]
milestone: M18
created: 2026-12-23
closed: null
---

## Question

Il Nutrizionista deve essere **chat-first**: nel pannello niente form di scrittura. Via «Aggiungi
pasto» e il foglio di ricerca alimenti, via i cestini sui pasti, via i fogli di modifica profilo e
check-in, via la tab Alimenti (già uscita con 230). Il pannello legge (Oggi, Piano, Ricette, Corpo); le azioni sono chip
che aprono la chat con la frase pronta; le scritture sono card HITL in chat (Registra pasto,
check-in, profilo, piano).

## Material

- `plugins/fitness/web/components/DietDashboardView.tsx` (1217 righe: Oggi/Piano/Ricette/Alimenti),
  `fitnessApi.ts`, `plugins/fitness/server/tools/{dietTools.ts,index.ts}`, `prompts.ts`,
  `hitlHandlers.ts`, `routes/diet.ts`, `routes/profile.ts`.
- Draft verso la chat: `AppWorkspace` `pendingDraft` / `openChatDraft` (come già fa
  `FitnessApp.openChatDraft`); `filters`/sheet esistenti in `web/src/core/ui`.
- Prototipo:`.scratch/proto/fitness-v2.html` (Nutrizionista, v2–v5).

## Acceptance / Done when

1. **Oggi** (lettura): kicker + giorno, chip «Giorno di allenamento / Riposo», nome piano, macro bar
   (kcal + P/C/G), «Restano X kcal e Y g di proteine», striscia peso/trend/sgarri, «Pasti di oggi»
   (senza cestino, con ora), «In programma». In fondo `Chiedi in chat` con le chip: «Ho mangiato…»,
   «Peso di oggi», «Ho sgarato», «Cosa ceno?» → aprono la chat del Nutrizionista con la frase
   pronta.
2. **Piano**: in lettura (target giornalieri, sgarri, settimana tipo) + «Modifica in chat».
   **Ricette**: in lettura; il foglio ricetta ha «Chiedi di registrarla» (niente «Registra oggi»).
   **Corpo**: in lettura (profilo, check-in) con chip «Aggiorna il profilo», «Check-in di oggi».
3. **Rimosso**: sheet «Registra pasto» con ricerca e grammi, sheet profilo, sheet check-in, tab
   Alimenti (già uscita con 230); le rotte e le funzioni di `fitnessApi.ts` non più usate dalla UI si eliminano (se
   servono alla CLI, restano e si annota).
4. **Card HITL in chat**: `diet_propose_daily_log` produce una card «Registra pasto» leggibile
   (pasto, aderenza, riga riepilogo nome + grammi, `X kcal · P · C · G`); nuovo tool
   **`diet_propose_checkin`** (peso, BF, energia, girovita, note) → card «Check-in corpo» che scrive
   `body_checkins` e aggiorna il peso del profilo (il handler c'è già per creare un check-in:
   verificare `hitlHandlers.ts`).
5. Test: UI (nessun form di scrittura nel pannello; le chip producono il draft giusto); server
   (card pasto e card check-in, conferma → riga scritta); tool nel `toolNames` del dietitian.
6. `bun run ui:check`, `bun run typecheck`, `bun test`, `bun run build:web` verdi; 390 e 1440.

## Risks

- Il questionario profilo e il check-in come **modulo** dipendono da 228 (moduli) e 236; qui basta la
  card HITL e la chat.
- Non lasciare rotte orfane: decidere per ognuna (UI o CLI) e scriverlo.
- Il prompt del Nutrizionista oggi dice «MAI un form o una lista di domande insieme»: dal 236 cambia
  — qui solo il minimo per le card di pasto/check-in.
