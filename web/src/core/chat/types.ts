import type { ComponentType } from "react";
import type { AgentMeta, AppId, ChatSummary } from "@fuegolab/shared/apps";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { HitlRendererEntry } from "@/core/hitl/types";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";

export interface ChatHeaderControls {
  newChat: () => void;
  /**
   * Le azioni sulla singola chat. Vivono qui perché la lista delle chat è **dati di questo
   * componente**: la cornice la mostra ma non la possiede, e due letture della stessa lista
   * divergono sempre. `null` = nessuna chat aperta.
   */
  renameChat: (chatId: string, title: string) => Promise<void>;
  toggleArchiveChat: (chatId: string) => Promise<void>;
  deleteChat: (chatId: string) => Promise<void>;
  /**
   * Apre una chat precisa: lo chiede la sidebar, che parla all'URL. `null` = nessuna chat
   * aperta (cambio agente: la chat di un altro agente non resta a schermo).
   */
  selectChat: (chatId: string | null) => void;
  title: string | null;
  contextLabel: string | null;
}

/**
 * Quello che la sidebar deve sapere della chat, e che solo la chat sa: la cronologia con i
 * suoi stati. Tiene solo **dati** (niente callback): la cornice lo salva in uno stato e lo
 * passa alla sidebar, i comandi viaggiano in `controlsRef`.
 */
export interface ChatShellSnapshot {
  chats: ChatSummary[];
  activeChatId: string | null;
  /** Chat con un turno in corso adesso: la sua riga nella sidebar porta lo spinner. */
  streamingChatId: string | null;
}

/**
 * L'agente come lo conosce la chat: il contratto condiviso più l'**icona** che il plugin
 * dichiara nel manifest (ticket 173: l'avatar dell'agente nella bolla, stile Telegram).
 */
export type ChatAgentMeta = AgentMeta & {
  icon?: ComponentType<{ className?: string }>;
};

export interface ChatWorkspaceProps {
  appId: AppId;
  /**
   * L'istanza attiva (ticket 175): le chat nascono **nell'istanza** e l'elenco è filtrato
   * su di essa. Assente = comportamento storico (il server usa il default dell'app).
   */
  instanceId?: string | null;
  agents: ChatAgentMeta[];
  /**
   * L'agente scelto dalla cornice (URL, chat aperta o memoria). È lui che riceve
   * «Nuova chat» e i prompt esterni senza `agentId`; se la chat aperta è di un altro
   * agente, la cornice la cambia passando da `selectChat`.
   */
  activeAgentId?: string | null;
  /**
   * Solo la parte d'agente che sta **nell'URL** (`/app/a/<id>`): quando cambia per una
   * navigazione (indietro/avanti, URL incollato) una chat di un altro agente non deve
   * restare a schermo. Separato da `activeAgentId`, che è una conseguenza della chat e
   * quindi cambia *dopo* aver creato o aperto una chat.
   */
  routeAgentId?: string | null;
  hitlRenderers: Record<string, HitlRendererEntry<any>>;
  pendingDraft?: {
    text: string;
    /**
     * Per chi è il testo. Valorizzato dal plugin quando la richiesta nasce da una vista
     * di dominio (`FitnessApp`: la scheda Dieta parla al dietista). Senza, vale l'agente
     * attivo. È vivo: lo legge il ramo `forceNewChat` qui sotto.
     */
    agentId?: string;
    forceNewChat?: boolean;
    /**
     * `true` = il messaggio parte subito dopo il prefill, come se la persona avesse premuto
     * Invio (ticket 187: «Genera adesso» del pannello Fonti). Default `false`: il testo resta
     * nel composer e si può correggere prima di inviare.
     */
    send?: boolean;
    nonce: number;
  };
  onActionsCommitted?: (committed: PendingAction[]) => void;
  showLauncherButton?: boolean;
  /** Nasconde la barra interna: il workspace la sostituisce con la sua. */
  headerless?: boolean;
  /**
   * La cornice ha nascosto la chat (`hidden` + `inert`) perché davanti c'è un'altra
   * superficie. La chat resta montata, ma alcune misure del DOM (l'altezza del composer)
   * valgono zero finché è nascosta: chi le usa deve rifarle quando torna a schermo.
   */
  surfaceHidden?: boolean;
  /**
   * Chat da aprire per prima. Viene dall'URL (`/books/chat/<id>`): indietro/avanti e il
   * refresh devono riaprire quella, non l'ultima.
   */
  initialChatId?: string | null;
  /** Stato per la sidebar: la cronologia resta qui, la cornice la disegna. */
  onShellSnapshot?: (snapshot: ChatShellSnapshot) => void;
  /**
   * Una chat **creata qui dentro** (dal composer, da un prompt esterno o dal tasto «Nuova
   * chat»): solo adesso la cornice deve scriverne l'id nell'URL. Non è un effetto su
   * «activeChatId cambia», è un evento — ed è il motivo per cui URL e stato non si rincorrono.
   */
  onChatActivated?: (chatId: string) => void;
  /**
   * Sorgenti dati delle `Query(...)` dei widget: si costruiscono in
   * `core/widgets/toolProvider.ts` a partire da `capabilities.ui.queries` del plugin.
   * Assente = i widget non leggono dati a runtime.
   */
  toolProvider?: WidgetToolProvider;
  /** Ponte per i comandi che vivono nella cornice (sidebar, top bar). */
  controlsRef?: { current: ChatHeaderControls | null };
}
