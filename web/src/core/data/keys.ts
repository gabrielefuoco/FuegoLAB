/**
 * Le chiavi di React Query: **sempre** per utente (e per app quando la cosa è dell'app).
 *
 * Perché non una chiave costante come `["books", "library"]`: la cache vive nel browser e
 * sopravvive al logout. Con una chiave costante due account sullo stesso telefono
 * finiscono sulla stessa voce di cache, e il secondo vede i libri del primo finché la
 * richiesta non torna. Mettendo `userId` nella chiave, cambiare account cambia la chiave:
 * la cache del primo utente resta dov'è (e `queryClient.clear()` alla fine della sessione
 * la butta), ma nessuno la legge per sbaglio.
 *
 * Il primo segmento della chiave è la **famiglia** (`books`, `fitness`, `artifacts`,
 * `chat`): serve a invalidare un intero gruppo partendo dalla famiglia più l'utente, che
 * è esattamente quello che fanno `invalidateApp` e `useSurfaceRefresh`.
 */

/** Utente non ancora noto (sessione in caricamento): segnaposto esplicito, non `undefined`. */
export const ANON_USER = "anon";

export const booksKeys = {
  /** Tutta la libreria dell'utente. */
  root: (userId: string) => ["books", userId] as const,
  library: (userId: string) => ["books", userId, "library"] as const,
};

export const artifactsKeys = {
  /** Gli artefatti di tutti gli utenti… di uno solo. */
  root: (userId: string) => ["artifacts", userId] as const,
  /** Gli artefatti **in questa app** (tutte le istanze): è il prefisso che si invalida. */
  byApp: (userId: string, appId: string) =>
    ["artifacts", userId, "app", appId] as const,
  /**
   * Gli artefatti di **una** istanza (ticket 182): un artefatto è dell'istanza, e due
   * istanze della stessa app non si contendono la cache.
   */
  byInstance: (userId: string, appId: string, instanceId: string) =>
    ["artifacts", userId, "app", appId, instanceId] as const,
  /** Il contenuto (il file) di un artefatto aperto. */
  content: (userId: string, artifactId: string) =>
    ["artifacts", userId, "artifact", artifactId, "content"] as const,
};

export const chatKeys = {
  root: (userId: string) => ["chat", userId] as const,
  /** Elenco chat dell'app, per istanza (finestra di storico): `instanceId` null = tutte. */
  chats: (userId: string, appId: string, instanceId: string | null = null) =>
    ["chat", userId, "chats", appId, instanceId] as const,
  /** Le chat recenti della Home (D11 / T09): tutte le app, dalla più recente. */
  recent: (userId: string) => ["chat", userId, "recent"] as const,
  /** Messaggi di una chat: la chiave che l'SSE e le conferme HITL invalidano. */
  messages: (userId: string, chatId: string) =>
    ["chat", userId, "messages", chatId] as const,
  /**
   * La **pagina più recente** dei messaggi (ticket 159, voce 5): l'unica che si rilegge da
   * sola — focus, invalidazione, polling del turno in corso.
   */
  messagesLatest: (userId: string, chatId: string) =>
    ["chat", userId, "messages", chatId, "latest"] as const,
};

/**
 * Le istanze dell'app (ticket 175 e 176): per utente e per app, come il resto. La
 * creazione e ogni modifica del titolare invalidano questa chiave e il rail si rilegge da
 * solo. `members` è la lista dei membri di una singola istanza; `users` gli utenti
 * registrati sul server, da cui si sceglie chi aggiungere.
 */
/**
 * Le **app fissate in Home** (D11 / T09): per utente, come il resto. `list` è la lista
 * ordinata degli id (`created_at` crescente), la stessa forma che risponde il server.
 */
export const pinsKeys = {
  root: (userId: string) => ["pins", userId] as const,
  list: (userId: string) => ["pins", userId, "list"] as const,
};

export const instancesKeys = {
  root: (userId: string) => ["instances", userId] as const,
  byApp: (userId: string, appId: string) =>
    ["instances", userId, "app", appId] as const,
  members: (userId: string, instanceId: string) =>
    ["instances", userId, "members", instanceId] as const,
  /** I segreti dichiarati di un'istanza (ticket 208): chiavi e stato, mai i valori. */
  secrets: (userId: string, instanceId: string) =>
    ["instances", userId, "secrets", instanceId] as const,
  users: (userId: string) => ["users", userId] as const,
};

/**
 * Le **notifiche** (ticket 192): la lista di oggi, le preferenze per tipo e le azioni HITL
 * in attesa (riusate dal popup per le card HITL). Tutto per utente, come il resto.
 */
export const notificationsKeys = {
  root: (userId: string) => ["notifications", userId] as const,
  list: (userId: string) => ["notifications", userId, "list"] as const,
  preferences: (userId: string) => ["notifications", userId, "preferences"] as const,
  pendingHitl: (userId: string) => ["notifications", userId, "pending-hitl"] as const,
};

/**
 * Le **pagine vecchie** di una chat stanno in una famiglia a parte (ticket 159, voce 5):
 * nessuno le polla, non si rileggono al focus e non le tocca l'invalidazione della chat —
 * un refetch con 5 pagine caricate costa 1 richiesta, non 5. Si chiedono solo con «Carica
 * precedenti».
 */
export const chatHistoryKeys = {
  root: (userId: string) => ["chat-history", userId] as const,
  older: (userId: string, chatId: string, cursor: string) =>
    ["chat-history", userId, chatId, cursor] as const,
};

/**
 * Le chiavi del fitness, **risolte** per utente e (quando nota) per istanza:
 * senza `instanceId` restituisce il prefisso dell'utente (`["fitness", userId]`), così
 * `surfaceRoots` invalida tutte le istanze insieme.
 */
export function fitnessKeys(userId: string, instanceId?: string | null) {
  const id = instanceId?.trim();
  const base = id
    ? (["fitness", userId, "instance", id] as const)
    : (["fitness", userId] as const);
  return {
    root: base,
    profileCompleteness: [...base, "profile", "completeness"] as const,
    exercises: [...base, "exercises"] as const,
    templates: [...base, "templates"] as const,
    activeWorkout: [...base, "workouts", "active"] as const,
    todaySchedule: [...base, "workouts", "today"] as const,
    completedWorkouts: [...base, "workouts", "completed"] as const,
    plannedWorkouts: [...base, "workouts", "planned"] as const,
    workoutDetail: (workoutId: string) =>
      [...base, "workouts", "detail", workoutId] as const,
    metrics: (windowDays: number) =>
      [...base, "metrics", windowDays] as const,
    nutritionState: [...base, "nutrition-state"] as const,
    checkins: [...base, "checkins"] as const,
    activePlan: [...base, "plans", "active"] as const,
    recipes: [...base, "recipes"] as const,
    vbtStatus: (workoutExerciseId: string) =>
      [...base, "vbt", "status", workoutExerciseId] as const,
    vbtCapture: (captureId: string) =>
      [...base, "vbt", "capture", captureId] as const,
  };
}

/**
 * Le superfici della cornice. Una superficie si rilegge quando diventa attiva.
 * Il terzo pannello è **artifacts** (ticket 183): i File non sono una superficie.
 */
export type Surface = "chat" | "libreria" | "artifacts";

/** `chatHistoryKeys` non è in `surfaceRoots`: le pagine vecchie non si rileggono quando la
 * superficie torna visibile (si vedano i commenti su `chatHistoryKeys`). */

/**
 * Quali famiglie rifare quando una superficie diventa attiva.
 *
 * `libreria` comprende libri e fitness: sono i due pannelli che mostrano «i dati
 * dell'app». Se un plugin nuovo ha un pannello con dati propri, aggiunge qui la sua
 * famiglia (una riga) invece di rifare le query a mano.
 */
export function surfaceRoots(
  userId: string,
  surface: Surface,
): readonly (readonly unknown[])[] {
  switch (surface) {
    case "chat":
      return [chatKeys.root(userId)];
    case "libreria":
      return [booksKeys.root(userId), fitnessKeys(userId).root];
    case "artifacts":
      return [artifactsKeys.root(userId)];
  }
}

/** `true` se la chiave contiene l'utente: serve ai test e alle revisioni. */
export function keyHasUser(key: readonly unknown[], userId: string): boolean {
  return key.includes(userId);
}
