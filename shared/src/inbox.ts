import type { PendingAction } from "./hitl";
import type { RoutineRunDto } from "./routine";

/**
 * L'inbox del launcher (ticket 168): **una** rotta che risponde a «cosa mi sta aspettando?».
 *
 * Due cose eterogenee, un solo giro di rete: le azioni HITL in attesa in tutte le app e gli
 * ultimi run di routine. Il launcher non conosce i domini — legge questi DTO e disegna le
 * card con i renderer che i plugin dichiarano — quindi i DTO riusano quelli che esistono già
 * (`PendingAction`, `RoutineRunDto`) invece di inventare una seconda forma degli stessi dati.
 */

/**
 * Pagina di default e tetto. L'inbox è un riepilogo, non un archivio: il launcher chiede
 * una pagina piccola e cresce con «Mostra altri»; il tetto evita che una query senza
 * parametri diventi uno scarico di tutta la tabella.
 */
export const INBOX_DEFAULT_LIMIT = 20;
export const INBOX_MAX_LIMIT = 50;

/**
 * Un'azione in attesa, con l'agente che l'ha proposta. `agentId` sta sulla **chat**, non
 * sulla proposta: il DTO della chat lo porta già, qui si aggiunge perché il launcher deve
 * dire «Libri · Bibliotecario» senza una seconda chiamata.
 */
export interface InboxHitlItem extends PendingAction {
  agentId: string;
}

/** Un run di routine con il nome e il proprietario: «failed» da solo non dice nulla. */
export interface InboxRoutineRun extends RoutineRunDto {
  routineName: string;
  appId: string;
  agentId: string;
}

export interface InboxCounts {
  /**
   * HITL in attesa dell'utente in **tutte** le app. È lo stesso conteggio del pallino
   * della sidebar (`pendingCount`, cioè `status = 'pending'` per chat): i due numeri
   * vengono dalla stessa riga di tabella, quindi non possono divergere.
   */
  hitl: number;
  /** Run di routine dell'utente: totale, non solo quelli della pagina. */
  routineRuns: number;
}

/** Cosa ha chiesto il client: la pagina si legge da qui, non si tira a indovinare. */
export interface InboxPage {
  limit: number;
  hitlOffset: number;
  routineRunsOffset: number;
}

export interface InboxDto {
  hitl: InboxHitlItem[];
  routineRuns: InboxRoutineRun[];
  counts: InboxCounts;
  page: InboxPage;
}
