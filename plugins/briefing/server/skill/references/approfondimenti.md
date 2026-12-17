---
name: briefing-approfondimenti
description: Reference della skill briefing — quando la persona chiede in chat un approfondimento su un item: come leggerlo, verificarlo, rispondere e dove salvare eventuali note.
---

# Approfondire un item in chat

L'approfondimento non è il briefing di oggi: è una risposta su un item solo (un link, un
titolo, un tema citato ieri).

1. **Parti da quello che c'è.** Cerca l'item fra quelli già scaricati
   (`briefing_get_items({ since: … })` con una data abbastanza indietro, oppure `read` sul
   briefing dove compare) e leggi sommario, titolo e URL.
2. **Leggi la fonte.** `fetch_content` sull'URL dell'item (o della pagina citata) per il
   testo vero: numeri, date, nomi, citazioni. `web_search` solo per il contesto esterno e
   le reazioni che la pagina da sola non dà — e cita i link reali che hai trovato.
3. **Rispondi in chat**, breve: cos'è, i 2-3 punti che contano, perché merita (o no)
   attenzione, il link. Se la persona chiede un confronto, una tabella/`widget` vale più di
   un elenco di prosa.
4. **Se vale la pena tenerlo**, scrivi una nota in `notes/AAAA-MM-GG-<slug>.md` con
   `write` (fonti in fondo, link reali) e dì dov'è. Un file in `notes/` non è un artefatto:
   registralo con `save_artifact` solo se la persona vuole ritrovarlo nella superficie
   Artefatti — lì la decisione è sua, quindi chiedi.
5. **Non riscrivere il briefing** per un approfondimento: il briefing del giorno resta com'è
   (al massimo, se l'approfondimento cambia una notizia in evidenza, aggiornalo e
   richiama `save_artifact` sullo stesso path).

## Regola YouTube

Se l'item è un video (keynote, demo, podcast, tutorial) non fermarti a titolo e descrizione:
`fetch_content` sull'URL per leggere trascrizione/descrizione e valutare il contenuto reale.
Se la trascrizione non arriva, dillo e giudica solo su quello che hai letto.

## Cosa non fare

- Rispondere con quello che il titolo suggerisce senza aver letto l'item.
- Inventare numeri, date o citazioni: se non sono nella fonte, scrivi che non ci sono.
- Salvare automaticamente un artefatto: le note in `notes/` bastano finché la persona non
  lo chiede.
