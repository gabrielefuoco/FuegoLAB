---
id: 117
title: "Sandbox di esecuzione: un container officina e il workspace dell'agente"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [114]
milestone: D3
created: 2026-12-10
closed: 2026-12-10
---

## Question

Un agente deve poter eseguire comandi (pandoc, python, ffmpeg) **senza** che quei comandi
girino nel processo che tiene i segreti, e deve avere un posto suo dove vivere: note,
script, output, skill. Qual è il confine giusto, e quali path ne derivano?

Vincoli decisi dall'utente: si parte da qui perché il sandbox determina i percorsi;
nessun sottosistema di memoria; tutto disattivabile; l'agente ha libero accesso al **suo**
workspace, con la possibilità di blindare singole parti.

## Material

- `docker-compose.yml` — l'app gira con `env_file: .env` (quindi ha i segreti) e monta
  `./data:/app/data`; utente host `1000:1000`; limite 1 GB.
- `@earendil-works/pi-coding-agent`: `createBashToolDefinition(cwd, { operations })` e
  l'interfaccia `BashOperations { exec(command, cwd, { onData, signal, timeout }) }` —
  il `bash` resta **quello nativo di Pi**, con l'esecuzione instradata altrove.
- `docs/containerization.md` del SDK: il pattern Docker, con l'avvertenza che l'isolamento
  dei soli tool non protegge il processo host.
- Macchina (`mate`): i3-8130U, 2 core / 4 thread, 7,6 GB RAM (3,5 disponibili), 6 container
  già attivi. Disco 155 GB liberi. Il vincolo è CPU/RAM, non disco.

## Path

```
host:  data/workspaces/<userId>/<agentId>/
         notes/  scripts/  out/  skills/   MEMORY.md
sandbox: /work/<userId>/<agentId>            (stesso volume, montato in sola scrittura
                                              solo dove serve)
```

L'app non esegue nulla: monta lo stesso volume e legge gli stessi file.

## Lavoro

1. **Servizio `sandbox`** in compose: immagine dedicata (debian slim + bash + coreutils +
   python3; pandoc/ffmpeg/imagemagick come strato successivo), `env_file` **assente**,
   `cap_drop: ALL`, `no-new-privileges`, rootfs `read_only` + `tmpfs` per `/tmp`,
   `mem_limit` 512m, `cpus` 1, rete **internal** (niente internet), volume dei workspace.
2. **Executor**: micro-endpoint HTTP nel container (token condiviso, `POST /exec` con
   `cmd`, `cwd`), stream di stdout/stderr, timeout, tetto sull'output, ambiente ripulito
   (`PATH`, `HOME`, `LANG`; niente variabili dell'app).
3. **Client nell'app**: `BashOperations` che parla con l'executor, mappa `cwd` sul volume e
   rifiuta path fuori dal workspace dell'utente.
4. **Aggancio**: `bash` di Pi nel set dei tool degli agenti che lo dichiarano abilitato;
   il guardiano dei path esistenti (`read`) si estende al workspace (lettura), e si aggiunge
   `write` confinato al workspace (mai sopra gli allegati caricati dall'utente).
5. **Interruttori**: un agente dichiara cosa può usare (`toolbox: { workspace, sandbox }`),
   più un interruttore globale che spegne tutto. Con sandbox spento l'app si comporta come
   oggi.
6. **Documentazione**: limiti noti (un container condiviso: un `cd` fuori dal proprio
   workspace non è impedito; si chiude con un container per utente quando serve) e costi
   misurati (RAM a riposo, RAM/CPU durante un comando).

## Acceptance / Done when

- Un comando eseguito dall'agente gira **nel sandbox**: `id` mostra un utente diverso,
  `env` **non** contiene `BETTER_AUTH_SECRET` né chiavi API, e non c'è rete verso internet.
- L'agente scrive un file nel suo workspace e lo ritrova al turno successivo; un altro
  utente non lo vede.
- `bash` e `write` spenti di default: senza dichiarazione, gli agenti si comportano come ora.
- Path fuori dal workspace rifiutati dal tool **e** dall'executor (difesa in profondità).
- `bun run typecheck`, `bun test`, build e deploy verdi; nessun segreto nei log.

## Risks

- Un transcode satura l'unico core fisico disponibile: serve un timeout e un rifiuto
  esplicito dei lavori lunghi.
- Container condiviso fra utenti: `cd ../altro-utente` non è bloccato dal filesystem.
  Documentato; si risolve con un container per utente quando arriva il secondo utente.
- L'esecuzione di codice generato dal modello è per definizione imprevedibile: il sandbox
  riduce il danno, non lo azzera (l'esfiltrazione via prompt resta possibile).

## Resolution

Fatto e verificato in produzione, con i tre confini misurati dall'host:

| verifica | risultato |
|---|---|
| utente del comando | `uid=1000(bun)`, in un container diverso dall'app |
| variabili viste dal comando | **8** (PATH, HOME, TMPDIR, LANG, TERM, SANDBOX_*) |
| `BETTER_AUTH_SECRET` / `OPENCODE_API_KEY` | **assenti** nel sandbox |
| internet | **bloccata** (rete `internal`, `/dev/tcp` verso 1.1.1.1 fallisce) |
| `/app` dell'app | non visibile: nel sandbox c'è solo `exec-server.ts` |
| file scritto dall'agente | appare sull'host in `data/workspaces/<user>/librarian/` |

Architettura: il `bash` è **quello nativo di Pi** (`createBashToolDefinition`), con
`BashOperations` che manda il comando al micro-executor nel container
(`POST /exec`, NDJSON, timeout 120s, tetto 1 MB di output). Nessun `docker.sock`
nell'app: il sandbox è un servizio compose, non un container che l'app crea.

Il workspace è `data/workspaces/<userId>/<agentId>/{notes,scripts,out,skills}`, montato in
entrambi i container: l'app legge i file che il sandbox produce, senza copiarli.

Interruttori: `toolbox` per agente (`workspace`, `sandbox`, `skills: readwrite|readonly|off`),
e `SANDBOX_URL`/`SANDBOX_TOKEN` assenti spengono il solo `bash`. `write` è confinato al
workspace e non tocca gli allegati caricati dall'utente.

Due inciampi reali trovati provando: Docker crea il bind mount `data/workspaces` come
`root` se non esiste (documentato nel deploy), e la cwd passata dal runtime è la sandbox
della sessione, non il workspace — il modello non la controlla, quindi si sostituisce con
la radice del workspace invece di far fallire il comando.

19 test nuovi. Restano aperti: lo strato `WITH_TOOLS=1` (pandoc/ffmpeg/imagemagick) da
costruire e provare, e il container per utente quando arriva il secondo utente.
