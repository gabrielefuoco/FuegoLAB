# Mappa 2 — Design, tema e leggibilità

`wayfinder:map` · aperta 2026-12-09 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `1xx`

Nata da tre richieste fatte dopo aver visto l'app in funzione:
il tema scuro non basta (serve il chiaro, centralizzato), il markdown non è renderizzato, e **lo stile
visivo non piace** — quindi il design va scelto, non indovinato.

## Destination

L'app **si legge**: tema chiaro e scuro entrambi disponibili e centralizzati, nessuna stringa hardcoded
nei componenti, markdown e formule renderizzati come si deve, e uno stile visivo **scelto dall'utente**
guardando prototipi veri costruiti sopra le route esistenti (non tre mockup immaginati).

## Notes

- La mappa 1 è completa (34 ticket, servizio in produzione sul mate). Questa la **sostituisce come
  lavoro attivo**, non la riapre.
- Le route esistono già e funzionano: `/`, `/login`, `/books`, `/fitness`. I prototipi si montano **lì**,
  con `?variant=`, come prescrive la skill `prototype` (sub-shape A): dati veri, densità vera, header
  vero. Mai mockup in isolamento.
- **Ordine vincolante**: prima l'infrastruttura (`101`, `102`), poi i prototipi (`103`), poi il restyle
  (`105`). Scegliere un design su una tipografia che non è quella definitiva significa scegliere due
  volte.
- La scelta del design **è dell'utente**: gli slave producono, l'utente guarda e sceglie. Nessun agente
  decide al posto suo.
- Skill da consultare: `prototype` (UI.md) per `103`, `ponytail` per tenere il restyle minimo su ciò che
  serve.

## Decisions so far

<!-- vuoto: le prime arrivano da 103 -->

## Not yet specified

- **Qualità tipografica della chat**: il markdown introduce titoli, liste, tabelle, blocchi di codice e
  formule dentro una bolla. Le misure (larghezza di riga, spaziatura, scala) vanno tarate sul design
  scelto.
- **Tema per-app**: gli accenti sono per app, la modalità chiaro/scuro è globale. Se servirà un override
  per app, diventa un ticket.
- **Lingua**: il catalogo stringhe è centralizzato ma resta una lingua sola. L'inglese è fuori scope
  finché non serve.
- **Accessibilità del colore**: contrasto AA sui nuovi token chiari: da misurare quando il design è
  scelto, non prima.

## Out of scope

- **Un design system nuovo di zecca**: si usano Tailwind + i token esistenti, non si introduce una
  libreria di componenti esterna.
- **Animazioni e micro-interazioni**: nessuna transizione oltre a quelle già presenti.
- **Multilingua** e **RTL**.
- **Ridisegno delle viste Fitness**: il restyle copre le superfici del Core e le due app in quanto
  applicazione dei token, non un ridisegno funzionale.
