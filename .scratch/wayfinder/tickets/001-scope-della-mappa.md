---
id: 001
title: "Scope della mappa"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: —
created: 2026-12-08
closed: 2026-12-08
---

## Question

Il PDF parte come «App Libri» e finisce come piattaforma Core + Launcher + Libri + Fitness/Dieta + CLI.
Cosa deve coprire questa mappa?

## Resolution

**Tutto: Libri + Fitness/Dieta + CLI.**

Conseguenze accettate:

- la mappa non è un MVP di libri: contiene due app con due agenti in più e una CLI.
- `diet` non è una quarta app: è un **agente** dentro `fitness`, perché dieta e palestra leggono lo
  stesso DB (peso/BF/deficit ↔ volume/e1RM) tramite tool read-only incrociati.
- non si costruisce un «framework astratto» prima delle app: il Core nasce verticalmente insieme a
  Libri (il caso più semplice), e Fitness entra dopo riusando gli stessi contratti.
- il rischio principale non è la quantità di codice (il transcript ne contiene molto) ma **la
  superficie API di Pi SDK e Better Auth**, che il transcript stesso dichiara non verificata.

Vedi anche [Definizione di «fatto» del primo ciclo](004-definizione-di-fatto.md): lo scope è tutto, ma
l'ordine mette il backend davanti alla UI.
