export const MAIN_HELP = `pos — CLI Personal OS per agenti AI e terminale

Uso:
  pos <gruppo> <comando> [opzioni]
  pos <gruppo> --help

Gruppi disponibili:
  auth    Gestione credenziali e token API (~/.config/pos/credentials.json)
  gym     Esercizi, suggerimenti carico, log serie e metriche palestra
  diet    Stato nutrizionale, check-in, ricerca alimenti e calcolo ricette
  books   Libreria personale

Opzioni globali:
  --json          Output JSON puro su stdout (nessun testo umano)
  --url <url>     Sovrascrive URL server (default: POS_URL o mate)
  -h, --help      Mostra questo aiuto`;

export const GROUP_HELP: Record<string, string> = {
  auth: `pos auth — Autenticazione con token API

Comandi:
  pos auth login --token pos_... [--url <https://...>] [--json]
      Salva URL e token in ~/.config/pos/credentials.json (permessi 600).
  pos auth status
      Non implementato (GET /api/tokens richiede sessione cookie, no whoami).
  pos auth logout [--json]
      Rimuove ~/.config/pos/credentials.json.`,

  gym: `pos gym — Palestra (route /api/fitness/*)

Comandi:
  pos gym exercises [--muscle <m>] [--q <testo>] [--include-archived] [--json]
  pos gym history [--exercise <id>] [--limit <n>] [--json]   (not implemented)
  pos gym suggest --exercise <id> [--variant <id>] [--workout <id>] [--json]
  pos gym log-set --workout <id> (--exercise <id> | --workout-exercise <id>)
      --weight <kg> --reps <n> [--variant <id>] [--rpe <n>]
      [--set-type warmup|working|backoff|amrap] [--json]
  pos gym metrics [--group <m>] [--exercise <id>] [--window <Nd|N>] [--json]`,

  diet: `pos diet — Nutrizione e alimenti (route /api/fitness/*)

Comandi:
  pos diet status [--date <YYYY-MM-DD|today>] [--json]
  pos diet checkin --weight <kg> [--bf <pct>] [--waist <cm>]
      [--energy <1-5>] [--date <YYYY-MM-DD>] [--notes <testo>] [--json]
  pos diet search [<query>] [--q <query>] [--barcode <code>]
      [--category <cat>] [--prep-state raw|cooked] [--limit <n>] [--json]
  pos diet recipe calc --file <recipe.json> [--target-kcal <n>]
      [--gram-step <n>] [--save --name <n> --meal-slot breakfast|snack|lunch|dinner]
      [--json]`,

  books: `pos books — Libreria personale (route /api/books)

Comandi:
  pos books list [--status read|to_read|all] [--q <testo>]
      [--min-rating <n>] [--json]`,
};
