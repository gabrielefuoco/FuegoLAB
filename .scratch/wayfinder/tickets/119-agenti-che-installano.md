---
id: 119
title: "Agenti capaci di installare: rete, prefisso nel workspace, poi container per agente"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [117]
milestone: D4
created: 2026-12-10
closed: 2026-12-10
---

## Question

L'utente vuole agenti sandboxati **capaci di fare tutto**, inclusa l'installazione di
pacchetti arbitrari. Oggi l'officina è un container unico, con rootfs in sola lettura,
senza rete e senza root: tre proprietà che impediscono l'installazione e che vanno rotte
insieme, non una alla volta.

Il principio: **il confine è il container, non i permessi al suo interno**. Dentro un
container sacrificabile, `root` è irrilevante — serve per installare. Il problema non è
"root dentro", è "condiviso fra utenti" e "stato che non sopravvive".

## Material

- Ticket 117: `pos-sandbox` (exec server, rete `internal`, rootfs read-only, `cap_drop`,
  utente host, volume `./data/workspaces:/work`).
- `docker-compose.yml`: l'app non ha `docker.sock` e non deve averlo.
- Macchina: i3-8130U, 2 core / 4 thread, 7,6 GB (3,5 disponibili), 155 GB disco liberi.
- Verificato oggi nel sandbox: `apt` → permission denied, `sudo` assente, `/usr` read-only,
  `/tmp` noexec, `curl`/`wget`/`pip` assenti, `python3` presente.

## Fase 1 — installare nel workspace (nessuna infrastruttura nuova)

1. Rete aperta al sandbox (o proxy con allowlist, se si vuole la variante stretta).
2. `/work` scrivibile **ed eseguibile** (oggi il `noexec` è solo su `/tmp`, verificare che
   il bind mount consenta l'esecuzione di binari).
3. Immagine più attrezzata: `python3-pip`, `node`, `git`, `build-essential`, `curl`,
   `unzip`, `xz-utils`.
4. Convenzione nel workspace, dichiarata nel prompt dell'agente:
   `lib/` (pip `--target`), `bin/` (binari, aggiunto a `PATH`), `node_modules/` (`npm --prefix`),
   `PYTHONPATH=<ws>/lib`, `PATH=<ws>/bin:$PATH`.
5. Quota per workspace: avviso oltre N MB, e un `reset` che svuota `lib/ bin/ node_modules/`.
6. Snapshot della lista pacchetti in `requirements.txt` / `package.json` dentro il workspace.

**Costo**: mezza giornata. Copre pip/npm/cargo/go; non copre apt.

## Fase 2 — container per agente, con root (quando serve apt o il secondo utente)

Blueprint:

```
app ──HTTP──> supervisor (systemd sull'host, unico con docker.sock)
                  └─ pos-agent-<hash>  root, rete, --cpus 1 --memory 1g
                       monta solo data/workspaces/<user>/<agent>
```

- container creato al primo comando, fermato dopo ~15 min di inattività (RAM a riposo 0);
- `reset` = `docker rm` (ambiente pulito in un comando);
- il supervisor valida: chiave workspace ammessa, niente `--privileged`, niente mount
  arbitrari, limiti obbligatori;
- l'app **non** prende `docker.sock`.

**Costo**: ~1 giornata (supervisor + lifecycle + limiti + test). Richiede la fase 1 perché
i path di installazione sono gli stessi.

## Cosa si perde (accettato esplicitamente)

- rete aperta → **esfiltrazione diretta** possibile (già oggi in forma lenta via prompt);
- **supply chain**: un pacchetto compromesso gira come root nel suo container e vede quel
  workspace — non l'host, non gli altri workspace (a condizione che il container sia per
  agente, non condiviso);
- **disco**: ~1–2 GB per agente; senza quota un `pip install torch` ne prende 2,5;
- **riproducibilità**: l'ambiente installato è stato, non codice; serve lo snapshot delle
  dipendenze e la possibilità di ricreare.

## Acceptance / Done when

Fase 1:
- l'agente installa un pacchetto pip e lo usa nella stessa conversazione e in quella dopo;
- dopo `docker compose up -d --build` (= ricostruzione dell'app) i pacchetti sono **ancora**
  disponibili, perché stanno nel workspace;
- un binario messo in `bin/` è eseguibile e nel `PATH` del comando;
- la quota avvisa prima di riempire il disco.

Fase 2:
- `apt-get install` dentro il container dell'agente funziona e persiste fra i turni;
- due agenti diversi non vedono i pacchetti né i file l'uno dell'altro;
- il container si ferma dopo l'inattività e riparte al comando successivo;
- l'app non ha `docker.sock` (verifica nel compose e in `docker inspect`).

## Risks

- Un `pip install` pesante satura il core unico: serve timeout e un tetto di dimensione.
- Rete aperta + codice arbitrario = l'esecuzione può contattare l'esterno: da mettere per
  iscritto che il container è il confine, e che i segreti non devono entrarci mai.
- Se il supervisor è compromesso, ha docker: va tenuto minimale, senza chiavi applicative.

## Resolution

Fatte **entrambe le fasi**, e verificate dal vivo.

**Fase 1** — rete aperta (rete `egress`, l'app non vi è collegata), immagine con
`python3-pip`, `node`, `npm`, `git`, `curl`, `build-essential`; `PATH` include
`<ws>/bin` e `<ws>/node_modules/.bin`, `PYTHONPATH` include `<ws>/lib`, `HOME` è la radice
del workspace. Verificato: `pip install --target ./lib six` → `1.17.0`, import funzionante,
file su host (244 KB).

**Fase 2** — `pos-supervisor` (unico con `docker.sock`) crea un container per workspace con
root, rete, `--memory 1g`, `--cpus 1`, `--pids-limit 512`, montando **solo** il workspace
di quell'agente. Verificato: `whoami` → `root`; `apt-get update && apt-get install -y pandoc`
→ **pandoc 3.1.11.1**; persistente dopo `docker stop`/`start`; il container si ferma da solo
dopo l'inattività (provato con `AGENT_IDLE_MS=60000`: acceso → `Exited (137)`); `POST /reset`
risponde `{ok:true}` e rimuove il container.

Aggiunti: quota per workspace (`SANDBOX_QUOTA_MB`, controllo una volta al minuto), script
`reset:workspace`, `SANDBOX_MODE=single|agent` con descrizione del tool diversa nei due casi
(prima diceva «apt non è disponibile» anche quando lo era), documentazione in
`06-deploy.md`.

Due inciampi veri: l'immagine del supervisor è Alpine e un bun glibc non parte
(`libstdc++` + variante musl), e il primo tentativo dell'agente con `apt` è fallito
perché mancava `apt-get update` — l'errore era nascosto dal `>/dev/null` della mia richiesta.

Resta aperto (e va detto): il supervisor ha `docker.sock`, quindi se compromesso vale root
sull'host. Va tenuto minimale, senza chiavi applicative, ed è la ragione per cui l'app non
lo riceve mai. Lo strato `WITH_TOOLS=1` non serve più: `apt` copre il caso.
