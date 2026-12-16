# FuegoLAB

Piattaforma multi-agente self-hosted: un Core (chat, HITL, auth, workspace, sandbox) e plugin che
aggiungono app, agenti e dominio.

## Language

**Istanza**:
L'unità con un nome che l'utente crea per lavorare su qualcosa (un viaggio, una materia, una
raccolta): possiede i suoi dati, i suoi file e i suoi membri, e contiene uno o più agenti. È l'unità
di proprietà e di condivisione. L'app dichiara il nome dell'**istanza di default**: se c'è, nasce da
sola al primo uso (Libri → «La mia libreria», Fitness → «Palestra»); se non c'è, il rail parte vuoto
(Viaggi, Studio). Il «+» nel rail c'è sempre.
_Avoid_: spazio, progetto, clone, istanza di agente

**Definizione d'agente**:
Il tipo di agente messo a disposizione da un'app (prompt e strumenti), per esempio Pianificatore o
Guida. Sta nel codice del plugin: l'utente non la crea.
_Avoid_: template, tipo di agente

**Agente** (in un'istanza):
Una definizione d'agente legata a un'istanza, con il suo nome. Un'istanza ne ha uno o più; ognuno ha
le sue chat, mentre i dati e i file (il workspace) sono dell'istanza. La memoria dell'agente è per
chat.
_Avoid_: sotto-agente, ruolo

**Chat dell'istanza**:
Una conversazione fra i membri e un agente dell'istanza: la vedono tutti i membri, e ogni messaggio
porta il nome e l'avatar di chi l'ha scritto. Le proprie bolle stanno a destra, quelle degli altri
e dell'agente a sinistra.
_Avoid_: chat privata, thread

**`/human`**:
Un messaggio che non sveglia l'agente: resta nella chat e l'agente lo trova nello storico al
messaggio successivo.

**`@menzione`**:
Un messaggio che nomina un membro (`@nome`): lo notifica, e sveglia comunque l'agente.

**Membro**:
Una persona che ha accesso a un'istanza. Chi la crea ne è il **titolare**; gli altri sono aggiunti
dal titolare.
_Avoid_: partecipante, collaboratore, utente condiviso

**Titolare**:
Il membro che ha creato l'istanza: aggiunge e rimuove i membri. Una persona può essere titolare di
un'istanza e membro di un'altra. Non c'è un titolare che paga: il costo è di chi ospita, e si
condivide fra persone fidate.
_Avoid_: proprietario, owner, admin

**App**:
Il gruppo di agenti che si vede dalla home del launcher (Libri, Fitness, Viaggi). Più istanze della
stessa app convivono dentro la stessa app.

**Artefatto**:
Un documento prodotto dall'agente — markdown (che può contenere widget ed embed) o una pagina HTML —
che l'agente salva nelle viste con un tool che ne passa il **path**. Vive nel workspace, in una
cartella per obiettivo (es. `briefings/2026-12-16.md`), con il **frontmatter** in testa; la persona
se lo ritrova nella superficie Artefatti (raggruppata per cartella, filtrabile per proprietà) e
riceve una notifica se non sta guardando. L'agente può chiedere conferma (HITL) prima di salvarlo,
o salvarlo direttamente.
_Avoid_: pagina, file, spec, pin

**Proprietà** (frontmatter):
Le proprietà in testa al file di un artefatto, in YAML (stile Obsidian). Il Core ne definisce cinque
standard — `title`, `date`, `tags`, `status` (bozza / pubblicata), `order` (numero per le serie) —
e ogni app può aggiungerne di sue. **L'agente le scrive nel file, il Core le legge** (e le usa per
filtrare, ordinare, raggruppare).
_Avoid_: metadati, campi

**Fonte**:
Una sorgente iscritta all'app Briefing — un feed RSS/Atom o un canale YouTube — con un **tier**:
`importante` o `normale`. Ha un nome e si può accendere e spegnere.
_Avoid_: feed, canale, source

**Item**:
Un contenuto scaricato da una fonte (titolo, link, data, sommario), unico per guid o URL
normalizzato. È il materiale del Curatore; la persona non lo vede.
_Avoid_: articolo, notizia, entry

**Briefing**:
L'artefatto che il **Curatore** scrive ogni mattina con gli item del giorno, dopo aver riletto gli
ultimi briefing. Un solo agente per l'app Briefing.
_Avoid_: edizione, numero

**Pannello dell'agente**:
La vista nel pannello che appartiene a un agente: cambiando agente nel rail, il pannello cambia. Un
pannello condiviso fra più agenti è l'eccezione. Il workspace (file, artefatti) è comune a tutti
gli agenti dell'istanza, i tool sono dell'agente.
_Avoid_: scheda, tab, vista del plugin

**Catalogo** (Media):
L'insieme di brani e video che il motore di Media conosce, per `videoId` — lo stesso id per un video
e per la sua traccia musicale.

**Raccolta**:
Un insieme di brani o video con un nome; locale, con eventualmente un id remoto (una playlist su
YouTube Music).
_Avoid_: playlist (quando è quella locale), crate

**Proposta**:
Una modifica che l'agente vuole fare ai dati e che aspetta il sì di un membro (HITL): in Media,
creare/aggiungere/togliere in una raccolta o mettere/togliere un like. Alla conferma si applica,
all'annulla niente.
_Avoid_: azione, piano

**Segreto** (di un'istanza):
Un dato riservato che un plugin usa per conto di un'istanza — la sessione di YouTube Music, una
chiave API. Lo dichiara il plugin, lo custodisce il Core (cifrato), lo scrive solo il titolare dal
pannello; non è mai visibile al client, al prompt né ai log.
_Avoid_: chiave, password, cookie

**Notifica**:
Un avviso per una persona, con memoria (letto / non letto), generato da un fatto che la riguarda:
una menzione in una chat, un artefatto salvato dall'agente, una proposta HITL dell'agente,
l'aggiunta o la rimozione da un'istanza. Ha un collegamento a ciò di cui parla; si vede nell'inbox
del launcher (solo il giorno corrente), in un pallino nel rail/chat e come Web Push.
_Avoid_: avviso, alert, messaggio di sistema

**Presenza**:
Lo stato di chi ha una vista in primo piano in questo momento — app, istanza, chat, artefatto —
comunicato al server con un battito del client. Con presenza su una cosa, le notifiche su quella
cosa non si generano.
_Avoid_: online, watching, focus
