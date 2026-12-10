---
id: 101
title: "Tema chiaro e scuro centralizzati + catalogo stringhe"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: []
milestone: D1
created: 2026-12-09
closed: 2026-12-10
---

## Question

Il tema scuro è l'unico esistente e le stringhe sono sparse nei componenti. Servono entrambi i temi,
configurabili da un punto solo, e un catalogo unico per i testi.

## Material

- `web/src/core/theme/tokens.css` e `ThemeProvider.tsx` (esistenti)
- `docs/spec/05-web.md` — sezione *Design system*
- `web/src/core/**` e `web/src/apps/**` per trovare le stringhe

## Lavoro

1. **Token**: `tokens.css` definisce i valori su `:root` (dark) e su `[data-theme="light"]`, con gli
   accenti via `[data-accent]` **per entrambi** i temi. Nessun colore hardcoded nei componenti.
2. **ThemeProvider**: modalità `system | light | dark`, persistita in `localStorage`, applicata su
   `<html>` **prima** del primo render (zero flash), con fallback su `prefers-color-scheme`. Toggle
   raggiungibile dal profilo nel Launcher.
3. **Catalogo stringhe** in `web/src/core/i18n/strings.it.ts` (oggetto tipizzato, chiavi stabili) e un
   helper `t("chat.placeholder")`. **Ogni** stringa di UI passa di lì: nessun testo italiano dentro i
   componenti. Le stringhe che interrogano il server restano dove sono.
4. **Contrasto**: verificare che i token chiari diano contrasto AA (4.5:1) su testo normale; scrivere nel
   report i valori misurati per le coppie principali.

## Done when

- esiste il toggle chiaro/scuro/sistema e sopravvive al reload;
- entrambi i temi sono leggibili su `/`, `/books`, `/fitness` (screenshot nel report);
- `grep` dei testi italiani in `web/src/**/*.tsx` restituisce zero risultati fuori dal catalogo;
- `typecheck`, `test` e `build` verdi.

## Risks

- Cambiare i token può far sparire un contrasto che prima funzionava: serve guardarlo, non solo compilare.
- Un catalogo troppo annidato rende `t()` illeggibile: due livelli, non quattro.

## Resolution (verificato da me)

Tema **chiaro e scuro** entrambi presenti in `tokens.css` (11 selettori `[data-theme="light"]`), con gli
accenti definiti per entrambi. `ThemeProvider` con modalità `system | light | dark`, persistita e applicata
prima del primo render (nessun flash). Toggle nel **Launcher**, accanto al selettore accento.

Catalogo `web/src/core/i18n/strings.it.ts` (~590 righe): nessuna stringa di UI italiana resta nei `.tsx`
(l'unico match è un commento). Contrasto AA misurato e riportato in `docs/research/readability-report.md`.
