---
id: 194
title: "Notifiche end-to-end: due persone, menzione, artefatto, HITL, membro, presenza, potatura; e la documentazione"
label: wayfinder:task
status: open
assignee: slave-194
blocked_by: [191, 192, 193]
milestone: M10
created: 2026-12-16
closed: null
---

## Question

La prova che le notifiche reggono in una storia sola, senza rete e senza chiavi LLM (server finto /
fixture, come `scripts/e2e.sh`), più la documentazione.

Scenario (due utenti A e B su un'istanza condivisa):
1. **Menzione**: A scrive `@B` nella chat condivisa → B ha la notifica non letta (inbox + pallino);
   il click la porta alla chat e la segna letta; «segna tutte» azzera il contatore.
2. **Presenza**: B ha la chat in primo piano (battito) e A lo menziona → nessuna notifica; B va in
   background e A lo menziona → notifica.
3. **Artefatto**: l'agente salva un artefatto → i membri sono notificati se non stanno guardando;
   con la superficie Artefatti aperta, niente notifica.
4. **HITL**: l'agente propone una modifica → i membri non presenti in quella chat hanno la notifica.
5. **Membro**: A aggiunge B → B è notificato; A rimuove B → B è notificato anche della rimozione.
6. **Potatura**: una notifica di ieri sparisce all'apertura dell'inbox di oggi (letta o no).
7. **Preferenze**: tipo spento → né riga né push.
8. **Web Push** (servizio finto): con abbonamento e senza presenza parte il push; con presenza no.

Più: aggiornare la documentazione — `README.md` (inbox e notifiche), `docs/spec/` (inbox
derivato + notifiche, presenza, preferenze per tipo) e i commenti/ticket collegati.

## Material

- `scripts/e2e.sh`, `server/scripts/e2e-fake-server.ts`
- `tickets/189`–`193`
- `docs/spec/08-plugins.md`, `README.md`, `docs/automation.md` (inbox/routine)

## Acceptance / Done when

- Lo scenario 1–8 passa in un test/script automatico.
- La documentazione descrive notifiche, presenza e preferenze; `bun run typecheck && bun test`
  verdi.

## Risks

- 194 arriva dopo cinque ticket: se qualcosa è cambiato in corsa si aggiorna lo scenario, non lo si
  forza.
