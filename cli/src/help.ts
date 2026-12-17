export const MAIN_HELP = `fuego — CLI FuegoLAB per agenti AI e terminale

Uso:
  fuego <gruppo> <comando> [opzioni]
  fuego <gruppo> --help

Gruppi disponibili:
  auth      Gestione credenziali e token API (~/.config/fuegolab/credentials.json)
  agent     Far lavorare un agente da uno script, e leggere l'esito
  gym       Esercizi, suggerimenti carico, log serie e metriche palestra
  diet      Stato nutrizionale, check-in, ricerca alimenti e calcolo ricette
  books     Libreria personale
  instances Elenca le proprie istanze (titolare o membro) e i loro id

Opzioni globali:
  --json              Output JSON puro su stdout (nessun testo umano)
  --url <url>         Sovrascrive URL server (default: FUEGO_URL o mate)
  --instance <nome|id> Istanza su cui operare (default: quella di default dell'app)

Credenziali: ~/.config/fuegolab/credentials.json (da `fuego auth login`), oppure
l'ambiente FUEGO_TOKEN (token) e FUEGO_URL (server). Non c'è un flag --token.
  -h, --help          Mostra questo aiuto`;

export const GROUP_HELP: Record<string, string> = {
  agent: `fuego agent — la porta locale per gli script (ticket 151)

Comandi:
  fuego agent run "<app>/<agente>" "<testo>" [--wait] [--json]
      [--id <chiave>] [--timeout <s>] [--url <url>]

  Senza --wait esce appena il messaggio è accodato (202 + deliveryId).
  Con --wait legge il delivery fino alla fine e stampa l'answer.
  --id è la retry key: lo stesso id, entro 24h, è lo stesso delivery.
  --timeout scade l'attesa (default 120s), mai il turno: il lavoro continua.

Exit code:
  0  fatto                     3  l'agente aspetta una persona
  1  turno fallito/rifiutato    4  timeout dell'attesa (il lavoro continua)
  2  uso sbagliato              5  host non in esecuzione (o AUTOMATION=off)

Richiede AUTOMATION=on sul server: senza, la porta risponde 404.`,

  auth: `fuego auth — Autenticazione con token API

Comandi:
  fuego auth login --token fuego_... [--url <https://...>] [--json]
      Salva URL e token in ~/.config/fuegolab/credentials.json (permessi 600).
  fuego auth status
      Non implementato (GET /api/tokens richiede sessione cookie, no whoami).
  fuego auth logout [--json]
      Rimuove ~/.config/fuegolab/credentials.json.`,

  gym: `fuego gym — Palestra (route /api/fitness/*)

Comandi:
  fuego gym exercises [--muscle <m>] [--q <testo>] [--include-archived] [--json]
  fuego gym history [--exercise <id>] [--limit <n>] [--json]   (not implemented)
  fuego gym suggest --exercise <id> [--variant <id>] [--workout <id>] [--json]
  fuego gym log-set --workout <id> (--exercise <id> | --workout-exercise <id>)
      --weight <kg> --reps <n> [--variant <id>] [--rpe <n>]
      [--set-type warmup|working|backoff|amrap] [--json]
  fuego gym metrics [--group <m>] [--exercise <id>] [--window <Nd|N>] [--json]`,

  diet: `fuego diet — Nutrizione e alimenti (route /api/fitness/*)

Comandi:
  fuego diet status [--date <YYYY-MM-DD|today>] [--json]
  fuego diet checkin --weight <kg> [--bf <pct>] [--waist <cm>]
      [--energy <1-5>] [--date <YYYY-MM-DD>] [--notes <testo>] [--json]
  fuego diet search [<query>] [--q <query>] [--barcode <code>]
      [--category <cat>] [--prep-state raw|cooked] [--limit <n>] [--json]
  fuego diet recipe calc --file <recipe.json> [--target-kcal <n>]
      [--gram-step <n>] [--save --name <n> --meal-slot breakfast|snack|lunch|dinner]
      [--json]`,

  books: `fuego books — Libreria personale (route /api/books)

Comandi:
  fuego books list [--status read|to_read|all] [--q <testo>]
      [--min-rating <n>] [--instance <nome|id>] [--json]

  --instance <nome|id> sceglie l'istanza; senza, quella di default dell'app.`,

  instances: `fuego instances — Le proprie istanze (ticket 210)

Comandi:
  fuego instances [--app <id>] [--json]
      Elenca id, app, nome e ruolo (owner|member) delle istanze di cui si è membri.

  Sui comandi che toccano dati (books, gym, diet, agent) l'opzione
  --instance <nome|id> sceglie l'istanza; senza, vale quella di default dell'app.`,
};
