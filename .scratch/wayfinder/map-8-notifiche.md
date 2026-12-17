# Mappa 8 — Notifiche: avvisi con memoria, e la presenza che li zittisce

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `189`–`194`

Nasce dal grilling del 2026-12-16 (con `domain-modeling` → `CONTEXT.md`). Non è un'app: è una
capacità del Core che le app già costruite (Viaggetto, Briefing) e le prossime chiedono.

## Destination

FuegoLAB ha le **notifiche**: un avviso per persona, con memoria (letto/non letto), generato da un
fatto che la riguarda — una **menzione** in chat, un **artefatto** salvato dall'agente, una **proposta
HITL** dell'agente, l'**aggiunta o rimozione da un'istanza**. Si vedono nell'**inbox del launcher**
(solo il giorno corrente), in un **pallino** nel rail/chat e come **Web Push**; non si generano per
ciò che la persona **sta guardando** in quel momento (battito di **presenza** del client); si
possono spegnere **per tipo**.

## Notes

- **Core ↔ plugin**: le notifiche sono un **servizio del Core** che nessun plugin possiede; i plugin
  (e le altre parti del Core) lo chiamano con `notify()`. Le quattro sorgenti sono punti di
  chiamata, non codice di dominio.
- **Com'è oggi**: l'inbox (`GET /api/inbox`, ticket 168) è una **vista derivata** con due sezioni
  lette al volo — azioni HITL in attesa e ultimi run di routine — filtrate per `userId`, senza
  letto/non letto. Le due sezioni restano; le notifiche sono una cosa in più, con memoria.
- **Le sorgenti vengono dalle altre mappe**: la menzione (ticket 173), l'artefatto salvato (ticket
  182), la proposta HITL (ticket 174), l'aggiunta/rimozione (ticket 172). Qui si accendono.
- **Presuppone le istanze** (ticket 170): una notifica ha destinatario e istanza; i destinatari
  sono i membri (o il menzionato).
- **Skill da consultare**: `domain-modeling` (glossario).

## Decisions so far

Dal grilling del 2026-12-16:

- [Notifiche nel Core](tickets/189-notifiche-core.md) — **chiuso il 2026-12-17** (`41b3047`):
  tabella `notifications` (destinatario, istanza, tipo, titolo, collegamento, autore, data,
  letto/non letto), helper `notify()`, rotte, preferenze per tipo, potatura.
- [La presenza](tickets/190-presenza-battito.md) — **chiuso il 2026-12-17** (`65504cc`): battito del
  client quando la vista è in primo piano; con presenza su una cosa, la notifica su quella cosa non
  si genera.
- [Le quattro sorgenti](tickets/191-sorgenti-notifiche.md) — **chiuso il 2026-12-17** (`e67bc57`):
  menzione, artefatto salvato, proposta HITL dell'agente, aggiunta/rimozione da un'istanza.
- [Inbox e pallini](tickets/192-inbox-notifiche-pallini.md) — **chiuso il 2026-12-17** (`8199fbb`):
  popup a schermo intero dal launcher (solo oggi), letta al click, «segna tutte», pallini nel
  rail/chat, interruttori per tipo.
- [Web Push](tickets/193-web-push.md) — **chiuso il 2026-12-17** (`f830651`): abbonamenti, service
  worker, invio solo se non stai guardando, stessi eventi dell'inbox.
- [Notifiche end-to-end e documentazione](tickets/194-notifiche-e2e-docs.md) — **chiuso il
  2026-12-17** (`1e49ea66`): lo scenario con due persone e i docs.
- [Launcher senza inbox e popup delle notifiche](tickets/211-launcher-senza-inbox-popup-notifiche.md)
  — **chiuso il 2026-12-17** (`8199fbb`): via «Azioni in attesa» e «Routine» dal launcher: le
  routine nelle impostazioni, le notifiche (HITL comprese) in un pulsante che apre un popup a
  schermo intero. (decisione dell'utente,
  2026-12-16)

Risolte nel grilling delle nebbie (2026-12-16):

- **Il pallino porta un numero** (le non lette) nel rail sull'app/istanza e sulla chat; in inbox le
  notifiche restano **righe singole** → 192.
- **Bersaglio sparito**: la notifica resta com'è finché è di oggi; il click dice «non c'è più» e non
  rompe nulla → 192.
- **La presenza sta in memoria del server**, con TTL corto (30–60s): **vince l'ultimo battito** → 190.
- **Membro rimosso**: le sue notifiche di quell'istanza non si vedono più (filtro per appartenenza,
  già in 189).

Decisioni prese senza ticket, sempre nel grilling del 2026-12-16:

- **Le notifiche hanno memoria** (tabella, letto/non letto), non sono viste derivate come l'inbox
  di oggi.
- **Eventi in v1**: menzione in una chat · artefatto salvato dall'agente · proposta HITL
  dell'agente · aggiunto/rimosso da un'istanza. **Fuori** «proposta HITL decisa da un altro
  membro».
- **Dove si vede**: inbox del launcher + pallino nel rail/chat + Web Push (niente email).
- **Letta** al click (porta al collegamento); più «segna tutte come lette».
- **Presenza** = battito del client quando la finestra è in primo piano (app, istanza, chat,
  artefatto); senza battito (telefono in tasca, tab in background) si notifica. Un meccanismo solo
  per tutti i tipi.
- **Preferenze per tipo** (i quattro interruttori nelle impostazioni).
- **L'inbox tiene solo il giorno**: all'apertura si elimina tutto ciò che non è di oggi, letto o no.
- **Web Push**: gli stessi eventi dell'inbox, con le stesse preferenze, solo se non stai guardando.

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **I dettagli del Web Push**: chiavi VAPID in `.env`, sottoscrizioni per dispositivo, limiti iOS
  per le PWA installate.

## Out of scope

- **Email** e notifiche di sistema fuori dal Web Push.
- **«Proposta HITL decisa da un altro membro»** come notifica (resta non notificato in v1).
- **Storico oltre il giorno**: l'inbox non conserva le notifiche dei giorni passati.
- **Digest e riepiloghi** («hai 5 notifiche di ieri»).
- **Un centro notifiche dentro ogni app**: l'inbox è del launcher.
