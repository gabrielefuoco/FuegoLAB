# Ticket T11 · Notifiche: lista piatta, HITL in cima, via il pager

**Fase**: 3 · **Stato**: fatto — `f1b4ea8` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T07 (`ActionCard`) · **Decisioni**: D5, D12

## Obiettivo

L'inbox (D12): via il pager `1 di N` e le pagine; una lista sola che scorre con **«In attesa di te»**
(proposte HITL come card, con le loro azioni) in cima e **«Oggi»** (notifiche come righe piatte)
sotto; tap → deep-link; «Segna lette» resta.

## Perimetro file

`web/src/core/launcher/NotificationsPopup.tsx`, `web/src/core/launcher/notificationPages.ts`
(il modello a pagine si smonta: conserva solo la parte che ordina/separa HITL e notifiche, o
sostituiscilo con `buildInbox()`), `web/src/core/launcher/HitlNotificationCard.tsx` se serve,
`web/src/core/launcher/inboxLabels.ts`, test in `web/src/core/launcher/__tests__/`,
`web/src/core/i18n/strings.it.ts`.

## Passi

1. Modello: `buildInbox(notifications, pendingHitl)` → `{ pending: HitlItem[], today: NotificationItem[] }`
   (oggi: solo le notifiche del giorno, come da contratto CONTEXT; le HITL in attesa di qualunque
   giorno). L'ordinamento dentro «Oggi»: più recenti in cima.
2. Struttura del popup (schermo intero su telefono, pannello/dialog su desktop come oggi):
   testata «Notifiche» + «Segna lette» + `×`;
   sezione **In attesa di te**: per ogni proposta HITL, `ActionCard` (o il renderer del plugin
   `hitlRenderers` dentro il guscio di card: titolo, sintesi, bottoni Annulla/Conferma) — è l'unica
   eccezione alla regola «niente card», e va documentata nel commento del componente. Su telefono una
   card per proposta, su desktop fino a 2 colonne se c'è spazio.
   sezione **Oggi**: righe piatte con hairline: pallino unread (accent, 6 px; letto = vuoto), titolo
   `text-body font-medium`, sottotitolo `text-meta`, ora `text-data` a destra, `›`; tap →
   deep-link della notifica (e la segna letta come oggi).
3. Via: pager, swipe fra pagine, `1 di N`, observer del pager, qualunque costante di pagina.
4. Stato vuoto: «Nessuna notifica oggi» + (se ci sono HITL) la sola sezione «In attesa di te».
5. A11y: liste con ruoli corretti, focus gestito come oggi (`Dialog` Radix), bersagli ≥ 44 px.

## Criterio di accettazione

- Test: ordine delle sezioni, HITL sopra, notifiche lette/non lette, tap che naviga e segna letta,
  «Segna lette» azzera i pallini; nessun elemento con testo `di N`.
- `bun run typecheck`, `bun test`, `bun run build:web` verdi; `ui:check` senza violazioni `famiglia`
  su `/` e `/notifiche` (o dove si apre il popup).
- `rg -n "notificationPages|pager|Pager" web/src/core/launcher` → solo eventuale storico rimosso.
