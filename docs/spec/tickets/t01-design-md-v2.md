# Ticket T01 · DESIGN.md v2 — identità editoriale

**Fase**: 1 · **Stato**: fatto — `76b5463` · **Chi**: pi
**Dipende da**: niente · **Decisioni**: D1–D20 (`docs/spec/13-identita-editoriale-v2.md`)

## Obiettivo

Riscrivere `DESIGN.md` perché descriva la nuova identità (editoriale, angoli netti, tre famiglie,
due polarità su un asse solo, accento a tinta, contenitori a elenco chiuso, raggi 2/4/5/8, guardie).
`DESIGN.md` è la fonte: si aggiorna **prima** del codice. Le sezioni che non cambiano (Spaziatura,
Movimento, Stati, Copy, Ciclo di vita degli artefatti, Ponte OpenUI, `Librerie per superficie`) si
toccano solo dove citano regole superate.

## Perimetro file

`DESIGN.md`; `docs/spec/07-design-a22.md` (solo una riga in testa: «superato da
`docs/spec/13-identita-editoriale-v2.md` e DESIGN.md»). Nient'altro: **nessuna modifica a codice in
questo ticket**.

## Passi

1. Sezione **Colori**: sostituisci i 6 accenti e i due temi con: asse sfondo 0–100, 10 posizioni
   nominate (tabella di D3), salto di polarità a 50, accento = tinta 0–360 + Mono, 5 token + `on`
   (D4), regola d'oro «un solo accento pieno per schermata». Tieni la tabella dei token utili
   (`--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--border-*`, `--text-*`, `--accent*`).
2. Sezione **Tipografia**: da «una sola famiglia» a tre famiglie con ruoli (D1) e tabella dei 9 ruoli
   (D2). Spiega il costo (bundle) e la regola «se una taglia non è in tabella, non esiste». La regola
   del foglio base in `@layer base` e la misura di lettura (68ch) restano, aggiornate alle nuove
   famiglie.
3. Sezione **Forme e profondità**: scala raggi 2/4/5/8 (D6), bordi hairline traslucidi, due ombre
   ambientali senza inset (D8). Revisiona ogni riferimento a `rounded-pill`, `rounded-composer`, 14/22/26/28.
4. Nuova sezione **Contenitori**: l'elenco chiuso delle card ammesse e il trattamento chat (D5).
5. Sezione **Componenti**: `UnderlineTabs` vs `SegmentedControl` (D7), icona nuda 1.5 px con area 44,
   `ActionCard`, bolla utente neutra, bolla membro a sinistra, messaggio agente nudo.
6. Sezione **Anti-pattern**: aggiungi i regressi nuovi: seconda famiglia fuori ruolo, taglia fuori
   dalla scala, raggio inventato, card dentro card, secondo controllo per lo stesso ruolo, accento
   pieno ripetuto, icona dentro riquadro, etichetta `★ Importante` ripetuta.
7. Sezione **Aspetto e persistenza** (nuova): stato `user.appearance`, specchio locale, ingresso solo
   da Impostazioni, `theme-color`.
8. Sezione **Verifica**: `ui:check` (controlli aggiornati), test di contrasto, controlli statici (D10).
9. Passa in rassegna il resto del file e togli ogni affermazione diventata falsa (JetBrains Mono
   ovunque, «sei accenti», «temi due: `:root` scuro / `[data-theme="light"]`», raggio 14…).

## Criterio di accettazione

- `rg -n "una sola famiglia|JetBrains Mono.*ovunque|sei accenti|data-accent"` su `DESIGN.md` non trova
  più affermazioni normative (solo eventuale nota storica).
- Ogni decisione D1–D20 ha una riga in `DESIGN.md`.
- Nessun file di codice modificato.
