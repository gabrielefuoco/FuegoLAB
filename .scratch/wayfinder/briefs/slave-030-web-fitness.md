Sei un ingegnere frontend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
L'app Fitness esiste e ha la sua shell a 5 slot, riusando chat e HITL del Core senza riscriverli. Chiude il
ticket `030` in `.scratch/wayfinder/tickets/030-web-fitness.md`. È l'ultimo ticket di M2.

PERIMETRO
Tuo: `web/src/apps/fitness/**` e la riga di registrazione in `web/src/apps/registry.ts`.
**Il Core è finito e testato (79 dei 127 test): non modificarlo.** Se ti manca qualcosa, risolvilo dentro
l'app o segnalalo nel report. Non toccare `server/**`, `shared/**`, `web/src/apps/books/**`.

LA PUNTUALE DI RIFERIMENTO ESISTE GIÀ
`web/src/apps/books/` è l'app gemella, completa e verificata: manifest, shell mobile/desktop, renderer HITL
con foglio, vista di dominio, dettaglio. **Leggila e segui quella struttura.** Non inventare un'architettura
diversa per Fitness.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/030-web-fitness.md`.
2. `docs/spec/03-fitness.md` — sezione *UX* (i 5 slot, il flusso 2-tap) e l'**Addendum**.
3. `docs/research/fitness-service-report.md` — **le route REST e i 6 `actionType` reali**. Contiene anche
   cosa la UI deve fornire.
4. `docs/research/profile-report.md` — come funziona l'onboarding del profilo (cosa mostrare se manca).
5. `shared/src/fitness.ts` — i DTO. Usali, non ridefinirli.
6. `docs/research/web-core-report.md` — il contratto di `ChatWorkspace`/`HitlCarousel`.

LAVORO
1. `manifest.ts`: `id: "fitness"`, nome «Fitness», `basePath: "/fitness"`, accento di default (proponi
   `green`), `RootComponent` lazy, e **due agenti**: `gym-coach` («Coach») e `dietitian` («Nutrizionista»)
   con `badgeLabel` distinti — è la prima app multi-agente, quindi il `+` della chat deve aprire il picker
   (il Core lo fa già quando `agents.length > 1`).
2. `FitnessApp.tsx`: shell con **5 slot**: `Chat · Dieta · [▶ Play] · Storico · Metriche`. Il bottone
   centrale, accentato, riapre il workout attivo o la home rapida (nuovo / copia precedente / avvia
   programmato) e deve avere un'uscita per gli avvii per sbaglio («Annulla» senza sporcare lo storico).
   Su desktop: split view come Libri.
3. `LiveWorkoutView`: il flusso **2 tap** — griglia dei 9 gruppi muscolari → lista esercizi di quel gruppo
   (con pillola variante se ce ne sono più di una) → l'esercizio entra con il **peso suggerito
   precompilato** dal motore e una micro-riga discreta con il motivo (`reasons`). Ogni serie usa lo
   `Stepper` del Core per kg / reps / RPE (passo 0.5), e dopo la conferma mostra il carico suggerito per la
   serie successiva.
4. `DietDashboardView`: target del giorno (training/rest), piano settimanale, ricette salvate, spunta rapida
   dei pasti, check-in peso/BF. Se il profilo è incompleto, mostra **cosa manca** e un invito a completarlo
   in chat (non un form che duplica l'onboarding).
5. `MetricsView`: progressione e1RM, tabella 1–10 RM per variante, badge di stallo per esercizio e gruppo,
   ACWR per gruppo con l'etichetta `insufficient_data` quando i dati non bastano (il motore la restituisce).
6. `WorkoutHistoryView`: lista piatta dei workout passati, clonabili, e le sessioni programmate.
7. Renderer HITL in `hitl/`: uno per ciascuno dei 6 `actionType` reali (`gym.template`,
   `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`, `diet.daily_log`, `fitness.profile_upsert`).
   Ognuno con `getHeader`, `CardBody` e `ReceiptRow`. Il corpo deve essere **modificabile inline** come in
   Libri: grammi, macro, serie, reps, carico, data.
8. Registra il manifest in `web/src/apps/registry.ts`.

VINCOLI VISIVI
Niente ombre, niente vetro, niente card annidate: righe con hairline, l'unico bordo chiuso è la card HITL.
Accenti dal tema. Le liste di esercizi e i bottoni devono essere «flat» e leggibili con una mano sola.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → **i 127 esistenti restano verdi**; `bun --cwd web run build` → ok.
- test unitari per la logica pura che scrivi (filtri per gruppo muscolare, raggruppamento dei set per
  esercizio, formattazione del carico, etichette ACWR/stallo). Niente test di rendering.
- **Prova nel browser** (Playwright, come nei ticket 028/029): apri `/fitness`, verifica che il Launcher
  mostri due app, che il picker agente si apra col `+`, che una card HITL si confermi, e che il flusso
  2-tap aggiunga un esercizio con il peso precompilato. Documenta i passaggi con quello che hai visto.
- Non usare `as any` per far tacere i tipi di `shared/`.

OUTPUT
`docs/research/web-fitness-report.md` (max ~70 righe): albero dei file, i 6 renderer come sono fatti, la
trascrizione della prova nel browser, esito dei test, e cosa **non** è stato possibile verificare (es. dati
reali di un utente con storico).
Ultima riga: `REPORT: web-fitness — <una riga con l'esito>`, poi stampa solo quella.
