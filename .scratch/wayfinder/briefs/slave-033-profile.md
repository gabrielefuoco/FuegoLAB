Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Un utente nuovo, dal solo telefono e solo via chat, arriva ad avere un **profilo fitness completo** e un
**catalogo esercizi** usabile: da lì il Nutrizionista può calcolare un TDEE e il Coach può mostrare gli
esercizi per gruppo muscolare. Chiude il ticket `033` in
`.scratch/wayfinder/tickets/033-profilo-fitness-e-catalogo.md`.

PERIMETRO — lavori in parallelo con un altro agente
Tuo: `server/src/apps/fitness/fitnessService.ts` (nuovo), `server/src/apps/fitness/seed/exercisesCatalog.ts`
(nuovo), le aggiunte ai **tool** dei due agenti e al **prompt** del Nutrizionista, e `shared/src/fitness.ts`
(solo aggiunte additive: DTO del profilo).
Non toccare `cli/**` (un altro agente ci sta lavorando **ora**), `core/*`, `apps/books/*`,
`gymEngine.ts`/`dietEngine.ts`.
**Non eseguire `bun run db:generate`**: le tabelle `fitness_profiles`, `body_checkins` ed `exercises`
esistono già (migration `0001`, `0002`, `0003`). Il catalogo è un **seed**, non uno schema nuovo.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/033-profilo-fitness-e-catalogo.md`.
2. `docs/spec/03-fitness.md` — schema `fitness_profiles`/`body_checkins`, e l'**Addendum** in fondo
   (formula NEAT, regola ACWR: sono già decise e testate).
3. `docs/research/fitness-engines-report.md` — **cosa chiede `estimateTDEE` come input**: il profilo deve
   fornire esattamente quei campi, altrimenti il motore non ha i numeri.
4. `docs/research/fitness-service-report.md` — i 16 tool esistenti e come sono costruiti (seguine lo stile).
5. `docs/source/transcript.txt:7046-7865` — la UX dell'onboarding raccontata a parole.

LAVORO
1. **`fitnessService.ts`** (TypeScript puro, `userId` primo argomento):
   - `getProfile(userId)` / `upsertProfile(userId, patch)` con **validazione dei range** (peso 30–300 kg,
     altezza 120–230 cm, BF 3–60%, passi 0–50000, allenamenti 0–14/settimana) e messaggi che dicono quale
     campo è fuori range;
   - `estimateProfileTdee(profile)` che chiama il motore: **il TDEE lo calcola il motore**, e viene salvato
     in `fitness_profiles.estimatedTdeeKcal`;
   - `profileCompleteness(profile)` che dice **quali campi mancano** — serve all'agente per chiedere il
     prossimo dato e non un questionario.
2. **Tool nuovi** (HITL, che è il modo deciso per scrivere):
   - `diet_propose_profile_setup` per il Nutrizionista: propone la creazione/aggiornamento del profilo con
     una card, un campo alla volta se l'utente non sa, e accetta «non lo so» per la BF (in quel caso il
     motore usa il fallback Mifflin invece di Katch-McArdle).
   - `gym_propose_profile_setup` solo se serve al Coach (es. peso per i carichi): valuta e, se non serve,
     **non** aggiungerlo — documenta la scelta.
   Aggiungi l'`actionType` corrispondente (`fitness.profile_upsert`) e il suo handler.
3. **Prompt del Nutrizionista**: aggiungi l'onboarding come **primo passo** quando `profileCompleteness`
   dice che manca qualcosa. Regole: una domanda per volta, mai un form, e mai inventare BF o TDEE.
4. **Catalogo esercizi**: seed `exercisesCatalog.ts` con **40–60 esercizi comuni** — per ognuno `name`,
   `primaryMuscle` (i 9 gruppi usati dal motore), `secondaryMusclesJson`, `equipment`, rep range di
   default, `defaultRepTarget`, `defaultTargetRpe`, `loadIncrementKg` (2.5 bilanciere, 2 manubri, 1.25
   microcarico) e una variante `Standard` con `leverageFactor: 1.0`.
   Script `seed:exercises` **idempotente** per utente (al primo accesso, o eseguito a mano), e un modo per
   aggiungere esercizi propri senza duplicare il catalogo.
5. Se un utente non ha profilo, i tool che ne hanno bisogno devono rispondere con un messaggio chiaro
   («manca il profilo: peso/altezza/BF…») invece di dividere per zero.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → i 114 esistenti verdi, più i nuovi.
- test: profilo incompleto → `estimateTDEE` non lancia ma restituisce un esito tipizzato (o il service
  risponde «dati insufficienti»); profilo completo su un caso noto → **2952 kcal** (lo stesso caso del
  report dei motori: 90 kg, 19% BF, 8000 passi, sedentario, 4×75 min).
- test: valori fuori range → errore che nomina il campo.
- test: `seed:exercises` rilanciato due volte non duplica.
- test: i 9 gruppi muscolari del catalogo coprono quelli che il motore conosce (nessun gruppo vuoto).
- test: il tool HITL crea una pending e non scrive; confermandola il profilo esiste e il TDEE è valorizzato.

OUTPUT
`docs/research/profile-report.md` (max ~60 righe): firme del service, i due tool aggiunti (o la scelta di
non aggiungerne uno), composizione del catalogo (quanti esercizi per gruppo), esiti dei test, e cosa deve
mostrare la UI (ticket 030).
Ultima riga: `REPORT: profile — <una riga con l'esito>`, poi stampa solo quella.
