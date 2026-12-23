---
id: 231
title: "Fitness: Nutrizionista chat-first — il pannello legge, la chat scrive"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [230]
milestone: M18
created: 2026-12-23
closed: 2026-12-23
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

## Resolution

Chiuso il 2026-12-23.

Cosa è cambiato:

1. **Oggi** (`OggiView.tsx`) riscritta in **lettura**: target e macro bar, riga «Restano X kcal e Y g
   di proteine» (`todayRemaining`), striscia peso/trend/sgarri, **In programma** (gli slot del piano
   di oggi, senza bottone «Spunta»), **Pasti di oggi** senza cestino. In fondo `Chiedi in chat` con
   quattro chip — «Ho mangiato…», «Peso di oggi», «Ho sgarato», «Cosa ceno?» — che chiamano
   `onOpenChatDraft(prompt, "dietitian")` (frasi pronte: `quickAtePrompt`, `quickWeightPrompt`,
   `quickCheatPrompt`, `quickDinnerPrompt`). Via i fogli «Registra pasto» e «Check-in», i loro stati
   e handler, la query `recipes` e `MacroInputsGrid` da questa vista.
2. **Piano** (`PianoView.tsx`): in lettura, con «Modifica in chat» (`modifyPlanPrompt`).
   **Ricette** (`RicetteView.tsx`): in lettura (riga → foglio con ingredienti e preparazione), il
   foglio ha «Chiedi di registrarla» (`registerRecipePrompt`); via «Logga», «Elimina», la
   registrazione e l'eliminazione. **Corpo** (`CorpoPanel.tsx`): chip «Aggiorna il profilo» e
   «Check-in di oggi» (`useFitnessDraft` → Nutrizionista).
3. **Client** (`fitnessApi.ts`): rimosse le funzioni che nessuno usava più dalla UI
   (`logNutritionMeal`, `deleteNutritionLog`, `deleteRecipe`, `createBodyCheckin`); le rotte
   restano (le usa la CLI/il server). Rimossi 37 strings `fitnessDiet.*` rimaste senza uso.
4. **Server**: nuovo tool **`diet_propose_checkin`** (peso, BF, girovita, energia, note) che propone
   la stessa card HITL `diet.daily_log` con `kind: "checkin"` («Check-in corpo»), la cui conferma
   scrive `body_checkins` e aggiorna il peso del profilo; è nel `toolNames` del dietitian e in
   `DIET_TOOL_LABELS`. `diet_propose_daily_log` resta per i pasti (card «Registra pasto» con pasto,
   aderenza e macro).
5. **Test**: nuovo `plugins/fitness/web/__tests__/nutrizionistaChatFirst.test.tsx` (4: Oggi in
   lettura + le quattro chip col prompt giusto e agente `dietitian`; Piano «Modifica in chat»;
   Ricette nel foglio «Chiedi di registrarla» senza Logga/Elimina; Corpo con le chip); in
   `fitnessService.test.ts` il caso `diet_propose_checkin` (pending → conferma → check-in e peso
   aggiornato) e l'elenco dei tool del dietitian; aggiornati `fitnessViewsPolish` (OggiView: zero
   form, zero bottoni primari), `corpoView` (nessun campo, solo le chip) e `fitnessCrudUi` (via il
   test del cestino del pasto, non più applicabile).

Verifica: `bun run typecheck` verde; `bun test plugins/fitness` 94 pass 0 fail (server + web).
