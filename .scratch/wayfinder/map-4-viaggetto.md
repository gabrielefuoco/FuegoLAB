# Mappa 4 — Viaggetto: il viaggio dentro FuegoLAB, e le istanze condivise

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `17x`

Nasce dal brainstorming del 2026-12-16 sulle skill e le app in `C:/Users/gabri/APP` che possono
diventare agenti di FuegoLAB. Prima per priorità: porta con sé le due fondamenta condivise (istanze
d'agente e condivisione).

## Destination

L'app **Viaggi** vive in FuegoLAB: un viaggio è un'**istanza d'agente con un nome** (clonata dal
Pianificatore) con il suo workspace, i suoi dati (giorni, tappe, documenti) e i suoi **membri**; due
persone organizzano lo stesso viaggio parlando con lo stesso agente e vedono gli stessi dati
sincronizzati. Sopravvive tutto il dominio di Viaggetto — i sedici tool, il gate di conferma, la
mappa, il CSV, la pagina pubblica — e spariscono Supabase, la sua auth, la RLS, il proxy Mistral e
la PWA duplicata.

## Notes

- **Da dove viene**: `C:/Users/gabri/APP/Other/viaggio/viaggetto` — PWA React + Supabase, quattro
  tabelle (`trips`, `days`, `stages`, `stage_documents`), un agente Mistral con 16 tool e
  `needsApproval`. Il dominio e i tool sono già scritti: si portano, non si inventano.
- **Le due fondamenta che questa mappa porta con sé**: le **istanze d'agente** (il "nome che
  sopravvive alla chat") e i **membri** (condivisione). Le istanze servono anche a Media, Studio e
  Delphi: la domanda se nascono qui o prima in solitaria è in *Not yet specified*.
- **Prima di toccare il codice**: `docs/spec/08-plugins.md` (contratto del plugin), il confine del
  plugin (oggi la scoping guard conosce solo il prefisso: con i membri deve conoscere **prefisso +
  istanza**), `server/src/core/workspace/paths.ts` (il workspace è **per agente**:
  `<DATA>/workspaces/<userId>/<agentId>` — è la ragione per cui clonare un agente dà un workspace
  nuovo per costruzione; per chat è solo la sessione Pi).
- **Cosa si butta**: Supabase (db + auth + RLS + signed URL), `services/supabaseClient.ts`, il proxy
  Mistral e il loop tool-calling (il turno lo fa il Core), la PWA duplicata (FuegoLAB è già PWA).
- **Cosa si porta**: le quattro tabelle, i 16 tool di `services/aiService.ts` (`search_places`,
  `calculate_route`, `optimize_day_route`, `fix_geocoding_for_day`, `generate_full_itinerary`, …), il
  gate `needsApproval` → HITL, `utils/spatialUtils.ts` (TSP), l'import CSV, la mappa Mapbox.
- Skill da consultare: `domain-modeling` per il vocabolario (viaggio/giorno/tappa/membro),
  `grilling` per i permessi, `ponytail` per non portare più di quello che serve.

## Decisions so far

Presa a monte, in brainstorming (2026-12-16), senza ticket:

- **Viaggetto si porta dentro come plugin**, non resta un'app a parte: è il port più economico
  (dominio, tool e gate esistono già) e la prova che FuegoLAB sa assorbire un'app esistente.
- **Un viaggio = un'istanza d'agente** clonata dal Pianificatore, con workspace e dati propri. Vale
  anche da soli ("duplico l'agente per avere un workspace ad hoc").
- **Creare un'istanza e invitare un membro sono due gesti separati**: la copia diverge, la
  condivisione converge. Non si confondono in un unico "clona".
- **Due agenti**: Pianificatore (scrive l'itinerario, tutto in proposta) e Guida (sola lettura).
- **La pagina pubblica con token resta** come vista in sola lettura della stessa istanza.

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **Le istanze nascono qui o prima in solitaria su un'altra app?** Le istanze d'agente servono anche
  a Media, Studio e Delphi. La domanda: introdurre prima l'istanza senza membri e validarla su
  un'app sola, o farla nascere qui già con i membri?
- **Chi può fare cosa in un'istanza condivisa**: chi conferma una proposta HITL (chiunque o solo il
  titolare), chi cancella l'istanza, chi paga i token (la chiave/quota del titolare).
- **La memoria fra due persone**: due chat distinte sulla stessa istanza scrivono gli stessi file e
  gli stessi dati — l'agente deve vedere cosa ha fatto l'altro? (la memoria Pi è per chat, i dati per
  istanza: la riga di semantica va decisa).
- **Vita di un membro**: uscire, essere rimosso, l'istanza che resta senza titolare, che succede
  alle chat dell'altro.
- **Notifiche**: "Marco ha aggiunto una tappa" → l'inbox del Core esiste già
  (`server/src/core/inbox`), manca la regola su cosa notifica.
- **L'offline in viaggio**: un turno dell'agente senza rete non esiste. La parte "in viaggio" resta
  dell'app (service worker, cache wallet) o si molla? Confine: l'agente è pre-partenza / in stanza.
- **Le API esterne diventano tool del plugin**: Mapbox, meteo, Wikipedia — chiavi per plugin e dove
  finiscono; il geocoding che oggi vive nel client, in FuegoLAB vive nel server.
- **Il wallet documenti**: bucket privato + signed URL → superficie File / allegati; ma il workspace
  viene dopo l'istanza — ordine da verificare.

## Out of scope

- **Supabase, la sua auth e la RLS**: si tengono solo come reperto; il Core ha già auth, SQLite e
  isolamento.
- **Il proxy Mistral e il loop tool-calling**: il turno è del Core, il modello è quello di FuegoLAB.
- **La PWA duplicata**: FuegoLAB è già PWA.
- **Un'app di viaggio "pubblica" con account per sconosciuti**: si parte da invito su un server
  self-hosted; niente marketplace né viaggi condivisi da sconosciuti.
- **Un servizio di prenotazione** (voli, hotel, pagamenti): fuori dal dominio attuale.
