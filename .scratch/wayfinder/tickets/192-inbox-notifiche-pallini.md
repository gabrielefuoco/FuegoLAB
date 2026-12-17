---
id: 192
title: "Inbox del launcher con le notifiche di oggi, letta al click, «segna tutte», pallini e interruttori per tipo"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [189, 175]
milestone: M10
created: 2026-12-16
closed: 2026-12-17
---

## Question

Dove si vedono le notifiche, lato web (grilling del 2026-12-16, mappa 8): **inbox del launcher** e
**pallino** nel rail/chat; il Web Push è 193.

- **Dove**: il pulsante delle notifiche nel launcher (con il numero delle non lette) apre il
  **popup a schermo intero** descritto in 211; le due sezioni di oggi — HITL in attesa, run di
  routine — **spariscono** dal launcher (le routine vanno nelle impostazioni, le HITL diventano
  notifiche). Mostra solo le notifiche di oggi (la potatura avviene lato server alla GET, 189). Le
  non lette si distinguono; **click = apri il collegamento e segna letta**; un «**segna tutte come
  lette**».
- **Pallino nel rail/chat**: un pallino **con un numero** (le non lette) sul bottone dell'app/
  istanza nel rail e sulla chat; in inbox le notifiche restano **righe singole** (nessun
  raggruppamento).
- **Bersaglio sparito**: se l'artefatto/la proposta/l'istanza non esiste più, il click non rompe
  nulla e dice «non c'è più» (o riporta al launcher) — la notifica resta com'è finché è di oggi.
- **Preferenze per tipo**: un pannello Notifiche nelle impostazioni con i quattro interruttori
  (menzioni, artefatti, proposte HITL, membri) — legge e scrive le preferenze di 189.
- Mobile 390: inbox a vista piena, tap target 44px; test esistenti del launcher da aggiornare.

## Material

- `web/src/core/launcher/LauncherInbox.tsx`, `useInbox.ts`, `inboxLabels.ts`, `LauncherPage.tsx`
- `web/src/core/launcher/__tests__/launcherInbox.test.tsx` — i test da estendere
- `shared/src/inbox.ts` — i DTO dell'inbox (aggiungere la sezione notifiche)
- `web/src/core/layout/` — rail/chat per i pallini
- `web/src/core/layout/SettingsDialog.tsx` — gli interruttori
- `tickets/189`

## Acceptance / Done when

- L'inbox mostra le notifiche di oggi, il click naviga al bersaglio e marca letta, «segna tutte»
  azzera il contatore; le notifiche di ieri non compaiono (potate dal server).
- Pallino presente su app/istanza/chat con non lette, assente quando non ce ne sono.
- Gli interruttori per tipo si salvano e da lì in poi `notify()` tace per quel tipo (prova con 189).
- `bun run typecheck && bun test` verdi.

## Risks

- L'inbox è già densa (HITL + routine): aggiungere una terza sezione senza gerarchia la rende
  illeggibile — decidere cosa sta in cima e cosa si piega.
- Navigare dal click verso un artefatto o un'istanza richiede le rotte della shell (175): se il
  collegamento chiama un percorso che non esiste ancora, il click porta a vuoto.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `8199fbb`): pulsante Notifiche nel launcher con pallino numerico → **popup a schermo intero** (Radix Dialog, sfondo oscurato, focus trap, Esc), **pagine laterali** (swipe, frecce, tastiera, «N di M»), non lette distinte, **click = apri + segna letta**, «Segna tutte come lette», bersaglio sparito → toast «non c'è più»; notifiche HITL confermabili/annullabili in loco (stesse rotte, `invalidateApp`); pallini numerici su rail/istanze/chat (`UnreadBadgesProvider`); pannello Notifiche nelle impostazioni con i quattro interruttori su `GET/PUT /api/notifications/preferences`; mobile 390 con tap target 44px.
