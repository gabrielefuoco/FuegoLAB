---
id: 226
title: "Grilling Fitness v2: destinazione, confini, pannelli, chat-first, Allenamento"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: M18
created: 2026-12-23
closed: 2026-12-23
---

## Question

Il plugin Fitness è rimasto alla prima bozza: un pannello solo per due agenti (4 tab, e dentro Dieta
altre 4), il Nutrizionista con i form di scrittura nel pannello, mai usato con dati veri. Prima di
toccare codice: cos'è l'app, cosa fanno i due agenti, che confini hanno, che cosa vede l'utente in
ciascun pannello, come si registra una serie, che succede se si dimentica la sessione.

## Resolution

Grilling del 22–23 dicembre 2026 (`grilling`), prototipo iterato in `.scratch/proto/fitness-v2.html`
(227).

**Destinazione e agenti**
1. L'app è **prima un consulente, poi uno strumento quotidiano**; la consulenza resta sempre aperta.
2. I due agenti sono **una squadra su un obiettivo**: scrittura isolata, lettura incrociata (come
   oggi); il **corpo** (profilo, check-in) è terreno comune.
3. **Pannello per agente** (regola del ticket 195): **Palestra (Coach)** → `Allenamento · Storico ·
   Metriche · Corpo`; **Nutrizione (Nutrizionista)** → `Oggi · Piano · Ricette · Corpo`. `Alimenti`
   non è più una tab (l'agente cerca con `diet_search_foods`). `Corpo` è una **vista condivisa**
   (una sola componente) nei due pannelli.

**Nutrizionista — chat-first**
4. Tutte le scritture passano dalla chat: pasti, peso/check-in, profilo, piano. Il pannello **legge
   e basta**; le azioni sono **chip che aprono la chat con la frase pronta** («Ho mangiato…», «Peso
   di oggi», «Ho sgarato», «Cosa ceno?»; in Corpo «Aggiorna il profilo», «Check-in di oggi»). Via
   «Aggiungi pasto», il foglio di ricerca, i cestini, i fogli di modifica profilo e check-in. Anche
   il foglio ricetta è in lettura («Chiedi di registrarla»).

**Consulenza e moduli (Core)**
5. L'onboarding resta **in chat**, fatto di domande dell'agente e **moduli** compilabili come HITL:
   un meccanismo **generico del Core** (per tutti gli agenti e le app) in cui l'agente produce un
   modulo **OpenUI** (slider, selettori +/−, dropdown, chip, testo), l'utente lo compila e conferma,
   e i valori tornano all'agente come `{id: valore}`. Gli esempi validati stanno in una **skill
   `moduli`** del Core.

**Skill, prompt, dati, catalogo, artefatti**
6. **Più skill per agente** (es. `palestra`/`progressione` per il Coach, `nutrizione`/`ricette` per
   il Nutrizionista) + `moduli` del Core. Separazione per nome/descrizione/prompt (il loader vede
   tutte le skill del workspace: non è un recinto tecnico).
7. **Prompt corti** (~12–15 righe): ruolo e tono, perimetro, 5–6 regole inviolabili; il metodo nelle
   skill.
8. I dati **restano dell'istanza** (`instance_id`): «Palestra» è personale, limite dichiarato in
   `docs/spec/03-fitness.md`.
9. **Catalogo alimenti**: **CREA eTCA 2019 automatico** alla prima apertura (900 voci italiane),
   **USDA base 126** come riserva se la rete manca, **OpenFoodFacts sul barcode** con controllo di
   coerenza e cache in `foods`, **custom** per istanza, attribuzione CREA/OFF in UI.
10. **Artefatti** solo su richiesta (ciò che il pannello non sa mostrare: programma 4 settimane,
    report del mese, guida esercizi).

**Allenamento (grilling del 23 dicembre)**
11. **Banco di lavoro**: apre su oggi — sessione in corso o quella di oggi con «Avvia»; sotto
    «Prossime» e «Schede» (una riga → foglio con A/B/C).
12. In sessione al centro **l'esercizio corrente, grande**; gli altri in una riga di voci navigabili
    (tocco → apre). Niente «Diario».
13. **Serie in un tap**: prescrizione precompilata dal motore (`95 kg × 8 @ 8`), «Serie fatta»
    registra; tocco sul numero → stepper per correggere. **RPE a 0,5** con stepper, non a chip.
14. **Recupero**: timer automatico dopo «Serie fatta», barra sticky in fondo (`Recupero 01:12 ·
    Salta`), **durata per esercizio** nella scheda (default 90 s).
15. **Fine sessione**: foglio con riepilogo (durata, serie, volume), **RPE di sessione a 0,5**, nota
    facoltativa; si propone da solo dopo l'ultima serie prevista.
16. **Sessione dimenticata**: dopo **4 ore** si chiude in automatico (battito del plugin ogni 5 min;
    `endedAt` = ultima serie; nota «chiusa in automatico»). Il plugin manda un **evento all'agente**
    (servizio del Core); il Coach **stima** durata e RPE dalle sedute simili, **scrive diretto**
    (nota «stimato») e lo dice con **solo una notifica** in inbox (nessun messaggio in chat; il link
    porta alla chat per correggere: «per me era 9» → l'agente corregge). In Storico: chip «chiusa in
    automatico» e `RPE (stimato)`.
17. **Aggiungere un esercizio** a sessione iniziata: solo **in chat** con il Coach.
18. «Interrompi» = annulla la sessione con conferma (le serie registrate si perdono).
