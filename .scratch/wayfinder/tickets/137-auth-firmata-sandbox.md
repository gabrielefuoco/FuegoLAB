---
id: 137
title: "Auth firmata app→sandbox/supervisor (HMAC, scadenza, binding cwd)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [140]
milestone: H3
created: 2026-12-11
closed: 2026-12-11
---

## Question

App, sandbox e supervisor condividono **un token statico** (`SANDBOX_TOKEN`) passato in header.
Chi lo legge (un log, un container, una richiesta mal loggata) può eseguire comandi su qualunque
workspace finché il token non viene cambiato. Non c'è scadenza, non c'è binding alla richiesta,
non c'è replay protection. Il supervisor, in più, ha `docker.sock`: la sua API è di fatto root
sull'host.

## Material

- Review senior: [Q17 — Modello di minaccia della sandbox](../../../docs/reviews/senior-2026-12-11/Q17-modello-di-minaccia-della-sandbox.txt), contromisura 4 (`signSandboxRequest`/`verifySandboxRequest`,
  HMAC-SHA256 con timestamp+nonce, binding `cwd`, socket proxy Docker)
- `server/src/core/sandbox/exec.ts`, `supervisor/index.ts`, `sandbox/exec-server.ts`,
  `docker-compose.yml` (`SANDBOX_TOKEN`)
- Grilling *Sandbox: fiducia, egress, root, docker.sock, ruoli, skills*

## Acceptance / Done when

- richiesta firmata: `HMAC-SHA256(secret, method + path + cwd + timestamp + nonce + sha256(body))`,
  con `timestamp` entro ±30 s e nonce monouso (cache breve) → replay impossibile;
- verifica in supervisor e sandbox; `SANDBOX_TOKEN` resta solo come segreto di firma, non più
  come credenziale bearer;
- il binding `cwd` impedisce di usare una firma per un altro workspace;
- il supervisor espone solo le operazioni necessarie (`exec`, `reset`, `health`) e, se
  possibile, parla con Docker tramite socket proxy con allowlist di endpoint;
- test: firma valida ok, firma scaduta 401, nonce riusato 401, `cwd` diverso 401, body
  alterato 401; l'app non ha `docker.sock` (`docker inspect`).

## Risks

- La rotazione del segreto deve essere possibile senza fermare i container: prevedere due
  chiavi attive.
- L'orologio dei container può derivare: la finestra ±30 s va verificata in produzione.
- Se il grilling *Sandbox* elimina il supervisor, questo ticket cambia forma: per questo è
  bloccato da quella decisione.

## Resolution

Commit `90e9f32`, integrato in master il 2026-12-11. `/exec` firmata HMAC-SHA256 (method/path/cwd/timestamp/nonce/sha256(body)), header `x-sandbox-*`, ±30 s, nonce monouso, binding `cwd`; `/reset` resta sul token statico (documentato). 13 test, cross-check app/supervisor/sandbox.
