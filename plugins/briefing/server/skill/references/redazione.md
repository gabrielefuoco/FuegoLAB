---
name: briefing-redazione
description: Reference della skill briefing — come scrivere il briefing: frontmatter, struttura, tono, embed YouTube, widget OpenUI, checklist anti-pattern.
---

# Scrivere il briefing

Il briefing è un documento markdown nel workspace (`briefings/AAAA-MM-GG.md`), registrato
come artefatto con `save_artifact`. Lo rende il motore ricco: markdown, embed YouTube,
widget OpenUI, mermaid, HTML.

## Scheletro del file

```markdown
---
title: "Briefing — AAAA-MM-GG"
date: AAAA-MM-GG
tags: [briefing]
status: "bozza"
---

# Briefing — AAAA-MM-GG

> **Executive summary** — 2-3 righe: cos'è successo di importante nelle ultime ore.

## 🔥 In evidenza

### [Titolo della notizia](https://…)
- **Cosa è successo**: i fatti, con i numeri verificati.
- **Perché è importante**: l'impatto pratico.

## ⚡ Radar per tema

### 🤖 AI & Tech
- **[Titolo](https://…)**: una riga di sintesi. *Perché conta.*

### 🌍 Geopolitica
- …

## 🛠️ Action radar

- [ ] Provare la nuova release: `pip install …`

## 🔗 Link vault

- [**Fonte**](https://…)
```

I titoli di sezione possono essere più sobri se la giornata è leggera; le sezioni vuote non
si scrivono.

## Tono

- Italiano, diretto, concreto: fatti prima, giudizio dopo (e solo se serve).
- Ogni voce: **cosa è successo** + **perché conta** in una frase. Niente aggettivi vuoti,
  niente "rivoluzionario" senza un dato.
- Il sommario del feed è un punto di partenza, non un testo da incollare: riscrivilo.
- Se una notizia ha numeri chiave che non conosci, `fetch_content` sull'URL o dillo per
  quello che è ("secondo il feed…").

## Embed e widget

- **YouTube**: metti il link del video da solo su una riga (oppure una fence
  ```` ```youtube ````). Il renderer lo trasforma in player embed.
- **Widget OpenUI**: dentro una fence ```` ```openui-lang ````. Prima della prima fence leggi
  la skill `widget` (`skills/widget/SKILL.md`) e solo le reference che ti servono
  (`skills/widget/references/…`): le firme sono posizionali e un argomento fuori posto
  fa sparire il widget in silenzio.
- In un documento che resta nel tempo un widget legge **dati vivi** con `Query("nome", {})`
  e mai numeri congelati; i numeri scritti a mano sono ammessi solo come risposta di quel
  giorno, mai come pagina che invecchia.
- Niente immagini inventate: solo URL reali dagli item o dalle pagine lette.

## Anti-pattern da evitare

- Riempire i temi solo perché il template ha cinque categorie.
- Ripetere le notizie di ieri senza uno sviluppo vero.
- Muri di testo senza link, o link senza titolo.
- Numeri, date, citazioni o URL che non vengono da un item letto o da una pagina fetchata.
- Dimenticare `save_artifact`: il file senza artefatto non compare nella superficie Artefatti.
