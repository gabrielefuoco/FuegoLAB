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
  tabsAriaLabel: "Sezioni pannello YACA",
  tabHome: "Home",
  tabEsplora: "Esplora",
  profileSwitchError: "Impossibile cambiare il profilo attivo.",
  profileSwitching: "Cambio profilo…",
  stateTitle: "Stato home",
  stateLoading: "Carico lo stato della home…",
  stateError: "Impossibile caricare lo stato del profilo da YACA.",
  compiledLabel: "Compilata",
  notCompiledYet: "Mai compilata",
  compileOk: "ok",
  compileError: "errore",
  curaVersionLabel: "Cura",
  curaOperationsSingular: "operazione",
  curaOperationsPlural: "operazioni",
  signalsAfterLabel: "Segnali dopo",
  signalsAfterWarningSingular:
    "1 nuovo segnale dopo l'ultima compilazione: conviene ricompilare dalla chat.",
  signalsAfterWarningPlural: (count: number) =>
    `${count} nuovi segnali dopo l'ultima compilazione: conviene ricompilare dalla chat.`,
  installButton: "Installa in Stremio",
  installHideButton: "Nascondi URL",
  installLoading: "Recupero l'URL del manifest…",
  installError: "Impossibile recuperare l'URL del manifest Stremio.",
  installCopyLabel: "Copia URL manifest Stremio",
  installHint:
    "Apri Stremio e incolla questo URL nella barra di ricerca degli addon.",
  rowsTitle: "Righe della home",
  rowsLoading: "Carico le righe e i poster…",
  rowsError: "Impossibile caricare le righe da YACA.",
  rowsEmptyTitle: "Nessuna istantanea viva",
  rowsEmptyBody:
    "Questo profilo non ha ancora una home compilata. Chiedi a YACA in chat di compilare la prima istantanea.",
  rowsTruncatedNotice: (shown: number, total: number) =>
    `Mostrate le prime ${shown} righe su ${total}.`,
  rowOffBadge: "Spenta",
  rowOriginAgent: "Agente",
  rowOriginEngine: "Motore",
  rowPreviewErrorPrefix: "Anteprima non disponibile:",
  rowEmptyCards: "Nessun titolo in questa riga.",
  rowNoPosterFallback: "Senza poster",
  rowUntitled: "Titolo",
  explorePlaceholderTitle: "Esplora in arrivo",
  explorePlaceholderBody:
    "Qui potrai sfogliare i cataloghi del profilo (suggerimenti del grafo, watchlist e creazioni) e attivarli nella home.",
} as const;
