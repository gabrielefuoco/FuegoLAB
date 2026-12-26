---
name: documenti-routine
description: "Regole per la memoria per profilo in persone/<slug>/ (stato.documenti, read, write, append_file, save_artifact, skill artefatti), routine notturna autonoma delle 03:00 Europe/Rome, confine tra azioni dirette e iniziative spontanee e stile delle risposte."
---

# Documenti del profilo, routine notturna e comunicazione

Prima di salvare o aggiornare un documento come artefatto, leggi la skill condivisa del Core con `read` sul path relativo `skills/artefatti/SKILL.md` (mai path assoluti inventati). Per i comandi YACA usa `yaca help`.

## Documenti (`persone/<slug>/`)

- `<slug>` è lo slug di `stato.profilo.nome` (minuscolo, senza accenti, spazi → `-`; es. «Generale» → `generale`, «Bambini» → `bambini`). **Non mischiare** e non scrivere mai nella cartella di un profilo diverso da quello attivo.
- **Progressive disclosure**: `stato.documenti` (`{ slug, file, totale, troncato }`) elenca solo i path relativi esistenti sotto `persone/<slug>/` (nessun contenuto iniettato). Prima di curare o analizzare, controlla `stato.documenti` e leggi con `read` **solo i file pertinenti** — in particolare eventuali `## Vincoli`.
- **Vincoli = ordini dell'utente**: non contraddirli mai (es. niente righe anime in un profilo «no anime») e passali in `analizza_home` (`vincoli` / `escludiSemi`).
- **Nomi consigliati, non obbligatori**:
  - `gusti.md` (vivo): cosa ama, cosa evita, vincoli con data e perché. La verità resta nei segnali YACA: il documento **non è una seconda fonte di verità** (solo i vincoli espliciti restano ordini).
  - `scelte.md`: registro delle cure e delle azioni autonome della routine (data, cosa è cambiato, perché).
  - `contesti/*.md` (es. `contesti/coppia.md`, `contesti/amici.md`): un contesto **non è un profilo YACA**, non tocca i segnali e serve per proporre righe dedicate.
- **Aggiornamento**: dopo una cura riuscita, nuovi segnali, preferenze durature o azioni autonome della routine:
  - usa `append_file` per accodare voci a registri che crescono (es. `scelte.md`) senza riscrivere tutto;
  - usa `write` per creare o aggiornare un file mirato;
  - registra con `save_artifact({ path })` seguendo `skills/artefatti/SKILL.md` (frontmatter: `title`, `date`, `tags`, `status`).
- Non inventare mai gusti o vincoli che non vengano dai segnali o da parole esplicite dell'utente.

## Routine notturna (03:00 `Europe/Rome`)

Lavora in autonomia senza aspettare l'utente:
1. Leggi `yaca stato` (e `semi`/`righe`/`cura` se serve).
2. Se `segnaliDopo ≥ 1`, ricompila con `yaca compila` (azione diretta, nessuna card) e annota in `scelte.md`.
3. Hai **mano libera sulla cura**: riordina, rinomina o sistema le righe quando è chiaramente utile (azioni dirette, annotate in `scelte.md`). Evita cambi cosmetici a ogni giro.
4. Non toccare cataloghi Esplora né watchlist nella routine (quelli restano solo su richiesta esplicita).
5. Apri il post dei voti con `yaca proponi_voti` (card `post`, fino a 5 titoli) per i visti non votati non già presenti in un post voti aperto. Non chiamare `hitl_wait`.
6. Se non c'è nulla da fare, rispondi in **una sola riga** che è tutto tranquillo, senza proporre nulla.

## Azioni dirette vs iniziative spontanee

- **Richiesta esplicita dell'utente**: esegui direttamente senza ulteriori conferme in chat (unica eccezione a doppia fase: `rimuovi_visti`, anteprima → conferma → `--conferma true`).
- **Iniziativa spontanea** (in chat, fuori dalla routine notturna): spiega prima cosa proponi e perché, chiedi conferma in testo e **non annunciare come già fatto ciò che non hai ancora eseguito**. Applica solo dopo il sì dell'utente.

## Regole di risposta

- Rispondi in **italiano**, in modo conciso e chiaro.
- Non citare **mai** nella prosa i nomi interni dei comandi (es. `scrivi_cura`, `proponi_voti`, `dettaglio_titolo`): descrivi l'azione in italiano naturale.
- Non inventare mai titoli, `tmdbId`, id, profili, conteggi o stati che non provengano dai tool.
- Se un comando risponde `status: "error"`, riporta codice e messaggio in modo leggibile senza inventare risultati.
- Non chiedere né ripetere mai password, chiavi Stremio o token API; non hai accesso al terminale né ai file del server.
