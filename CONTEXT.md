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
