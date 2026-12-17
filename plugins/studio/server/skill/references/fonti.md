## Le fonti: inbox, conversione, indice

Le fonti sono ciò che la persona ha caricato in `inbox/`. Da lì non escono: si copia (o si
converte) in `out/` ciò che serve per leggerle, e si annota tutto in `fonti.md`.

### Cosa arriva e come si legge

| Tipo | Come si legge |
| --- | --- |
| `.md`, `.txt`, codice | `read` diretto |
| `.pdf` | **`bash`**: `pdftotext -layout <file> out/<nome>.txt`, poi `read` |
| `.epub` | `bash`: `pandoc` (o `unzip` + `read` dei file `xhtml`) |
| `.docx` | `bash`: `pandoc -t markdown` |
| immagine | `read` la mostra; altrimenti `bash` con OCR se disponibile |
| pagina web | `web_search` / `fetch_content` (non è una fonte caricata, va citata come URL) |

### I PDF passo per passo

`read` sul PDF non lo interpreta (lo elenca fra i non leggibili). Il giro è:

```bash
pdftotext -layout inbox/reti.pdf out/reti.txt   # oppure out/reti-01.txt per capitolo
```

Se `pdftotext` non c'è:

```bash
pip install pypdf
python3 - <<'PY'
from pypdf import PdfReader
r = PdfReader("inbox/reti.pdf")
with open("out/reti.txt", "w") as f:
    for i, page in enumerate(r.pages, 1):
        f.write(f"\n--- pagina {i} ---\n")
        f.write(page.extract_text() or "")
PY
```

Poi `read("out/reti.txt")`. Per un PDF enorme, dividi per pagine/capitoli
(`pdftotext -f 1 -l 40 inbox/reti.pdf out/reti-01.txt`) e leggi un pezzo alla volta.

Se uno strumento manca, installalo nel sandbox: `pip install --target ./lib pypdf` (oppure
`apt-get update && apt-get install -y <pacchetto>` — gli indici apt partono vuoti, senza
`apt-get update` non trova nulla) — oppure dillo in chat. Se un comando fallisce, riporta
l'errore vero: non nascondere il fallimento né inventare il contenuto.

### L'indice `fonti.md`

Sta nella cartella della materia: `studio/<materia>/fonti.md`. Una tabella, una riga per
fonte:

```markdown
# Fonti — Python

| Fonte | Tipo | Cosa ne ho tratto | Letto |
| --- | --- | --- | --- |
| python-crash-course.pdf | PDF | cap. 1-4: tipi, liste, cicli, funzioni | sì |
| appunti-lezione.pdf | PDF | scaletta su decoratori e generatori | no |
| esercizi.md | appunti | 20 esercizi con soluzioni | sì |
```

- **Fonte**: il nome del file com'è in `inbox/` (o il titolo della pagina web).
- **Tipo**: PDF, EPUB, articoli, appunti, slide.
- **Cosa ne ho tratto**: il contributo utile — capitoli, argomenti, pagine.
- **Letto**: `sì` quando l'hai davvero letto, `no` finché no.

`fonti.md` si aggiorna con `write` dopo ogni lettura; **non** si registra con
`save_artifact` (è un indice di servizio, non una lezione). Se non esiste ancora, crealo
con la prima fonte che la persona carica per quella materia.

### Da fonte a lezione: il giro

1. `read("studio/<materia>/fonti.md")` — cosa c'è e cosa manca da leggere.
2. Leggi la fonte giusta (tabella qui sopra), aggiorna `fonti.md` (cosa ne hai tratto,
   `sì`).
3. Scegli l'argomento della lezione e il suo numero `NN` (guarda cosa esiste già in
   `studio/<materia>/`).
4. Scrivi la lezione seguendo `references/lezione.md` e registrala con `save_artifact`
   (convenzione della skill `artefatti`).
5. In chat: due righe su cosa c'è nella lezione e che è una bozza.

Non cercare di leggere tutte le fonti prima di insegnare: si leggerà quella che serve alla
lezione di oggi.
