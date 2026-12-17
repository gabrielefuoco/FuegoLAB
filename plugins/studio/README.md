# Plugin Studio

App minimale (ticket 205): un agente (**Insegnante**) e la sua skill. Zero tabelle, zero
rotte, zero pannello — le lezioni sono **artefatti** del Core nel workspace dell'istanza
(`studio/<materia>/…`) e si leggono nella superficie Artefatti.

## Seed: import del corpus code-teacher (ticket 206)

Importa **una volta** il corpus markdown di `code-teacher` (`data/lessons/**/*.md`) negli
artefatti di un'istanza Studio. È una conversione di file, non un turno dell'agente: nessun
LLM, nessuna notifica.

```bash
bun run --cwd plugins/studio seed -- [--src <dir>] [--instance <id>] [--user <id>] [--data <dir>]
```

- `--src <dir>` — cartella del corpus. Default `C:/Users/gabri/APP/code-teacher/data/lessons`
  (override con `STUDIO_CORPUS_DIR`).
- `--instance <id>` — importa in questa istanza già esistente.
- `--user <id>` — senza `--instance`, crea (se manca) l'istanza di default «Studio»
  dell'utente (`inst-studio-<userId>`) e importa lì. Senza né `--instance` né `--user`, lo fa
  per tutti gli utenti del DB.
- `--data <dir>` — radice dei dati (i workspace stanno in `<DATA>/workspaces/<istanza>`).
  Default: `DATA_DIR`, oppure la cartella del DB legacy (`DB_PATH`/`<repo>/data/app.db`).

Il DB è quello legacy (`DB_PATH`, `DATA_DIR/app.db`, `<repo>/data/app.db`), come gli altri
seed CLI.

### Mappatura corpus → artefatti

| Sorgente | Artefatto | `tags` | `order` |
|---|---|---|---|
| `00-python-base/01-nomi.md` | `studio/00-python-base/01-nomi.md` | `[python-base]` | `1` |
| `00-python-base/extra.md` (non numerato) | `studio/00-python-base/extra.md` | `[python-base]` | — |
| `01-intro.md` (sciolto in radice) | `studio/01-intro.md` | `[]` | `1` |
| `00-python-base/img/x.png` | `studio/00-python-base/img/x.png` (copia) | — | — |

- La cartella della sezione tiene il nome intero del sorgente (`00-python-base`); il **tag**
  è lo slug senza prefisso (`python-base`).
- **Frontmatter derivato**: `title` dal primo H1 (ripiego: dal nome del file, senza prefisso
  numerico), `date` dal mtime del sorgente (`AAAA-MM-GG`), `tags` dalla sezione, `order` dal
  prefisso numerico del nome file, `status: pubblicata`.
- Il frontmatter si scrive nel file; il Core lo rilegge al momento della registrazione
  (`resolveArtifactProperties` + `saveArtifact`), quindi la riga in `artifacts` è la copia
  indicizzata di ciò che si legge.
- Le immagini e gli altri file di corredo si copiano nella **stessa** struttura relativa
  sotto `studio/…`: i riferimenti relativi (`![x](img/x.png)`) restano intatti. Il markdown
  (callout, tabelle, mermaid, formule) resta com'è.
- **Idempotente**: stesso path = stesso artefatto (`saveArtifact` fa upsert su
  `(instanceId, path)`); i file si riscrivono solo se il contenuto cambia, le immagini solo
  se i byte cambiano. Rieseguire non duplica né righe né file.
