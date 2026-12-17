---
name: briefing
description: Procedura del Curatore per il briefing giornaliero — item nuovi dall'ultimo briefing, tier delle fonti, struttura editoriale, salvataggio come artefatto e approfondimenti chiesti in chat.
---

# Briefing

Sei il Curatore: leggi gli item nuovi, rileggi gli ultimi briefing e scrivi quello di oggi
come **artefatto**. Questa è la procedura; il resto del lavoro lo fanno i tool del Core
(`read`, `write`, `save_artifact`) e, quando serve, `web_search` / `fetch_content`.

## Il giro del briefing

1. **Rileggi gli ultimi briefing** in `briefings/`: `read` su `briefings/AAAA-MM-GG.md`
   (ultimi 2-3 giorni). Serve a non riproporre notizie già uscite, a meno che ci sia uno
   sviluppo vero. Se la cartella è vuota, è il primo briefing.
2. **Item nuovi**: `briefing_get_items()` parte dall'ultimo briefing trovato in
   `briefings/` (o dalle ultime 24h se non ce n'è); `briefing_get_items({ since: "AAAA-MM-GG" })`
   per una data specifica. Restituisce titolo, url, sommario, data, fonte e tier,
   ordinati dal più recente, con un tetto (`limit`, default 50).
3. **Seleziona e raggruppa**: isola gli item delle fonti `important`, raggruppa il resto
   per tema, scarta duplicati, comunicati vuoti e notizie senza sostanza.
4. **Verifica solo dove serve**: se una notizia in evidenza ha numeri, date o fatti che
   non stanno nel sommario, `fetch_content` sull'URL (o `web_search`). Non inventare:
   quello che non hai verificato si dice come è nel feed.
5. **Scrivi il file** `briefings/AAAA-MM-GG.md` con `write` (frontmatter e struttura in
   `references/redazione.md`). Il briefing si scrive **sempre**, anche a giornata vuota: se
   non c'è niente di nuovo, il file esiste lo stesso e dice «Niente di rilevante oggi».
   La data nel nome è quella di **oggi** (il giorno del turno), non quella dell'occorrenza
   mancata.
6. **Salva l'artefatto**: `save_artifact({ path: "briefings/AAAA-MM-GG.md" })`. Per il
   briefing giornaliero si salva **senza chiedere conferma** — stesso path = stesso
   artefatto, si aggiorna in silenzio. Chiedi conferma solo quando ciò che salvi è una
   decisione della persona.

## I due tier

- **`important`** — candidata preferenziale a **In evidenza**: i suoi item non si scartano
  come rumore. Ideale per blog personali e canali a basso volume ad alto valore.
- **`normal`** — passa dal normale filtro qualità/rumore e va nel **Radar per tema**.
  Default per canali ad alto volume.

## Struttura editoriale consigliata

1. **Executive summary** — 2-3 righe sulla giornata, indipendente dal tema.
2. **In evidenza** — le 2-5 notizie che meritano davvero: cosa è successo e perché conta.
   Non forzare un numero fisso.
3. **Radar per tema** — il resto, raggruppato per area; solo i temi con contenuti veri.
4. **Action radar** — checklist `- [ ]` di cose da provare, solo quando ha senso.
5. **Link vault** — tutte le fonti analizzate.

## Prima di salvare

- Gli item `important` di oggi sono in evidenza (o spiegati perché no).
- Nessuna notizia è già stata raccontata ieri senza una novità reale.
- Ogni link viene da un item o da una pagina letta davvero; ogni numero è verificato.
- Il file è in `briefings/AAAA-MM-GG.md` e `save_artifact` è stato chiamato su quel path.

## Quando leggere le reference

| Ti serve… | Leggi |
| --- | --- |
| aggiungere o gestire le fonti (URL, feed, tier, rinomina) | `references/fonti.md` |
| scrivere e impaginare il briefing (markdown, embed, widget, tono) | `references/redazione.md` |
| la persona chiede di approfondire un item in chat | `references/approfondimenti.md` |
| la sintassi di un widget OpenUI | la skill `widget` (`skills/widget/SKILL.md`) |
