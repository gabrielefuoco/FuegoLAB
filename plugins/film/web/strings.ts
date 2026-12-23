/**
 * Stringhe UI in italiano del plugin YACA (`film`).
 *
 * Tenute nel pacchetto del plugin per non modificare `web/src/core/i18n/strings.it.ts`.
 */
export const FILM_STRINGS = {
  appName: "YACA",
  appTagline: "Film, serie e cura della home di Stremio",
  defaultInstanceName: "Cinema",
  panelLabel: "YACA",
  agentName: "YACA",
  agentDescription:
    "Ti aiuta a curare i profili dell'account YACA, le righe di Stremio e cosa guardare.",
  starter1: "Mostrami i profili del mio account YACA",
  starter2: "Come funziona il collegamento con Stremio?",
  starter3: "Che tipi di profilo posso usare?",
  instanceLoading: "Carico l'istanza Cinema…",
  noInstance: "Nessuna istanza YACA attiva.",
  statusLoading: "Verifico il collegamento con YACA…",
  statusErrorTitle: "Collegamento YACA non disponibile",
  connectTitle: "Collega YACA",
  connectSubtitle:
    "Accedi una sola volta con le tue credenziali Stremio: il server ottiene un token revocabile da YACA e non conserva né email né password.",
  emailLabel: "Email Stremio",
  emailPlaceholder: "nome@esempio.it",
  passwordLabel: "Password Stremio",
  passwordPlaceholder: "Password del tuo account Stremio",
  connectSubmit: "Collega YACA",
  connectLoading: "Collegamento in corso…",
  connectValidationError: "Inserisci sia l'email sia la password di Stremio.",
  connectSaveSecretError:
    "YACA ha autorizzato l'accesso ma il salvataggio del token nell'istanza è fallito.",
  memberReadOnly:
    "Solo il titolare dell'istanza può collegare o disconnettere l'account YACA.",
  connectedBadge: "Collegato",
  serverLabel: "Server",
  profilesTitle: "Profili dell'account",
  profilesEmpty: "Nessun profilo trovato su questo account YACA.",
  profileActive: "Attivo",
  profileTypeGenerale: "generale",
  profileTypeAnime: "anime",
  profileTypeBambini: "bambini",
  refreshButton: "Aggiorna",
  retryButton: "Riprova",
  disconnectButton: "Disconnetti",
  disconnectLoading: "Disconnessione…",
  disconnectFallbackWarning:
    "La revoca remota su YACA non è andata a buon fine, ma il token locale è stato rimosso.",
  disconnectError:
    "Impossibile rimuovere il token locale dell'istanza.",
  reconnectHint:
    "Puoi provare ad aggiornare lo stato oppure disconnettere il token locale e ricollegare l'account.",
} as const;
