---
id: 140
title: "Sandbox: fiducia, egress, root, docker.sock, ruoli e skills readonly"
label: wayfinder:grilling
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

Il review del senior mette la sandbox al terzo posto per costo, ma la giudica **in
contraddizione con la documentazione**: `docker-compose.yml` aggancia il container `sandbox` alla
rete `egress` (internet aperto) e il supervisor lancia i container agente con `--network bridge`,
root e `--security-opt no-new-privileges:false`. L'handoff e il Dockerfile dichiarano "senza
internet".

Il senior propone: togliere l'egress, pre-costruire un'immagine con gli strumenti
(`WITH_TOOLS=1`: pandoc, ffmpeg, imagemagick, python-pandas, node), `--cap-drop ALL`,
`no-new-privileges:true`, utente non-root, proxy egress con allowlist, auth firmata, gate per
ruolo su `toolbox.sandbox`, e `skills: "readonly"` anche su file-editor.

**Questo contraddice due decisioni esplicite già prese:**

1. Ticket *Agenti che installano*: rete aperta e root **accettati esplicitamente** ("il confine è
   il container, non i permessi al suo interno"; `WITH_TOOLS=1` dichiarato non più necessario
   perché `apt` copre il caso).
2. Commit `f554346`: `skills/` è scrivibile dall'agente quando il toolbox lo consente
   (`file-editor` ha `readwrite`), con il blocco applicato solo ai tool dell'agente e non
   all'utente.

Va deciso con la persona, perché cambia cosa l'app sa fare.

## Material

- Review senior: [Q17 — Modello di minaccia della sandbox](../../../docs/reviews/senior-2026-12-11/Q17-modello-di-minaccia-della-sandbox.txt) (modello di minaccia, 5 contromisure ordinate, "non esporre a utenti non
  fidati")
- `docker-compose.yml` (`egress`, `sandbox-net` internal, `read_only`, `cap_drop`),
  `supervisor/index.ts` (`--network bridge`, `no-new-privileges:false`), `sandbox/Dockerfile`
- Ticket *Sandbox di esecuzione*, *Agenti che installano*, *Skill: riuso del caricatore*
- `plugins/files/server/index.ts` (`toolbox: { workspace, sandbox, skills: "readwrite" }`)

## Le decisioni da prendere

1. **Chi può avere `bash`**: solo l'account admin, tutti gli utenti invitati, o nessuno in
   produzione (`SANDBOX_BASH=off`)?
2. **Egress**: aperto (oggi), chiuso con immagine pre-costruita, o proxy con allowlist
   (`deb.debian.org`, `pypi.org`, `registry.npmjs.org`, `github.com`)?
3. **Root e `apt`**: servono davvero al volo, o bastano gli strumenti preinstallati + `pip/npm`
   nel workspace? Se basta, il supervisor può sparire e resta un solo container sandbox.
4. **`docker.sock`**: lo teniamo (supervisor potente, superficie root) o lo sostituiamo con un
   socket proxy/API ristretta?
5. **`skills` scrivibili dall'agente**: restano `readwrite` su file-editor (persistenza voluta,
   utile per "impara questa procedura") o passano a `readonly` (blocca la persistenza da prompt
   injection, ma l'agente non può più scrivere le proprie istruzioni)?
6. **Skill avvelenata**: se resta `readwrite`, serve almeno una conferma HITL per creare una
   skill, o un elenco "skill modificate dall'agente" nel pannello?

## Acceptance / Done when

Una riga per punto in `## Resolution`, con la conseguenza dichiarata:

- chi ha `bash` e come si configura (ruolo su `user` o `SANDBOX_ALLOWED_USERS`);
- rete del sandbox e del container agente, con l'elenco degli host eventualmente ammessi;
- se il supervisor resta o sparisce, e con quali poteri;
- default di `skills` per agente e, se `readwrite`, la contromisura alla persistenza;
- cosa si perde in UX (es. `apt-get install` al volo) e chi lo accetta.

## Risks

- Chiudere l'egress rompe `pip`/`npm`/`apt` se l'immagine non è abbastanza ricca: va provato
  con i casi reali (pandoc, ffmpeg, pandas).
- `no-new-privileges` + `--cap-drop ALL` + utente non-root rendono `apt` inutilizzabile: le
  contromisure 1, 2 e 5 del senior sono **incompatibili** con il modello del ticket 119, non
  additive.
- Il rischio reale dichiarato dal senior non è l'utente ostile ma la **prompt injection in un
  allegato** che usa `bash` per esfiltrare: la decisione deve dire se questo rischio è accettato
  e da chi.

## Resolution

**Confermato il modello del ticket *Agenti che installano*, senza modifiche.**

| Decisione | Scelta |
| --------- | ------ |
| Chi ha `bash` | tutti gli utenti invitati (nessun ruolo) |
| Rete | egress aperto per sandbox e container agente (`--network bridge`) |
| Root e `apt` | sì, dentro un container per workspace |
| `docker.sock` | resta al supervisor, com'è |
| `skills` | `readwrite` dove il toolbox lo consente (file-editor compreso) |

Le cinque contromisure del review (togliere egress, immagine `WITH_TOOLS=1`, `--cap-drop ALL` +
non-root, gate per ruolo, `skills: readonly`) sono **respinte consapevolmente**: sono
incompatibili con il workflow "installo pandoc al volo" e con la decisione già presa. Il rischio
dichiarato dal senior — prompt injection in un allegato che usa `bash` per esfiltrare il workspace
o raggiungere la LAN/Tailnet — è **accettato dal proprietario del server**, sul presupposto che
gli utenti siano fidati (1–5) e che il container sia il confine.

Cosa resta valido e **non** cambia i poteri:

- ticket 137 (auth firmata per richiesta): toglie il replay del token statico, non toglie `apt`;
- ticket 130 (realpath symlink-safe, limite di scrittura): chiude escape banali dai tool;
- `SANDBOX_BASH=off`: interruttore d'emergenza globale, già esistente;
- ticket 119: un container per workspace, con limiti di memoria/CPU/PID.

Correzione documentale fatta insieme alla decisione: i commenti di `sandbox/Dockerfile` e
`docker-compose.yml` dicevano "nessun internet (rete internal)" mentre il sandbox è agganciato a
`egress`. Ora dicono il vero.
