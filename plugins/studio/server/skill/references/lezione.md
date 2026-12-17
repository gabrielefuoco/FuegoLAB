## La struttura di una lezione

Distillata dalle regole del sito code-teacher (`AGENT.md`): ogni lezione è un documento
markdown che si legge come una pagina di libro, con un ordine fisso e poche scelte.

### Testa e gerarchia

- Frontmatter YAML (proprietà standard, vedi skill `artefatti`), poi **un solo H1** come
  prima riga del corpo: è il titolo, uguale al `title` del frontmatter.
- Subito dopo l'H1, se serve, una riga di sottotitolo in corsivo: `_Una riga di
  sottotitolo._`
- Nel corpo si usano `##` (sezioni) e `###` (sotto-sezioni), mai saltando un livello
  (`##` → `####` no).
- Ordine consigliato delle sezioni: introduzione → concetti → esempi/tabelle → callout →
  diagramma → `## Fonti` in chiusura. Le sezioni vuote non si scrivono.

### Markdown ricco

- CommonMark + GFM: `**grassetto**`, `*corsivo*`, `~~depennato~~`, `\`codice\``,
  [link](https://example.com), tabelle GFM, liste `-` e numerate.
- Tabelle: prima riga di intestazione, riga separatrice `| --- | --- |`, righe allineate
  (il numero di celle deve tornare).
- Codice in fringe con linguaggio: ```` ```python ````, ```bash```, ```json```.
- Formule LaTeX: `$I = \frac{9d}{4}$` in linea, `$$ … $$` in blocco su righe separate.
  Mai racchiuse in backtick.
- Citazioni: `>` per una citazione; i callout usano lo stesso marcatore.

### Callout (stile GitHub)

```markdown
> [!NOTE] Titolo del callout
> Il punto chiave da ricordare.

> [!TIP]
> Un esempio pratico o una buona pratica.

> [!WARNING] Titolo
> L'errore tipico da non fare.

> [!IMPORTANT] Titolo
> Il termine e la sua definizione.
```

- Usa **solo** questi quattro marcatori: `NOTE`, `TIP`, `WARNING`, `IMPORTANT`.
- Il testo sulla riga del marcatore è il titolo del callout (facoltativo); il resto del
  testo va nelle righe successive, ciascuna con il `>` davanti.
- Non abusarne: un callout ogni 2-3 schermate; se spieghi tutto con i callout, non si
  distinguono più.

### Diagrammi mermaid

Un diagramma quando una relazione si capisce meglio vista che letta:

````markdown
```mermaid
flowchart LR
  A["dato"] --> B["servizio"] --> C["risultato"]
```
````

- `flowchart LR` per flussi, `sequenceDiagram` per lo scambio fra parti,
  `classDiagram` per i tipi, `stateDiagram-v2` per gli stati.
- Nodi con etichette brevi fra virgolette se contengono spazi/`é`; niente stile o
  configurazione complessa: il diagramma deve restare leggibile.
- Se un diagramma non aggiunge nulla a due frasi, non scriverlo.

### Widget OpenUI

Un widget è un programma `openui-lang` dentro una fence ```openui-lang: una piccola
tabella interattiva, un grafico, un form. In una lezione serve **di rado**:

- solo dove un numero o un confronto si capiscono meglio disegnati, o per una prova
  interattiva piccola;
- prima della prima fence leggi la skill `widget` (`skills/widget/SKILL.md`): gli
  argomenti sono posizionali e un errore fa sparire il widget in silenzio;
- un widget che resta nel documento non deve mostrare numeri inventati: se il dato non
  esiste, usa un widget statico solo come esempio didattico esplicito, o niente widget.

### Immagini, HTML, tono

- Immagini reali accanto al documento (`studio/<materia>/img/schema.png`), riferimento
  relativo: `![schema](img/schema.png)`. Mai URL inventati o segnaposto.
- In prosa niente HTML grezzo: markdown e widget bastano.
- Italiano, tono diretto e concreto: prima il fatto, poi il perché. Termini inglesi solo
  quando sono il nome della cosa; spiega ogni termine la prima volta.
- Dai del tu alla persona, spiega come se parlasse a una persona intelligente che non
  conosce l'argomento: niente gergo non spiegato, niente frasi vuote.

### `## Fonti`

Ogni lezione chiude con `## Fonti`: libro, capitolo e pagina quando ci sono; URL per le
fonti web. Una lezione senza fonti non si pubblica.

```markdown
## Fonti

- *Python Crash Course*, cap. 2, pp. 21-34.
- Documentazione Python: <https://docs.python.org/3/library/stdtypes.html>
```

### Anti-pattern

- Due H1, oppure un titolo che non ripete il `title` del frontmatter.
- Muri di testo senza sottotitoli, tabelle o callout.
- Copiare il testo della fonte: si riscrive per insegnare.
- Un livello di heading saltato (`##` → `####`).
- Formule in backtick o dentro un blocco di codice.
- Callout con marcatori inventati (`[!DANGER]`, `[!INFO]`).
- Una lezione senza `## Fonti` o con fonti che non sono state lette.
- `status: pubblicata` scritto prima che la persona lo chieda.
