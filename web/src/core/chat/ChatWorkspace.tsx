import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Check,
  Loader2,
  Paperclip,
  Plus,
  Send,
  Square,
} from "lucide-react";
import type {
  AttachmentDto,
  ChatMessageDto,
  ChatSummary,
} from "@fuegolab/shared/apps";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { ChatQueueItemDto, ChatQueueSnapshot } from "@fuegolab/shared/queue";
import { HitlCarousel } from "@/core/hitl/HitlCarousel";
import { AssistantBody } from "@/core/widgets/AssistantBody";
import {
  chatHistoryKeys,
  chatKeys,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import {
  clearArtifactDraft,
  getArtifactDraft,
  subscribeArtifactDraft,
} from "@/core/artifacts/chatDraft";
import { hasWidget } from "@/core/widgets/splitFences";
import type { WidgetAction } from "@/core/widgets/types";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";
import { cn } from "@/core/ui/cn";
import { t } from "@/core/i18n/strings.it";
import { LauncherButton } from "@/core/launcher/LauncherButton";
import { AttachmentPill } from "@/core/attachments/AttachmentPill";
import { uploadAttachment } from "@/core/attachments/api";
import { ATTACHMENT_ACCEPT } from "@fuegolab/shared/attachments";
import {
  Button,
  CopyButton,
  IconButton,
  useToast,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { Trace } from "@/core/ui/shadcn/trace";
import {
  formatContextTokens,
  hasActiveStreamPart,
  type StreamPart,
} from "./chatState";
import {
  fetchMessagesPage,
  groupActionsByTurn,
  MessagesFetchError,
  type MessagesPage,
} from "./messagesApi";
import {
  ChatApiError,
  createChatApi,
  deleteChatApi,
  fetchChatList,
  patchChatApi,
} from "./chatListApi";
import type { ChatWorkspaceProps } from "./types";
import { useChatStream } from "./useChatStream";
import { QueueInspector } from "./QueueInspector";
import { ChatAvatar } from "./ChatAvatar";
import { MentionText } from "./MentionText";
import {
  buildGroups,
  CompactionDivider,
  StepsBlock,
  ToolStepTraceLine,
} from "./StreamSteps";
// Movimento della chat (entrate, disclosure dei passi, morph del composer): vocabolario
// chiuso in un foglio suo, che rispetta `prefers-reduced-motion`. Vedi chat-motion.css.
import "./chat-motion.css";

/** `prefers-reduced-motion: reduce`: lo scroll animato diventa istantaneo. */
function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface LocalChatMessage extends ChatMessageDto {
  steerNote?: string;
}

/** Lista chat vuota **stabile**: `chatsQuery.data ?? EMPTY_CHATS` non crea un array nuovo a ogni render. */
const EMPTY_CHATS: ChatSummary[] = [];

/** Ogni quanto si rilegge la chat mentre un turno gira sul server senza stream. */
const TURN_POLL_MS = 3000;
/**
 * Ogni quanto si rilegge la chat finché ci sono azioni HITL in attesa: la decisione può
 * arrivare da un'altra porta (API, altra finestra, notifica) e questa chat non riceve
 * nessun evento — senza un polling leggero la card resterebbe «in attesa» fino al reload.
 */
const PENDING_POLL_MS = 4000;
/** Massimo di auto-riparazioni consecutive per widget rotti nella stessa chat. */
const MAX_WIDGET_AUTO_REPAIRS = 2;

/** Unisce gli allegati salvati a quelli annunciati durante il turno, senza duplicati. */
function mergeAttachments(
  saved: AttachmentDto[] | undefined,
  live: AttachmentDto[] | undefined,
): AttachmentDto[] {
  const byId = new Map<string, AttachmentDto>();
  for (const file of [...(saved ?? []), ...(live ?? [])]) byId.set(file.id, file);
  return [...byId.values()];
}

function AssistantTurnContent({
  idPrefix,
  parts,
  content,
  toolSummary,
  isStreaming,
  isWaiting,
  steerNotice,
  actionsSlot,
  deliveredSlot,
  onWidgetAction,
  onWidgetRepair,
  onWidgetAutoRepair,
  onWidgetSuccess,
  toolProvider,
}: {
  idPrefix: string;
  parts?: StreamPart[] | null;
  content: string;
  toolSummary?: Array<{ toolName: string; ok: boolean }> | null;
  isStreaming: boolean;
  isWaiting?: boolean;
  steerNotice?: string | null;
  /** Azioni discrete del messaggio (copia), rese in coda alla scheda. */
  actionsSlot?: ReactNode;
  /** File consegnati dall'agente: allegati scaricabili dentro la scheda. */
  deliveredSlot?: ReactNode;
  /** Azione di un widget (bottone o form): diventa un turno utente. */
  onWidgetAction?: (action: WidgetAction) => void;
  /** Widget non parsato: si manda un turno di riparazione. */
  onWidgetRepair?: (error: string) => void;
  /** Auto-riparazione silenziosa alla prima rottura di uno spec chiuso. */
  onWidgetAutoRepair?: (error: string) => boolean;
  /** Segnala che un widget si è disegnato senza errori. */
  onWidgetSuccess?: () => void;
  /** Sorgenti dati delle `Query(...)` dello spec: vedi `toolProvider.ts`. */
  toolProvider?: WidgetToolProvider;
}) {
  const hasParts = Boolean(parts && parts.length > 0);
  const containsWidget =
    parts?.some((part) => part.kind === "text" && hasWidget(part.text)) ?? hasWidget(content);
  const showWaiting = Boolean(
    isStreaming && isWaiting && (!parts || !hasActiveStreamPart(parts)),
  );

  return (
    <div className="min-w-0">
      <div
        className={cn(
          "relative min-w-0 space-y-3 text-body text-primary",
          // D5: il messaggio dell'agente è **nudo sul canvas**, senza superficie né ombra.
          // Con un widget il padding orizzontale su desktop lascia respiro attorno alla card;
          // la prosa resta dentro la misura di lettura.
          containsWidget
            ? "px-0 py-1 md:px-2 md:py-2"
            : "max-w-[var(--reading-column)]",
        )}
      >
      {hasParts ? (
        buildGroups(parts!, idPrefix).map((group) =>
          group.type === "compaction" ? (
            <CompactionDivider key={group.key} part={group.part} />
          ) : group.type === "text" ? (
            <AssistantBody
              key={group.key}
              text={group.text}
              isStreaming={isStreaming}
              {...(onWidgetAction ? { onAction: onWidgetAction } : {})}
              {...(onWidgetRepair ? { onRepair: onWidgetRepair } : {})}
              {...(onWidgetAutoRepair ? { onAutoRepair: onWidgetAutoRepair } : {})}
              {...(onWidgetSuccess ? { onWidgetSuccess } : {})}
              {...(toolProvider ? { toolProvider } : {})}
            />
          ) : (
            <StepsBlock
              key={group.key}
              entries={group.entries}
              isStreaming={isStreaming}
            />
          ),
        )
      ) : (
        <>
          {toolSummary && toolSummary.length > 0 && (
            <Trace>
              {toolSummary.map((tool, i) => (
                <ToolStepTraceLine
                  key={`${idPrefix}-legacy-tool-${i}`}
                  label={tool.toolName}
                  status={tool.ok ? "done" : "error"}
                />
              ))}
            </Trace>
          )}
          {content && (
            <AssistantBody
              text={content}
              isStreaming={isStreaming}
              {...(onWidgetAction ? { onAction: onWidgetAction } : {})}
              {...(onWidgetRepair ? { onRepair: onWidgetRepair } : {})}
              {...(onWidgetAutoRepair ? { onAutoRepair: onWidgetAutoRepair } : {})}
              {...(onWidgetSuccess ? { onWidgetSuccess } : {})}
              {...(toolProvider ? { toolProvider } : {})}
            />
          )}
        </>
      )}

      {showWaiting && (
        <div className="chat-enter-fade flex items-center gap-2 text-meta italic text-muted">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          <span>{t("chat.thinkingWait")}</span>
        </div>
      )}

      {steerNotice && (
        <div className="chat-enter-fast inline-flex items-center gap-2 rounded-control border border-subtle bg-surface px-2 py-1 text-micro text-accent-ink">
          <Check className="h-3 w-3" />
          {steerNotice}
        </div>
      )}

        {deliveredSlot}
      </div>
      {/*
       * Le azioni stanno **fuori** dalla bolla. Prima erano dentro con `opacity: 0` in attesa
       * dell'hover: invisibili, ma con `mt-2` e l'altezza del bottone occupavano ~40 px, e una
       * bolla da una parola era alta 85. Fuori, la bolla torna a misurare il suo testo.
       */}
      {actionsSlot}
    </div>
  );
}

/**
 * Le azioni HITL vivono **fuori** dalla bolla del messaggio: la bolla è la risposta
 * dell'agente, la card è un oggetto su cui agire. Tenerle separate evita la scatola
 * dentro la scatola e lascia alla card tutta la larghezza utile.
 */
function TurnActions({
  actions,
  hitlRenderers,
  onActionResolved,
  onActionsCommitted,
  onUnauthorized,
  disabled,
}: {
  actions?: PendingAction[];
  hitlRenderers: ChatWorkspaceProps["hitlRenderers"];
  onActionResolved: (updated: PendingAction) => void;
  onActionsCommitted?: ChatWorkspaceProps["onActionsCommitted"];
  onUnauthorized: () => void;
  disabled?: boolean;
}) {
  if (!actions || actions.length === 0) return null;
  return (
    <HitlCarousel
      actions={actions}
      renderers={hitlRenderers}
      onActionResolved={onActionResolved}
      onActionsCommitted={onActionsCommitted}
      onUnauthorized={onUnauthorized}
      disabled={disabled}
    />
  );
}

/**
 * Il **flusso** della chat: un margine che cresce con la larghezza della colonna e si stringe
 * quando il pannello si allarga (2,5cqw, fra 16 e 40 px). Il tetto è **60rem** (960 px, D20):
 * oltre, il flusso resta centrato e la prosa si ferma a 76ch (D2).
 *
 * `cqw` misura il **contenitore** (la colonna della chat), non la finestra: è la stessa regola
 * della responsività dei widget.
 */
export const FLUSSO_CHAT = "mx-auto w-full max-w-[60rem] px-3 md:px-[clamp(1rem,2.5cqw,2.5rem)]";

/** `/human ciao` → «ciao»: il comando non si legge nella bolla (QA giro 3, D10). */
function testoMostrato(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "/human") return "";
  if (trimmed.startsWith("/human") && /^\s/.test(trimmed.slice(6))) {
    return trimmed.slice(6).trim();
  }
  return raw;
}

/** Ora del messaggio (`HH:MM`) in formato mono (`text-data`) nell'intestazione editoriale. */
function messageTimeLabel(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * Intestazione editoriale del messaggio dell'agente (D5, T12):
 * `[icona agente 16] Nome · HH:MM` con nome `text-meta font-medium` e ora `text-data`.
 */
function AgentMessageHeader({
  name,
  icon: Icon,
  createdAt,
}: {
  name: string;
  icon?: ChatWorkspaceProps["agents"][number]["icon"];
  createdAt?: string | null;
}) {
  const time = messageTimeLabel(createdAt);
  return (
    <div className="flex items-center gap-1.5">
      {Icon ? (
        <Icon className="h-4 w-4 shrink-0 text-accent-ink" />
      ) : (
        <ChatAvatar name={name} tone="agent" size="sm" className="size-4 text-micro" />
      )}
      <span className="min-w-0 truncate text-meta font-medium text-secondary">
        {name}
      </span>
      {time ? (
        <>
          <span aria-hidden="true" className="text-micro text-muted">
            ·
          </span>
          <time
            dateTime={createdAt ?? undefined}
            className="shrink-0 text-data tabular-nums text-muted"
          >
            {time}
          </time>
        </>
      ) : null}
    </div>
  );
}

/** Soglia (px) sotto cui lo scroller è considerato «in fondo». */
export const SCROLL_BOTTOM_THRESHOLD_PX = 40;

/**
 * Il testo che parte in chat quando si tocca un'azione di un widget: il messaggio già
 * pronto per l'utente e, **solo se il form ha campi**, i valori scelti. `formState` arriva
 * `{}` (non `undefined`) per le azioni senza campi: senza il controllo sul numero di chiavi
 * ogni messaggio si portava dietro `\n\nValori del form: {}` (QA1 BUG-2).
 */
export function widgetActionText(action: WidgetAction): string {
  const formState = action.formState ?? {};
  const values =
    Object.keys(formState).length > 0
      ? `\n\nValori del form: ${JSON.stringify(formState)}`
      : "";
  return `${action.humanFriendlyMessage}${values}`;
}

/** Vero quando lo scroller è già al fondo entro la tolleranza. */
export function isNearScrollBottom(el: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < SCROLL_BOTTOM_THRESHOLD_PX;
}

/** Altezza massima del composer (~5 righe): oltre, scorre dentro. */
export const COMPOSER_MAX_HEIGHT = 128;

/**
 * Adatta l'altezza del campo di scrittura al testo. Con la chat nascosta (`hidden`) o il
 * campo vuoto non si scrive niente: `scrollHeight` è 0 e `height: 0px` renderebbe
 * invisibile una bozza iniettata da fuori.
 */
export function fitComposerHeight(
  el: HTMLTextAreaElement | null | undefined,
  value: string,
): void {
  if (!el) return;
  if (!value) {
    el.style.height = "";
    return;
  }
  el.style.height = "auto";
  const altezza = el.scrollHeight;
  if (!altezza) {
    el.style.height = "";
    return;
  }
  el.style.height = `${Math.min(altezza, COMPOSER_MAX_HEIGHT)}px`;
}

export function ChatWorkspace({
  appId,
  instanceId = null,
  agents,
  activeAgentId,
  routeAgentId,
  hitlRenderers,
  pendingDraft,
  onActionsCommitted,
  showLauncherButton = true,
  headerless = false,
  surfaceHidden = false,
  initialChatId,
  onShellSnapshot,
  onChatActivated,
  controlsRef,
  toolProvider,
}: ChatWorkspaceProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();

  /**
   * L'elenco chat vive in React Query (ticket 159, voce 4): chiave `chatKeys.chats`, la
   * stessa che la palette già legge. Le mutazioni (crea, rinomina, archivia, elimina)
   * aggiornano la cache in modo ottimistico e invalidano la chiave; l'SSE scrive qui
   * (`pendingCount`, titolo) con `setQueryData`. Prima era uno `useState` con sette
   * `setChats` sparsi: due sorgenti che potevano divergere.
   */
  const chatsKey = useMemo(
    () => chatKeys.chats(userId, appId, instanceId ?? null),
    [userId, appId, instanceId],
  );
  const chatsQuery = useQuery({
    queryKey: chatsKey,
    queryFn: () => fetchChatList(appId, instanceId ?? null),
    ...volatileQueryOptions,
  });
  const chats = chatsQuery.data ?? EMPTY_CHATS;
  const patchChats = useCallback(
    (updater: (prev: ChatSummary[]) => ChatSummary[]) => {
      queryClient.setQueryData<ChatSummary[]>(chatsKey, (prev) =>
        prev ? updater(prev) : prev,
      );
    },
    [queryClient, chatsKey],
  );

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  /**
   * I messaggi che il server **non** ha ancora (o che l'SSE ha già portato): bolla
   * ottimistica del turno in corso, risposta appena finita, divisore di compaction.
   * Il resto — la storia — viene da React Query (`latestQuery` per la pagina recente,
   * `olderQuery` per le pagine vecchie); `messages` è la fusione delle due, e l'SSE resta
   * la precedenza perché scrive qui.
   */
  const [localMessages, setLocalMessages] = useState<LocalChatMessage[]>([]);
  /**
   * Coda della chat (ticket 152): **solo** il numero e il pulsante, come deciso nel ticket.
   * Lo stato arriva dal server (`GET /chats/:id/queue` all'apertura) e dagli eventi
   * `queue_changed`/`delivery_updated` sullo stream del turno: nessun polling dedicato.
   */
  const [queue, setQueue] = useState<ChatQueueSnapshot | null>(null);
  /** Elemento della coda in attesa della `DELETE` (ticket 167). */
  const [cancellingQueueId, setCancellingQueueId] = useState<string | null>(null);
  const [actionsByTurn, setActionsByTurn] = useState<
    Record<string, PendingAction[]>
  >({});

  const [input, setInput] = useState("");
  const [currentTurnId, setCurrentTurnId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const lastClientHeightRef = useRef<number>(0);
  /**
   * Si segue il fondo **solo se** la persona è al fondo (`stickRef`). Prima si faceva
   * `scrollTo(bottom)` a ogni parte in arrivo: il contenuto cresceva e scorreva da solo,
   * e il click sul riquadro dei passi mancava il bersaglio perché la riga si spostava fra
   * `pointerdown` e `pointerup`. Ora: un gesto dentro l'elenco o uno scroll verso l'alto
   * **sgancia**; tornare in fondo o inviare un messaggio **riaggancia**.
   */
  const stickRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingFiles, setPendingFiles] = useState<AttachmentDto[]>([]);
  // File consegnati durante il turno: la UI li mostra subito, senza ricaricare.
  const [deliveredByTurn, setDeliveredByTurn] = useState<
    Record<string, AttachmentDto[]>
  >({});
  const [uploadingFiles, setUploadingFiles] = useState(0);
  const pendingLocalMsgIdRef = useRef<string | null>(null);
  const activeChatIdRef = useRef<string | null>(activeChatId);
  activeChatIdRef.current = activeChatId;

  // L'agente che riceve «Nuova chat», il primo messaggio e gli allegati. Lo decide la
  // cornice (URL / chat aperta / memoria); senza, il primo del manifest come prima.
  const currentAgentId = activeAgentId ?? agents[0]?.id ?? null;
  const agenteCorrente = agents.find((a) => a.id === currentAgentId) ?? null;
  // In ref perché `loadChats` deve restare stabile: se dipendesse dall'agente, ogni cambio
  // rileggerebbe la lista e riaprirebbe una chat, contro `selectChat(null)`.
  const agentRef = useRef<string | null>(currentAgentId);
  agentRef.current = currentAgentId;
  const initialChatRef = useRef<string | null>(initialChatId ?? null);
  initialChatRef.current = initialChatId ?? null;

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) ?? null,
    [chats, activeChatId],
  );

  /**
   * L'agente della chat aperta (non quello scelto per la prossima): la sua icona è
   * l'avatar delle bolle dell'assistente (ticket 173).
   */
  const agenteBolla =
    agents.find((a) => a.id === activeChat?.agentId) ?? agenteCorrente;

  // Con un agente "shell" ogni formato è lecito: il filtro resta solo per gli altri.
  // Va calcolato **dopo** activeChat: prima sarebbe in zona morta temporale.
  const acceptAnyFile =
    agents.find((a) => a.id === activeChat?.agentId)?.attachments === "any";

  const handleUnauthorized = useCallback(() => {
    navigate("/login", { replace: true });
  }, [navigate]);

  // 1. Errori dell'elenco chat: 401 → login, il resto → toast **una volta**, non a ogni render.
  const ultimoErroreChats = useRef<unknown>(null);
  useEffect(() => {
    const errore = chatsQuery.error;
    if (!errore || ultimoErroreChats.current === errore) return;
    ultimoErroreChats.current = errore;
    if (errore instanceof ChatApiError && errore.status === 401) {
      handleUnauthorized();
      return;
    }
    showToast(
      errore instanceof ChatApiError ? t("chat.chatsLoadError") : t("chat.networkError"),
      "error",
    );
  }, [chatsQuery.error, handleUnauthorized, showToast]);

  // Quando l'elenco arriva (o torna dal server) si apre la chat giusta se nessuna è aperta.
  useEffect(() => {
    const list = chatsQuery.data;
    if (!list) return;
    setActiveChatId((prev) => {
      if (prev && list.some((c) => c.id === prev)) return prev;
      /*
       * Quale chat si apre da sola: l'ultima **dell'agente attivo**.
       *
       * Con una chat nell'URL la scelta è già fatta (e la fa l'effetto qui sotto): il
       * filtro non si applica. Senza, l'agente viene dall'URL (`/fitness/a/dietitian`) o
       * dalla memoria (`/fitness` nudo) — e allora è lui a decidere: altrimenti aprendo
       * `/fitness/a/dietitian` in una scheda nuova si apriva l'ultima chat del coach e
       * l'agente mostrato tornava a essere lui, e su `/fitness` nudo il `localStorage`
       * veniva scavalcato dalla chat più recente di un altro agente.
       */
      const agente = initialChatRef.current ? null : agentRef.current;
      const candidate = agente ? list.filter((c) => c.agentId === agente) : list;
      return candidate.find((c) => !c.archived)?.id ?? null;
    });
  }, [chatsQuery.data]);

  // 2. Messaggi e pending_actions: **una** sorgente server (React Query), con l'SSE che
  //    resta la precedenza perché scrive nell'overlay locale (`localMessages`).
  //
  //    La chiave contiene chat **e** utente: creando una chat nuova cambia la chiave, quindi
  //    non serve più nessun «salta il prossimo fetch» (`skipNextMessagesFetchRef`, sparito).
  //    Il turno che continua senza stream lo segue `refetchInterval`, non un `setInterval`.
  const isStreamingRef = useRef(false);
  /**
   * Dopo una decisione HITL il server può accodare un turno di wake: finché questa
   * finestra è aperta il polling dei messaggi continua anche se nell'ultima lettura
   * `activeTurnId` era ancora nullo (il turno può nascere un attimo dopo).
   */
  const wakeWatchUntilRef = useRef(0);
  // Contatore per chat: azzerato su cambio chat, messaggio umano o widget riuscito.
  const autoRepairCountRef = useRef(0);
  const prevRepairChatIdRef = useRef<string | null>(activeChatId);
  const seededChatIdRef = useRef<string | null>(null);
  const seenPagesCountRef = useRef(0);
  // Id presenti al caricamento o paginati dal passato: mai auto-riparati al reload.
  const knownOldIdsRef = useRef<Set<string>>(new Set());
  // Id nati in questa sessione tramite stream: sempre ammessi all'auto-riparazione.
  const sessionBornIdsRef = useRef<Set<string>>(new Set());
  /**
   * Movimento di entrata dei messaggi. `seenEntryIdsRef` = id già visti in questa chat;
   * `freshEntryIdsRef` = id a cui va la classe `chat-enter` (resta: la classe si toglie solo
   * smontando, così l'animazione non si riavvia né si tronca a metà).
   * `entriesHydratedRef` impedisce che la cronologia appena letta dal server — o una pagina
   * di «Carica precedenti» — arrivi come una cascata di dissolvenze: si animano solo i
   * messaggi comparsi **dopo** che la chat è a schermo, al massimo due per volta.
   */
  const seenEntryIdsRef = useRef<Set<string>>(new Set());
  const freshEntryIdsRef = useRef<Set<string>>(new Set());
  const entriesHydratedRef = useRef(false);
  /**
   * Nonce del cambio chat: la dissolvenza del contenuto (`chat-fade-in`, 120 ms) si vede solo
   * quando la chat **cambia** dopo il primo mount — al reload `nonce` è 0 e non c'è flash.
   */
  const chatSwitchRef = useRef<{ chatId: string | null; nonce: number }>({
    chatId: activeChatId,
    nonce: 0,
  });

  if (prevRepairChatIdRef.current !== activeChatId) {
    prevRepairChatIdRef.current = activeChatId;
    autoRepairCountRef.current = 0;
    seededChatIdRef.current = null;
    seenPagesCountRef.current = 0;
    knownOldIdsRef.current = new Set();
    sessionBornIdsRef.current = new Set();
    seenEntryIdsRef.current = new Set();
    freshEntryIdsRef.current = new Set();
    entriesHydratedRef.current = false;
  }

  if (chatSwitchRef.current.chatId !== activeChatId) {
    // `nonce` avanza solo passando **da una chat a un'altra**: l'apertura iniziale (nessuna →
    // l'ultima chat) e il ritorno a «nessuna» non sono cambi di conversazione da dissolvere.
    const cambio = chatSwitchRef.current.chatId !== null && activeChatId !== null;
    chatSwitchRef.current = {
      chatId: activeChatId,
      nonce: cambio ? chatSwitchRef.current.nonce + 1 : chatSwitchRef.current.nonce,
    };
  }

  // La **pagina più recente** è una `useQuery` a sé (ticket 159, voce 5): è l'unica che si
  // rilegge da sola — focus, invalidazione, polling mentre un turno gira sul server.
  const chatKey = activeChatId ?? "nessuna";
  const latestQuery = useQuery({
    queryKey: chatKeys.messagesLatest(userId, chatKey),
    queryFn: () => fetchMessagesPage(chatKey, null),
    enabled: Boolean(activeChatId),
    ...volatileQueryOptions,
    refetchInterval: (query) => {
      if (isStreamingRef.current) return false;
      const data = query.state.data;
      if (data?.activeTurnId) return TURN_POLL_MS;
      // Azioni in attesa: la decisione può arrivare da un'altra porta (QA2 B5).
      if (data?.actions?.some((action) => action.status === "pending")) {
        return PENDING_POLL_MS;
      }
      // Decisione appena presa: il turno di wake può non essere ancora visibile.
      if (Date.now() < wakeWatchUntilRef.current) return TURN_POLL_MS;
      return false;
    },
  });
  const latestPage = latestQuery.data ?? null;

  // Le **pagine vecchie** stanno in una `useInfiniteQuery` che nessuno polla (famiglia
  // `chatHistoryKeys`, fuori dall'invalidazione della chat): partono dal cursore della
  // pagina recente e si chiedono solo con «Carica precedenti». Un refetch con 5 pagine
  // caricate costa 1 richiesta, non 5.
  const [historyRequestedFor, setHistoryRequestedFor] = useState<string | null>(null);
  const historyCursor = latestPage?.nextCursor ?? null;
  const olderQuery = useInfiniteQuery({
    queryKey: chatHistoryKeys.older(userId, chatKey, historyCursor ?? "nessuna"),
    queryFn: ({ pageParam }) => fetchMessagesPage(chatKey, pageParam),
    initialPageParam: historyCursor as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? null,
    enabled:
      Boolean(activeChatId) &&
      historyRequestedFor === activeChatId &&
      historyCursor !== null,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  /*
   * La chat aperta viene dall'URL e ci torna: la cornice legge `/books/chat/<id>` e la passa
   * qui. Se cambia (indietro/avanti sul browser) si segue; se è la stessa non si fa niente,
   * o il rimbalzo fra URL e stato non finirebbe mai.
   */
  useEffect(() => {
    if (!initialChatId) return;
    setActiveChatId((prev) => (prev === initialChatId ? prev : initialChatId));
  }, [initialChatId]);

  /** Le pagine della storia in ordine cronologico: prima le vecchie (dalla più vecchia), poi la recente. */
  const serverPages = useMemo(() => {
    if (!latestPage) return null;
    const vecchie = olderQuery.data?.pages ?? [];
    return [...[...vecchie].reverse(), latestPage];
  }, [latestPage, olderQuery.data]);

  /** La storia, in ordine cronologico. */
  const serverMessages = useMemo<LocalChatMessage[] | null>(
    () => serverPages?.flatMap((page) => page.messages) ?? null,
    [serverPages],
  );

  // Seed sincrono prima del render dei widget: evita che un messaggio vecchio parta
  // prima che giri un `useEffect` del padre (i figli fanno mount prima dei padri).
  const queryPages = serverPages;
  if (activeChatId && queryPages) {
    if (seededChatIdRef.current !== activeChatId) {
      for (const page of queryPages) {
        for (const m of page.messages) {
          if (!sessionBornIdsRef.current.has(m.id)) {
            knownOldIdsRef.current.add(m.id);
          }
        }
      }
      seededChatIdRef.current = activeChatId;
      seenPagesCountRef.current = queryPages.length;
    } else if (queryPages.length > seenPagesCountRef.current) {
      for (let i = seenPagesCountRef.current; i < queryPages.length; i += 1) {
        for (const m of queryPages[i]!.messages) {
          if (!sessionBornIdsRef.current.has(m.id)) {
            knownOldIdsRef.current.add(m.id);
          }
        }
      }
      seenPagesCountRef.current = queryPages.length;
    }
  }

  /** Storia del server + quello che il server non ha ancora (turno in corso). */
  const messages = useMemo<LocalChatMessage[]>(() => {
    const dalServer = serverMessages ?? [];
    const idDelServer = new Set(dalServer.map((m) => m.id));
    const soloLocali = localMessages.filter(
      (m) => m.chatId === activeChatId && !idDelServer.has(m.id),
    );
    return dalServer.length === 0 ? soloLocali : [...dalServer, ...soloLocali];
  }, [serverMessages, localMessages, activeChatId]);

  const visibleMessages = useMemo(
    () => messages.filter((m) => !m.hidden),
    [messages],
  );

  // Un messaggio comparso **adesso** prende `chat-enter` (fade + rise 180 ms). Il conteggio
  // serve a distinguere «è arrivato un messaggio» da «è arrivata la cronologia»: oltre due
  // id nuovi in un colpo sono una pagina di storia, non una bolla, e non si anima niente.
  if (entriesHydratedRef.current) {
    const nonVisti = visibleMessages.filter(
      (m) => !seenEntryIdsRef.current.has(m.id),
    );
    if (nonVisti.length > 0 && nonVisti.length <= 2) {
      for (const m of nonVisti) freshEntryIdsRef.current.add(m.id);
    }
  }

  // Segna visti dopo il commit: da qui in poi nessun re-render li considera nuovi.
  // Dichiarato **prima** dell'effetto che idrata, così nello stesso commit la cronologia
  // viene prima marcata e poi dichiarata idratata.
  useEffect(() => {
    for (const m of visibleMessages) seenEntryIdsRef.current.add(m.id);
  }, [visibleMessages]);

  // La chat è «idratata» quando la sua pagina di messaggi è arrivata (anche vuota): da lì
  // in poi i messaggi nuovi sono davvero nuovi. Una chat senza cronologia (appena creata)
  // è idratata subito, così il primo messaggio inviato entra con la sua animazione.
  useEffect(() => {
    if (serverMessages !== null || latestQuery.isError) {
      entriesHydratedRef.current = true;
    }
  }, [activeChatId, serverMessages, latestQuery.isError]);

  // Turno in corso sul server (anche dopo un reload: lo dice `GET /messages`).
  const activeTurnId = latestPage?.activeTurnId ?? null;
  /**
   * La lettura dei messaggi è fallita e non c'è niente da mostrare: senza questo, la chat
   * sembrava **vuota** (con le domande di partenza) e l'unico segnale era un toast che
   * spariva. Ora resta un errore a schermo con «Riprova».
   */
  const messaggiNonCaricati = latestQuery.isError && serverMessages === null;
  // «Carica precedenti»: finché non si chiede, lo dice il cursore della pagina recente; poi
  // decide la catena delle pagine vecchie.
  const hasMore = olderQuery.data
    ? Boolean(olderQuery.hasNextPage)
    : Boolean(latestPage?.nextCursor);
  const loadingMore = olderQuery.isFetching;

  const serverActions = latestPage?.actions;
  // Ultimo stato visto per ogni azione: una decisione presa **da un'altra porta** (API, altra
  // finestra, notifica) cambia lo stato sul server e il polling rilegge la pagina (QA2 B5).
  const vistiStatiAzioniRef = useRef<Map<string, PendingAction["status"]>>(new Map());
  useEffect(() => {
    if (!serverActions) {
      // Chat nuova o pagina non ancora in cache: niente azioni fantasma della chat precedente.
      setActionsByTurn({});
      return;
    }
    let statoCambiato = false;
    for (const action of serverActions) {
      const prima = vistiStatiAzioniRef.current.get(action.id);
      if (prima !== undefined && prima !== action.status) statoCambiato = true;
      vistiStatiAzioniRef.current.set(action.id, action.status);
    }
    setActionsByTurn(groupActionsByTurn(serverActions));
    // Il `pendingCount` della lista chat è dell'altra porta: si riallinea anche lui.
    if (statoCambiato) void queryClient.invalidateQueries({ queryKey: chatsKey });
  }, [activeChatId, serverActions, queryClient, chatsKey]);

  // Cambio chat: si torna agganciati al fondo (si apre una conversazione nuova).
  useEffect(() => {
    stickRef.current = true;
  }, [activeChatId]);

  // Cambio chat: quello che sta nell'overlay è della chat di prima, si butta.
  //
  // `filter` e non `[]`: creando una chat e scrivendo subito, `setActiveChatId` e la bolla
  // ottimistica finiscono nello stesso batch, e svuotare qui cancellerebbe il messaggio
  // appena scritto (che il server non ha ancora, quindi non tornerebbe fino a fine turno).
  //
  // `actionsByTurn` NON si azzera qui: questo effetto girava **dopo** la sync da
  // `serverActions`, quindi tornando su una chat già in cache svuotava le azioni appena
  // sincronizzate e nascondeva le card HITL finché non arrivava un refetch o un reload.
  // L'azzeramento vive nell'effetto sopra, solo quando `!serverActions`.
  useEffect(() => {
    setLocalMessages((prev) => prev.filter((m) => m.chatId === activeChatId));
  }, [activeChatId]);

  // Errore di lettura: 401 → login, il resto → toast **una volta**, non a ogni render.
  const ultimoErroreMessaggi = useRef<unknown>(null);
  useEffect(() => {
    const errore = latestQuery.error;
    if (!errore || ultimoErroreMessaggi.current === errore) return;
    ultimoErroreMessaggi.current = errore;
    if (errore instanceof MessagesFetchError && errore.status === 401) {
      handleUnauthorized();
      return;
    }
    showToast(t("chat.messagesLoadError"), "error");
  }, [latestQuery.error, handleUnauthorized, showToast]);

  // Paginazione: la prima pagina vecchia si chiede abilitando la query, le successive col
  // cursore. Le pagine vecchie non si rileggono da sole: si chiedono solo qui.
  const loadMoreMessages = async () => {
    if (!activeChatId) return;
    if (historyRequestedFor !== activeChatId) {
      setHistoryRequestedFor(activeChatId);
      return;
    }
    if (olderQuery.hasNextPage) await olderQuery.fetchNextPage();
  };

  // Le mutazioni dell'elenco chat (ticket 159, voce 4): ognuna tocca la cache con
  // `patchChats` e poi invalida la chiave, così la lista torna dal server.
  const invalidateChatList = useCallback(
    () => queryClient.invalidateQueries({ queryKey: chatsKey }),
    [queryClient, chatsKey],
  );
  const { mutateAsync: createChatRequest } = useMutation({
    mutationFn: (agentId: string) =>
      createChatApi(appId, agentId, instanceId ?? null),
  });
  const { mutateAsync: patchChatRequest } = useMutation({
    mutationFn: (input: { chatId: string; title?: string; archived?: boolean }) =>
      patchChatApi(input.chatId, { title: input.title, archived: input.archived }),
  });
  const { mutateAsync: deleteChatRequest } = useMutation({
    mutationFn: (chatId: string) => deleteChatApi(chatId),
  });

  // 3. Crea una nuova chat con l'agente indicato
  const createChat = useCallback(
    async (agentId: string): Promise<string | null> => {
      let created: ChatSummary;
      try {
        created = await createChatRequest(agentId);
      } catch (errore) {
        if (errore instanceof ChatApiError && errore.status === 401) {
          handleUnauthorized();
          return null;
        }
        showToast(t("chat.createError"), "error");
        return null;
      }
      patchChats((prev) =>
        prev.some((c) => c.id === created.id) ? prev : [created, ...prev],
      );
      setActiveChatId(created.id);
      // La cornice deve saperlo: aggiorna l'URL su `/books/chat/<id>`.
      onChatActivated?.(created.id);
      setActionsByTurn({});
      void invalidateChatList();
      return created.id;
    },
    [
      createChatRequest,
      handleUnauthorized,
      invalidateChatList,
      onChatActivated,
      patchChats,
      showToast,
    ],
  );

  const handleNewChatClick = () => {
    // «Nuova chat» è **dell'agente attivo**: il rail è a un click, e un foglio con le card
    // degli agenti dentro l'app sarebbe un secondo modo di fare la stessa scelta.
    if (currentAgentId) void createChat(currentAgentId);
  };

  // 5. Auto-grow textarea fino a ~5 righe (max-h-32); campo vuoto resta sempre a 1 riga.
  //    Dipende anche da `surfaceHidden`: una bozza iniettata mentre la chat è nascosta
  //    (Artefatti → «Spiega», «Modifica in chat») misurava `scrollHeight` 0 e restava alta
  //    0 px — testo invisibile nel composer. Quando la chat torna a schermo si rifà.
  useEffect(() => {
    fitComposerHeight(textareaRef.current, input);
  }, [input, surfaceHidden]);

  /**
   * La coda della chat (ticket 152). Si legge una volta all'apertura e si rilegge a fine
   * turno (il drain può averla svuotata o riempita). Durante lo stream gli eventi
   * `queue_changed` la tengono già allineata: questo è il caso "non c'era nessuno stream".
   */
  const refreshQueue = useCallback(
    async (chatId: string | null) => {
      if (!chatId) {
        setQueue(null);
        return;
      }
      try {
        const res = await fetch(
          `/api/chats/${encodeURIComponent(chatId)}/queue`,
          { credentials: "include" },
        );
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok) return;
        setQueue((await res.json()) as ChatQueueSnapshot);
      } catch {
        // rete assente: la striscia resta com'era, il prossimo turno la riallinea
      }
    },
    [handleUnauthorized],
  );

  useEffect(() => {
    void refreshQueue(activeChatId);
  }, [activeChatId, refreshQueue]);

  /** «Ferma la coda» / «Riprendi»: una rotta, uno stato, nessun editor. */
  const toggleQueuePaused = useCallback(async () => {
    const chatId = activeChatIdRef.current;
    if (!chatId) return;
    const paused = queue?.paused ?? false;
    try {
      const res = await fetch(
        `/api/chats/${encodeURIComponent(chatId)}/queue/${paused ? "resume" : "pause"}`,
        { method: "POST", credentials: "include" },
      );
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        showToast(t("chat.queueError"), "error");
        return;
      }
      setQueue((await res.json()) as ChatQueueSnapshot);
    } catch {
      showToast(t("chat.queueError"), "error");
    }
  }, [handleUnauthorized, queue?.paused, showToast]);

  /**
   * «Annulla» su un elemento (ticket 167). Il `404` non è un guasto: il drain l'ha già
   * reclamato fra la lettura e il click — si dice e si rilegge la coda, che è avanzata.
   */
  const cancelQueueItem = useCallback(
    async (itemId: string) => {
      const chatId = activeChatIdRef.current;
      if (!chatId) return;
      setCancellingQueueId(itemId);
      try {
        const res = await fetch(
          `/api/chats/${encodeURIComponent(chatId)}/queue/${encodeURIComponent(itemId)}`,
          { method: "DELETE", credentials: "include" },
        );
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (res.status === 404) {
          showToast(t("chat.queueItemGone"), "info");
          await refreshQueue(chatId);
          return;
        }
        if (!res.ok) {
          showToast(t("chat.queueCancelError"), "error");
          await refreshQueue(chatId);
          return;
        }
        // La rotta restituisce la fotografia già aggiornata: nessuna seconda lettura.
        const body = (await res.json()) as { ok: boolean; queue: ChatQueueSnapshot };
        setQueue(body.queue);
      } catch {
        showToast(t("chat.queueCancelError"), "error");
        await refreshQueue(chatId);
      } finally {
        setCancellingQueueId(null);
      }
    },
    [handleUnauthorized, refreshQueue, showToast],
  );

  // 6. Hook SSE streaming (con supporto steer_queued sullo stesso turno)
  const {
    isStreaming,
    parts,
    isWaiting,
    error,
    steerNotice,
    sendMessage,
    abort,
    clearError,
  } = useChatStream(activeChatId, {
    onUnauthorized: handleUnauthorized,
    onAttachmentDelivered: (attachment, turnId) => {
      setDeliveredByTurn((prev) => ({
        ...prev,
        [turnId]: [...(prev[turnId] ?? []), attachment],
      }));
    },
    onTurnStart: (turnId, userMessageId) => {
      setCurrentTurnId(turnId);
      // La bolla ottimistica sta già a schermo: cambiandole id è un nodo nuovo, e senza
      // questo si vedrebbe una seconda entrata (un lampo) su un messaggio già letto.
      seenEntryIdsRef.current.add(userMessageId);
      const localId = pendingLocalMsgIdRef.current;
      if (localId) {
        setLocalMessages((prev) =>
          prev.map((m) =>
            m.id === localId ? { ...m, id: userMessageId, turnId } : m,
          ),
        );
        pendingLocalMsgIdRef.current = null;
      }
    },
    onSteerQueued: ({ turnId, userMessageId }) => {
      if (userMessageId) seenEntryIdsRef.current.add(userMessageId);
      const localId = pendingLocalMsgIdRef.current;
      if (localId) {
        setLocalMessages((prev) =>
          prev.map((m) =>
            m.id === localId
              ? {
                  ...m,
                  id: userMessageId ?? localId,
                  turnId,
                  steerNote: t("chat.steerAdded"),
                }
              : m,
          ),
        );
        pendingLocalMsgIdRef.current = null;
      }
      // `steer_queued` arriva da solo: questo stream non seguirà il turno fino a
      // `turn_end` (es. messaggio inviato nel turno di wake di una decisione HITL).
      // Il turnId appena ricevuto è il turno attivo da seguire con il polling dei
      // messaggi, così risposta e nuove card compaiono senza reload.
      const chatId = activeChatIdRef.current;
      if (chatId) {
        const queryKey = chatKeys.messagesLatest(userId, chatId);
        queryClient.setQueryData<MessagesPage>(queryKey, (prev) =>
          prev ? { ...prev, activeTurnId: turnId } : prev,
        );
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    // `/human` (ticket 173): salvato, nessun turno. La bolla ottimistica prende l'id
    // della riga vera, così al refetch non si sdoppia.
    onHumanSaved: ({ turnId, userMessageId }) => {
      seenEntryIdsRef.current.add(userMessageId);
      const localId = pendingLocalMsgIdRef.current;
      if (localId) {
        setLocalMessages((prev) =>
          prev.map((m) =>
            m.id === localId ? { ...m, id: userMessageId, turnId } : m,
          ),
        );
        pendingLocalMsgIdRef.current = null;
      }
    },
    onHitlProposed: (action) => {
      setActionsByTurn((prev) => {
        const list = prev[action.turnId] ?? [];
        if (list.some((a) => a.id === action.id)) return prev;
        return {
          ...prev,
          [action.turnId]: [...list, action],
        };
      });
      // Tieni allineata anche la pagina della chat: se l'azione resta pending
      // (decisione da un'altra porta), il refetchInterval deve pollarla anche
      // se la card è nata in streaming nella sessione corrente (QA6 N1).
      const pendingKey = chatKeys.messagesLatest(userId, action.chatId);
      queryClient.setQueryData<MessagesPage>(pendingKey, (prev) =>
        prev
          ? prev.actions.some((a) => a.id === action.id)
            ? prev
            : { ...prev, actions: [...prev.actions, action] }
          : prev,
      );
      patchChats((prev) =>
        prev.map((c) =>
          c.id === action.chatId
            ? { ...c, pendingCount: c.pendingCount + 1 }
            : c,
        ),
      );
    },
    // Coda (ticket 152): la fotografia arriva già committata dal server.
    onQueueChanged: (snapshot) => setQueue(snapshot),
    onDeliveryUpdated: (item: ChatQueueItemDto) => {
      setQueue((prev) => {
        if (!prev || prev.chatId !== item.chatId) return prev;
        const others = prev.items.filter((x) => x.id !== item.id);
        const items = item.position === null ? others : [...others, item];
        items.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
        return {
          ...prev,
          items,
          waiting: items.filter((x) => x.position !== null).length,
        };
      });
    },
    onTurnEnd: ({
      turnId,
      assistantMessageId,
      finalText,
      parts: endParts,
      tools,
      contextTokens,
      chatTitle,
      seq,
    }) => {
      const toolSummary = tools.length > 0 ? tools : null;

      const resolvedChatId = activeChatIdRef.current ?? "";
      sessionBornIdsRef.current.add(assistantMessageId);
      // Il testo è già a schermo nella bolla di streaming: la bolla definitiva non rientra.
      seenEntryIdsRef.current.add(assistantMessageId);
      setLocalMessages((prev) => [
        ...prev,
        {
          id: assistantMessageId,
          chatId: resolvedChatId,
          turnId,
          role: "assistant",
          content: finalText,
          toolSummary,
          ...(endParts.length > 0 ? { parts: endParts } : {}),
          seq: seq ?? null,
          createdAt: new Date().toISOString(),
        },
      ]);
      setCurrentTurnId(null);
      // La coda può essere cambiata mentre il turno finiva (drain): la fotografia
      // autorevole è quella del server, non quella locale.
      void refreshQueue(resolvedChatId || null);
      patchChats((prev) =>
        prev.map((c) =>
          c.id === resolvedChatId
            ? {
                ...c,
                lastContextTokens:
                  contextTokens !== null ? contextTokens : c.lastContextTokens,
                title: chatTitle ?? c.title,
                updatedAt: new Date().toISOString(),
              }
            : c,
        ),
      );
    },
  });

  // Il turno che continua senza stream (rientro, reload) non ha più un `setInterval` qui:
  // lo segue `refetchInterval` sulla query dei messaggi. Serve solo sapere allo stream se
  // sta scrivendo, perché mentre lo stream è vivo la precedenza è sua.
  isStreamingRef.current = isStreaming;
  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);
  const turnActive = isStreaming || Boolean(activeTurnId);
  const messaggiInCaricamento =
    Boolean(activeChatId) &&
    latestQuery.isLoading &&
    serverMessages === null &&
    visibleMessages.length === 0 &&
    !isStreaming;

  const handleAbort = useCallback(async () => {
    const wasStreaming = isStreamingRef.current;
    await abort();
    const targetChatId = activeChatIdRef.current;
    if (!wasStreaming && targetChatId) {
      void queryClient.invalidateQueries({
        queryKey: chatKeys.messagesLatest(userId, targetChatId),
      });
    }
  }, [abort, queryClient, userId]);

  // Se un turno seguito tramite polling (dopo reload) termina senza SSE, riallinea elenco chat e coda.
  const prevPolledTurnIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevPolledTurnIdRef.current;
    prevPolledTurnIdRef.current = activeTurnId;
    if (prev && !activeTurnId && !isStreaming && activeChatId) {
      void invalidateChatList();
      void refreshQueue(activeChatId);
    }
  }, [activeChatId, activeTurnId, invalidateChatList, isStreaming, refreshQueue]);

  /**
   * Ticket 169: `Esc` nel composer, con un turno in corso e il campo vuoto, ferma il turno —
   * lo stesso percorso del pulsante «Stop». Con del testo scritto non fa nulla: perdere quello
   * che si è digitato sarebbe peggio che aspettare la fine del turno.
   *
   * Perché in cattura su `window` e non `onKeyDown` del campo: in sviluppo l'overlay di OpenUI
   * ferma l'`Escape` prima che arrivi al `<textarea>` (stessa ragione di `QueueInspector` e di
   * `shadcn/dialog`). Il campo deve essere quello a fuoco, così un dialogo aperto chiude sé
   * stesso e non ferma il turno.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!isStreaming && !activeTurnId) return;
      if (document.activeElement !== textareaRef.current) return;
      if (input.trim().length > 0) return;
      event.preventDefault();
      void handleAbort();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeTurnId, handleAbort, input, isStreaming]);

  // Auto-scroll sui nuovi messaggi / parti in arrivo.
  // Si agisce **solo** sul contenitore dei messaggi: `scrollIntoView` risalirebbe fino
  // ai contenitori con overflow-hidden (shell, workspace), spostando il composer e
  // lasciando un vuoto in fondo alla pagina.
  useEffect(() => {
    if (!stickRef.current || surfaceHidden) return;
    const scroller = messagesRef.current;
    if (!scroller) return;
    lastClientHeightRef.current = scroller.clientHeight;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      // Mentre lo stream scrive si sta agganciati senza animazione (un `smooth` per ogni
      // delta è un inseguimento continuo: sembra jitter). I salti veri — messaggio nuovo,
      // turno che parte o finisce — scorrono morbidi. Con reduced-motion: sempre istantaneo.
      behavior: isStreaming || reducedMotion() ? "auto" : "smooth",
    });
  }, [messages.length, parts, isWaiting, isStreaming, surfaceHidden]);

  // Ancoraggio al fondo al resize del contenitore (tastiera mobile, pannello, widget lazy,
  // ritorno da pannello/artefatti): se l'utente è in fondo resta in fondo senza spazio morto;
  // se è risalito non si forza.
  useEffect(() => {
    if (surfaceHidden) return;
    const scroller = messagesRef.current;
    const content = messagesContentRef.current;
    if (!scroller) return;
    lastClientHeightRef.current = scroller.clientHeight;

    const anchorIfStuck = () => {
      if (scroller.clientHeight === 0) return;
      lastClientHeightRef.current = scroller.clientHeight;
      if (!stickRef.current) return;
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" });
    };

    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(anchorIfStuck) : null;
    observer?.observe(scroller);
    if (content) observer?.observe(content);

    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    vv?.addEventListener("resize", anchorIfStuck);

    return () => {
      observer?.disconnect();
      vv?.removeEventListener("resize", anchorIfStuck);
    };
  }, [activeChatId, surfaceHidden]);

  // Lo scroller: starci in fondo significa restare agganciati (tolleranza 40 px, perché la
  // barra e il padding non danno mai un numero esatto); allontanarsi sgancia. Se lo scroll
  // arriva insieme a un cambio di altezza (tastiera aperta/chiusa), non si sgancia.
  const handleMessagesScroll = useCallback(() => {
    const el = messagesRef.current;
    if (!el || el.clientHeight === 0) return;
    const prevHeight = lastClientHeightRef.current;
    if (prevHeight > 0 && el.clientHeight !== prevHeight) {
      lastClientHeightRef.current = el.clientHeight;
      if (stickRef.current) {
        el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
        return;
      }
    }
    lastClientHeightRef.current = el.clientHeight;
    stickRef.current = isNearScrollBottom(el);
  }, []);

  // Durante lo streaming un tocco nell'elenco (clic sui passi) sgancia **prima** che il
  // layout si sposti; da fermo un tap (es. per chiudere la tastiera) non deve sganciare.
  const handleMessagesPointerDown = useCallback(() => {
    if (isStreamingRef.current) stickRef.current = false;
  }, []);

  /**
   * Un widget non ha un canale di scrittura proprio: l azione diventa un **turno utente**,
   * esattamente come se l avesse scritto la persona. Le scritture vere passano dai tool
   * dell agente e dall HITL, non dal widget.
   */
  const sendWidgetTurn = useCallback(
    async (text: string, opts?: { hidden?: boolean }): Promise<boolean> => {
      const target = activeChatIdRef.current;
      if (!target || !text.trim()) return false;
      stickRef.current = true;
      const hidden = opts?.hidden === true;
      const localId = hidden
        ? null
        : `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (localId) {
        setLocalMessages((prev) => [
          ...prev,
          {
            id: localId,
            chatId: target,
            turnId: currentTurnId ?? "pending",
            role: "user",
            content: text,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
      const result = await sendMessage(
        text,
        target,
        [],
        hidden ? { hidden: true } : undefined,
      );
      if (!result.ok && localId) {
        setLocalMessages((prev) => prev.filter((m) => m.id !== localId));
      }
      return result.ok;
    },
    [currentTurnId, sendMessage],
  );

  const handleWidgetAction = useCallback(
    (action: WidgetAction) => {
      if (action.type === "open_url") {
        const url = typeof action.params?.url === "string" ? action.params.url : null;
        if (url) window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      autoRepairCountRef.current = 0;
      void sendWidgetTurn(widgetActionText(action));
    },
    [sendWidgetTurn],
  );

  const handleWidgetRepair = useCallback(
    (error: string) => {
      void sendWidgetTurn(
        t("widget.repairPrompt", { error }),
      );
    },
    [sendWidgetTurn],
  );

  const handleWidgetSuccess = useCallback(() => {
    autoRepairCountRef.current = 0;
  }, []);

  const handleWidgetAutoRepair = useCallback(
    (error: string, messageId?: string): boolean => {
      if (isStreamingRef.current) return false;
      if (!activeChatIdRef.current) return false;
      if (messageId) {
        const isSessionMessage =
          sessionBornIdsRef.current.has(messageId) ||
          (seededChatIdRef.current === activeChatIdRef.current &&
            !knownOldIdsRef.current.has(messageId));
        if (!isSessionMessage) return false;
      }
      if (autoRepairCountRef.current >= MAX_WIDGET_AUTO_REPAIRS) return false;

      autoRepairCountRef.current += 1;
      void sendWidgetTurn(t("widget.autoRepairPrompt", { error }), {
        hidden: true,
      }).then((ok) => {
        if (!ok) {
          autoRepairCountRef.current = Math.max(
            0,
            autoRepairCountRef.current - 1,
          );
        }
      });
      return true;
    },
    [sendWidgetTurn],
  );

  /**
   * L'invio di un testo, con o senza il composer di mezzo. `handleSubmit` lo chiama con
   * quello che la persona ha scritto; una bozza iniettata (`pendingDraft.send`, ticket 187)
   * lo chiama col suo testo, come se Invio fosse stato premuto.
   */
  const submitText = useCallback(
    async (
      rawText: string,
      opts?: { chatId?: string | null; agentId?: string | null },
    ): Promise<void> => {
      const text = rawText.trim();
      const attached = pendingFiles;
      // `/compact` è un comando, non un messaggio: non produce una bolla utente né una
      // bolla dell'assistente (solo un divisore locale, che non sopravvive al reload).
      const isCompactCommand = /^\/compact(\s|$)/.test(text);
      if (!text && attached.length === 0) return;
      if (uploadingFiles > 0) return;

      let targetChatId =
        opts?.chatId ?? activeChatIdRef.current ?? initialChatRef.current;
      if (!targetChatId) {
        const agentId = opts?.agentId ?? agentRef.current;
        if (!agentId) return;
        targetChatId = await createChat(agentId);
        if (!targetChatId) return;
      }

      // Chi invia vuole vedere la risposta: si torna agganciati al fondo.
      stickRef.current = true;

      const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      pendingLocalMsgIdRef.current = isCompactCommand ? null : localId;

      setInput("");
      if (!isCompactCommand) {
        setLocalMessages((prev) => [
          ...prev,
          {
            id: localId,
            chatId: targetChatId,
            turnId: currentTurnId ?? "pending",
            role: "user",
            content: text,
            ...(attached.length > 0 ? { attachments: attached } : {}),
            createdAt: new Date().toISOString(),
          },
        ]);
        setPendingFiles([]);
      }

      const result = await sendMessage(
        text,
        targetChatId,
        isCompactCommand ? [] : attached.map((a) => a.id),
      );
      if (!result.ok) {
        // Rimuovi il messaggio ottimistico non accettato dal server (es. 409 CHAT_BUSY, 413, 401)
        if (pendingLocalMsgIdRef.current === localId) {
          pendingLocalMsgIdRef.current = null;
        }
        setLocalMessages((prev) => prev.filter((m) => m.id !== localId));
        setInput(text);
        if (!isCompactCommand) setPendingFiles(attached);
        return;
      }

      if (!isCompactCommand) {
        autoRepairCountRef.current = 0;
      }

      /**
       * Accodato (ticket 152): `202`, nessun turno aperto. La bolla ottimistica non ha un
       * turno a cui appartenere — resta solo nella striscia della coda, che dice quante
       * richieste aspettano. È l'unica differenza visibile fra "inviato" e "accodato".
       */
      if (result.mode === "queued") {
        pendingLocalMsgIdRef.current = null;
        setLocalMessages((prev) => prev.filter((m) => m.id !== localId));
        void refreshQueue(targetChatId);
        return;
      }

      /**
       * `/human` (ticket 173): messaggio salvato, nessun turno. Si rilegge la pagina dei
       * messaggi per avere la riga vera (autore, `seq`) al posto della bolla ottimistica.
       */
      if (result.mode === "human") {
        pendingLocalMsgIdRef.current = null;
        void queryClient.invalidateQueries({
          queryKey: chatKeys.messagesLatest(userId, targetChatId),
        });
        return;
      }

      /**
       * `steer_queued` (QA4 N4): questo stream finisce qui, il turno che ha accolto il
       * messaggio (es. wake HITL) continua sul server. Si segue con il polling dei
       * messaggi finché non finisce, così risposta e card compaiono senza reload.
       */
      if (result.mode === "steer") {
        wakeWatchUntilRef.current = Date.now() + 8000;
        void queryClient.invalidateQueries({
          queryKey: chatKeys.messagesLatest(userId, targetChatId),
        });
        return;
      }

      // Compaction manuale andata a buon fine (o fallita): l'unica traccia visibile è il
      // divisore, che vive solo in memoria. Il riassunto vero è nel JSONL di Pi.
      const compaction = result.mode === "compact" ? result.compaction : null;
      if (compaction && !compaction.aborted) {
        setLocalMessages((prev) => [
          ...prev,
          {
            id: `${localId}-compaction`,
            chatId: targetChatId,
            turnId: "compaction",
            role: "assistant",
            content: "",
            parts: [
              {
                kind: "compaction",
                reason: compaction.reason as "manual" | "threshold" | "overflow",
                tokensBefore: compaction.tokensBefore,
                tokensAfter: compaction.tokensAfter,
                status: compaction.errorMessage ? "error" : "done",
              },
            ],
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    },
    [
      createChat,
      currentTurnId,
      pendingFiles,
      queryClient,
      refreshQueue,
      sendMessage,
      uploadingFiles,
      userId,
    ],
  );

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    await submitText(input);
  };

  // 4. Supporto per prompt iniettati da altre viste
  const artifactDraft = useSyncExternalStore(
    subscribeArtifactDraft,
    getArtifactDraft,
    getArtifactDraft,
  );
  const appliedArtifactNonceRef = useRef<number | null>(null);
  /** L'ultima bozza già applicata: `applyDraft` cambia identità, la bozza no. */
  const appliedPendingNonceRef = useRef<number | null>(null);

  const applyDraft = useCallback(
    async (draft: NonNullable<ChatWorkspaceProps["pendingDraft"]>) => {
      let createdChatId: string | null = null;
      if (draft.forceNewChat) {
        createdChatId = await createChat(
          draft.agentId ?? currentAgentId ?? agents[0]?.id,
        );
      }
      setInput(draft.text);
      if (draft.send) {
        // Ticket 187: la bozza parte da sola, come se la persona avesse premuto Invio.
        await submitText(draft.text, {
          ...(createdChatId ? { chatId: createdChatId } : {}),
          agentId: draft.agentId ?? currentAgentId ?? agents[0]?.id ?? null,
        });
      } else {
        textareaRef.current?.focus({ preventScroll: true });
      }
    },
    [agents, createChat, currentAgentId, submitText],
  );

  useEffect(() => {
    if (!pendingDraft) return;
    // Il nonce è l'identità della bozza: `applyDraft` può cambiare identità fra due render
    // (cambia un agente) ma la stessa bozza non si applica — né si invia — due volte.
    if (appliedPendingNonceRef.current === pendingDraft.nonce) return;
    appliedPendingNonceRef.current = pendingDraft.nonce;
    void applyDraft(pendingDraft);
  }, [pendingDraft?.nonce, applyDraft, pendingDraft]);

  /*
   * «Modifica in chat» dalla pagina File: stessa bozza nel composer, canale diverso perché
   * File e chat sono fratelli e la chat non si smonta. Si consuma una volta e si cancella,
   * così indietro/reload non riaprono un testo già usato; nessun turno parte da qui.
   */
  useEffect(() => {
    if (!artifactDraft) return;
    if (appliedArtifactNonceRef.current === artifactDraft.nonce) return;
    appliedArtifactNonceRef.current = artifactDraft.nonce;
    clearArtifactDraft(artifactDraft.nonce);
    void applyDraft(artifactDraft);
  }, [artifactDraft, applyDraft]);

  const handleFilesPicked = async (files: FileList | File[] | null) => {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;

    let chatId = activeChatId;
    if (!chatId) {
      if (!currentAgentId) return;
      chatId = await createChat(currentAgentId);
      if (!chatId) return;
    }

    for (const file of list) {
      setUploadingFiles((n) => n + 1);
      const result = await uploadAttachment(chatId, file);
      setUploadingFiles((n) => Math.max(0, n - 1));
      if (result.ok) {
        setPendingFiles((prev) => [...prev, result.attachment]);
      } else {
        showToast(result.message, "error");
      }
    }
    textareaRef.current?.focus({ preventScroll: true });
  };

  const handleActionResolved = (updated: PendingAction) => {
    // Riconciliazione da 409 (`currentAction`): la card può essere già stata
    // aggiornata da un'altra risposta, il `pendingCount` si decrementa una volta sola.
    const previous = (actionsByTurn[updated.turnId] ?? []).find(
      (a) => a.id === updated.id,
    );
    const wasPending = !previous || previous.status === "pending";

    // La fotografia nella cache è quella da cui riparte il polling delle pending: si
    // aggiorna anche lì, così una decisione presa qui ferma subito il polling (QA2 B5).
    queryClient.setQueryData<MessagesPage>(
      chatKeys.messagesLatest(userId, updated.chatId),
      (prev) =>
        prev
          ? {
              ...prev,
              actions: prev.actions.map((a) =>
                a.id === updated.id ? updated : a,
              ),
            }
          : prev,
    );

    setActionsByTurn((prev) => {
      const list = prev[updated.turnId] ?? [];
      const exists = list.some((a) => a.id === updated.id);
      return {
        ...prev,
        [updated.turnId]: exists
          ? list.map((a) => (a.id === updated.id ? updated : a))
          : [...list, updated],
      };
    });
    if (!wasPending) return;
    // Conferma/scarto può aver svegliato l'agente con un turno di wake (attesa HITL
    // chiusa): si rilegge la pagina messaggi per scoprirne l'`activeTurnId` e seguirlo
    // con il polling, invece di restare con lo stato vecchio fino al reload.
    wakeWatchUntilRef.current = Date.now() + 8000;
    void queryClient.invalidateQueries({
      queryKey: chatKeys.messagesLatest(userId, updated.chatId),
    });
    patchChats((prev) =>
      prev.map((c) =>
        c.id === updated.chatId
          ? { ...c, pendingCount: Math.max(0, c.pendingCount - 1) }
          : c,
      ),
    );
  };

  // Azioni sulla chat (PATCH / DELETE): le invoca la colonna, le eseguono le mutazioni.
  // Ottimistiche: la cache cambia subito e torna com'era se il server dice no.
  const handleRenameChat = async (chatId: string, title: string) => {
    const prima = queryClient.getQueryData<ChatSummary[]>(chatsKey);
    patchChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title } : c)));
    try {
      const updated = await patchChatRequest({ chatId, title });
      patchChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                title: updated.title,
                archived: updated.archived,
                updatedAt: updated.updatedAt,
              }
            : c,
        ),
      );
      void invalidateChatList();
    } catch (errore) {
      if (prima) queryClient.setQueryData(chatsKey, prima);
      if (errore instanceof ChatApiError && errore.status === 401) {
        handleUnauthorized();
        return;
      }
      showToast(
        errore instanceof Error ? errore.message : t("chat.renameError"),
        "error",
      );
      // La riga resta in modifica (vedi AppSidebar: `salvaTitolo` aspetta la promessa).
      throw errore;
    }
  };

  const handleToggleArchive = async (chatId: string, archived: boolean) => {
    const prima = queryClient.getQueryData<ChatSummary[]>(chatsKey);
    patchChats((prev) =>
      prev.map((c) => (c.id === chatId ? { ...c, archived } : c)),
    );
    try {
      const updated = await patchChatRequest({ chatId, archived });
      patchChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? { ...c, archived: updated.archived, updatedAt: updated.updatedAt }
            : c,
        ),
      );
      void invalidateChatList();
      showToast(
        archived ? t("chat.archivedToast") : t("chat.restoredToast"),
        "info",
      );
    } catch (errore) {
      if (prima) queryClient.setQueryData(chatsKey, prima);
      if (errore instanceof ChatApiError && errore.status === 401) {
        handleUnauthorized();
        return;
      }
      showToast(
        errore instanceof Error ? errore.message : t("chat.updateError"),
        "error",
      );
    }
  };

  const handleDeleteChat = async (chatId: string) => {
    const prima = queryClient.getQueryData<ChatSummary[]>(chatsKey);
    patchChats((prev) => prev.filter((c) => c.id !== chatId));
    if (activeChatId === chatId) {
      const restanti = chats.filter((c) => c.id !== chatId);
      setActiveChatId(restanti.find((c) => !c.archived)?.id ?? null);
    }
    try {
      await deleteChatRequest(chatId);
      void invalidateChatList();
      showToast(t("chat.deletedToast"), "info");
    } catch (errore) {
      if (prima) queryClient.setQueryData(chatsKey, prima);
      if (errore instanceof ChatApiError && errore.status === 401) {
        handleUnauthorized();
        return;
      }
      showToast(
        errore instanceof Error ? errore.message : t("chat.updateError"),
        "error",
      );
    }
  };

  // Azioni orfane (G-41: reload durante un turno attivo o turno interrotto senza messaggio assistente)
  const orphanTurns = useMemo(() => {
    const renderedTurnIds = new Set(
      messages.filter((m) => m.role === "assistant").map((m) => m.turnId),
    );
    return Object.entries(actionsByTurn).filter(([turnId, actions]) => {
      if (actions.length === 0) return false;
      if (isStreaming && turnId === currentTurnId) return false;
      return !renderedTurnIds.has(turnId);
    });
  }, [actionsByTurn, messages, isStreaming, currentTurnId]);

  const headerCtxLabel = formatContextTokens(activeChat?.lastContextTokens);

  useEffect(() => {
    if (!controlsRef) return;
    controlsRef.current = {
      newChat: handleNewChatClick,
      renameChat: handleRenameChat,
      toggleArchiveChat: (chatId: string) => {
        const chat = chatsRef.current.find((c) => c.id === chatId);
        return handleToggleArchive(chatId, !(chat?.archived ?? false));
      },
      deleteChat: handleDeleteChat,
      selectChat: (chatId: string | null) => setActiveChatId(chatId),
      title: activeChat?.title ?? null,
      contextLabel: headerCtxLabel,
    };
    return () => {
      controlsRef.current = null;
    };
  });

  /**
   * La sidebar ha bisogno della cronologia e di chi sta rispondendo: sono dati di questo
   * componente, quindi salgono da qui invece di essere ricaricati dalla cornice (due letture
   * della stessa lista divergono sempre). Un solo effetto, e solo dati.
   */
  useEffect(() => {
    onShellSnapshot?.({
      chats,
      activeChatId,
      streamingChatId: isStreaming || activeTurnId ? activeChatId : null,
    });
  }, [chats, activeChatId, isStreaming, activeTurnId, onShellSnapshot]);

  /*
   * `/app/a/<agente>` senza chat: se resta aperta una chat di un **altro** agente (indietro
   * o avanti del browser, URL incollato) si torna a nessuna chat — l'agente scelto è quello
   * che creerà la prossima. Non è un effetto speculare a quello dell'URL: scatta solo quando
   * il segmento d'agente **cambia**, quindi una chat appena creata non viene cancellata.
   */
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  useEffect(() => {
    if (!routeAgentId) return;
    setActiveChatId((prev) => {
      if (!prev) return prev;
      const aperta = chatsRef.current.find((chat) => chat.id === prev);
      return aperta && aperta.agentId !== routeAgentId ? null : prev;
    });
  }, [routeAgentId]);

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-canvas [container-type:inline-size]">
      {/* Header Chat */}
      {!headerless && (
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-subtle bg-surface px-3">
        <div className="flex items-center gap-1">
          {showLauncherButton && <LauncherButton />}
        </div>

        <div className="min-w-0 flex-1 px-2 text-center">
          <div className="truncate text-body font-medium text-primary">
            {activeChat?.title ?? t("chat.newChatTitle")}
          </div>
          {headerCtxLabel && (
            <div className="text-micro tabular-nums text-muted">
              {headerCtxLabel}
            </div>
          )}
        </div>

        <IconButton
          variant="ghost"
          onClick={handleNewChatClick}
          aria-label={t("chat.newChatAria")}
          className="text-accent hover:bg-accent-soft hover:text-accent"
        >
          <Plus className="h-5 w-5" />
        </IconButton>
      </header>
      )}

      {/* Area Messaggi */}
      <div
        ref={messagesRef}
        role="log"
        aria-label={t("chat.messagesAria")}
        onScroll={handleMessagesScroll}
        onPointerDown={handleMessagesPointerDown}
        onWheel={(event) => {
          if (event.deltaY < 0) stickRef.current = false;
        }}
        className={cn(
          // Lo scroller occupa **tutta** la larghezza della chat: la barra di scorrimento deve
          // stare all'estrema destra, al termine del margine. La misura si applica al contenuto
          // (bolle e prosa), non al contenitore che scorre: prima era il contenitore a essere
          // centrato e la barra finiva a metà schermo.
          "scroll-slim w-full min-h-0 flex-1 overflow-y-auto pb-4",
          // Senza top bar il primo messaggio passa sotto i comandi flottanti: lo spazio in
          // cima è quello che occupano, così nessuna riga nasce coperta.
          // La fascia dei comandi (in `AppWorkspace`) sta **in flusso**: i messaggi partono
          // sotto di lei, quindi non serve più nessun padding di compensazione — era un numero
          // magico che proteggeva solo il primo messaggio, non quello che scorreva.
          "pt-4",
        )}
      >
        <div
          ref={messagesContentRef}
          key={`chat-content-${chatSwitchRef.current.nonce}`}
          className={cn(
            "space-y-3 md:space-y-4",
            FLUSSO_CHAT,
            // Solo al cambio chat (nonce > 0): 120 ms di dissolvenza, mai al reload.
            chatSwitchRef.current.nonce > 0 && "chat-fade-in",
          )}
        >
        {hasMore && (
          <div className="flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              loading={loadingMore}
              onClick={() => void loadMoreMessages()}
            >
              {t("chat.loadMore")}
            </Button>
          </div>
        )}

        {/*
         * Lo stato vuoto **insegna il dominio**: nome e ruolo dell'agente, e 3 domande di
         * partenza che il plugin ha dichiarato (`starters`). Prima era una riga grigia con
         * 700 px di vuoto intorno: non diceva cosa sa fare l'agente, né da dove cominciare.
         * Il click riempie il campo — non invia: così si può correggere prima di premere Invio.
         */}
        {visibleMessages.length === 0 && !isStreaming && messaggiNonCaricati && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-danger bg-danger-soft px-3 py-2 text-meta text-danger"
          >
            <span>{t("chat.messagesLoadError")}</span>
            <Button
              size="sm"
              variant="secondary"
              loading={latestQuery.isFetching}
              onClick={() => void latestQuery.refetch()}
            >
              {t("common.retry")}
            </Button>
          </div>
        )}
        {messaggiInCaricamento && (
          <div
            role="status"
            aria-label={t("common.loading")}
            className="space-y-4 py-4"
          >
            <div className="flex justify-end">
              <Skeleton className="h-10 w-48 rounded-control" />
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Skeleton className="size-4 shrink-0 rounded-control" />
                <Skeleton className="h-3.5 w-24 rounded-control" />
              </div>
              <div className="max-w-[var(--reading-column)] space-y-2">
                <Skeleton className="h-3.5 w-3/4 rounded-control" />
                <Skeleton className="h-3.5 w-1/2 rounded-control" />
              </div>
            </div>
          </div>
        )}
        {visibleMessages.length === 0 &&
          !isStreaming &&
          !messaggiNonCaricati &&
          !messaggiInCaricamento && (
            <div className="flex max-w-[var(--reading-column)] flex-col items-start gap-4 py-8 md:py-12">
              <div className="flex items-start gap-3">
                <ChatAvatar
                  name={agenteCorrente?.name ?? "?"}
                  icon={agenteCorrente?.icon}
                  tone="agent"
                  size="md"
                />
                <div className="min-w-0">
                  <p className="text-title font-semibold text-primary">
                    {agenteCorrente?.name ?? t("chat.emptyStateTitle")}
                  </p>
                  {agenteCorrente?.description ? (
                    <p className="mt-1 text-meta text-muted">
                      {agenteCorrente.description}
                    </p>
                  ) : null}
                </div>
              </div>
              {(agenteCorrente?.starters?.length ?? 0) > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {agenteCorrente!.starters!.map((testo) => (
                    <button
                      key={testo}
                      type="button"
                      onClick={() => {
                        setInput(testo);
                        textareaRef.current?.focus();
                      }}
                      className="tap-target rounded-control bg-surface px-3 py-2 text-left text-meta text-secondary shadow-soft ring-1 ring-subtle transition-[background-color,color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated hover:text-primary hover:ring-strong active:scale-[0.98]"
                    >
                      {testo}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}

        {visibleMessages.map((msg) => {
          const delivered = mergeAttachments(
            msg.attachments,
            msg.role === "assistant" ? deliveredByTurn[msg.turnId] : undefined,
          );
          const turnActions =
            msg.role === "assistant" ? actionsByTurn[msg.turnId] : undefined;
          const isSessionMessage =
            sessionBornIdsRef.current.has(msg.id) ||
            (seededChatIdRef.current === activeChatId &&
              !knownOldIdsRef.current.has(msg.id));
          const author = msg.author ?? null;
          // Le proprie bolle stanno a destra; quelle degli altri membri e dell'agente a
          // sinistra, con nome e avatar (ticket 173). Un messaggio legacy senza autore
          // era di chi ha aperto la chat: per chi guarda, è una bolla propria.
          const isOwn = msg.role === "user" && (!author || author.id === userId);
          // La bolla con un widget non ha il tetto della colonna di lettura: prende tutto lo
          // spazio. La riga delle azioni deve seguire la stessa misura.
          const bollaWidget =
            hasWidget(msg.content) ||
            (msg.parts?.some((part) => part.kind === "text" && hasWidget(part.text)) ?? false);
          return (
            <div
              key={msg.id}
              role="article"
              className={cn(
                "group",
                isOwn && "flex flex-col items-end gap-1",
                // Solo le bolle comparse dopo il caricamento della chat: la cronologia
                // letta dal server non si anima (sarebbe una cascata a ogni apertura).
                freshEntryIdsRef.current.has(msg.id) && "chat-enter",
              )}
            >
              {msg.role === "user" ? (
                isOwn ? (
                  <>
                    {/* D5: la propria bolla è neutra (`bg-elevated`), `rounded-control`, a destra. */}
                    <div className="max-w-[min(92%,var(--reading-column))] whitespace-pre-wrap rounded-control bg-elevated px-3 py-2 text-body text-primary md:max-w-[min(85%,var(--reading-column))] md:px-4">
                      <MentionText text={testoMostrato(msg.content)} />
                    </div>
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2 px-1">
                        {msg.attachments.map((file) => (
                          <AttachmentPill key={file.id} attachment={file} />
                        ))}
                      </div>
                    )}
                    <div className="tap-actions flex items-center gap-1 pr-1">
                      {msg.steerNote && (
                        <span className="text-micro text-accent-ink">
                          {msg.steerNote}
                        </span>
                      )}
                      {msg.content.trim().length > 0 && (
                        <CopyButton
                          text={msg.content}
                          label={t("common.copyMessage")}
                          className="text-muted hover:bg-elevated hover:text-primary"
                        />
                      )}
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                    <ChatAvatar
                      name={author?.name ?? "?"}
                      image={author?.image ?? null}
                      className="size-6 md:row-span-2 md:size-8 md:self-start"
                    />
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 truncate text-meta font-medium text-secondary">
                        {author?.name ?? "?"}
                      </span>
                      {messageTimeLabel(msg.createdAt) ? (
                        <>
                          <span aria-hidden="true" className="text-micro text-muted">
                            ·
                          </span>
                          <time
                            dateTime={msg.createdAt}
                            className="shrink-0 text-data tabular-nums text-muted"
                          >
                            {messageTimeLabel(msg.createdAt)}
                          </time>
                        </>
                      ) : null}
                    </div>
                    <div className="col-span-2 flex min-w-0 flex-col items-start gap-1 md:col-span-1 md:col-start-2">
                      <div className="max-w-[min(92%,var(--reading-column))] whitespace-pre-wrap rounded-card bg-elevated px-3 py-2 text-body text-primary md:max-w-[min(85%,var(--reading-column))] md:px-4">
                        <MentionText text={testoMostrato(msg.content)} />
                      </div>
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {msg.attachments.map((file) => (
                            <AttachmentPill key={file.id} attachment={file} />
                          ))}
                        </div>
                      )}
                      <div className="tap-actions flex items-center gap-1">
                        {msg.content.trim().length > 0 && (
                          <CopyButton
                            text={msg.content}
                            label={t("common.copyMessage")}
                            className="text-muted hover:bg-elevated hover:text-primary"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <div className="space-y-1.5">
                  <AgentMessageHeader
                    name={agenteBolla?.name ?? "?"}
                    icon={agenteBolla?.icon}
                    createdAt={msg.createdAt}
                  />
                  <div className="min-w-0">
                    <AssistantTurnContent
                      idPrefix={msg.id}
                      parts={msg.parts}
                      content={msg.content}
                      toolSummary={msg.toolSummary}
                      isStreaming={false}
                      onWidgetAction={handleWidgetAction}
                      onWidgetRepair={handleWidgetRepair}
                      {...(isSessionMessage
                        ? {
                            onWidgetAutoRepair: (widgetError: string) =>
                              handleWidgetAutoRepair(widgetError, msg.id),
                          }
                        : {})}
                      onWidgetSuccess={handleWidgetSuccess}
                      {...(toolProvider ? { toolProvider } : {})}
                      deliveredSlot={
                        delivered.length > 0 ? (
                          <div className="flex flex-wrap gap-2 border-t border-subtle pt-3">
                            {delivered.map((file) => (
                              <AttachmentPill key={file.id} attachment={file} />
                            ))}
                          </div>
                        ) : undefined
                      }
                      actionsSlot={
                        msg.content.trim().length > 0 ? (
                          // La riga delle azioni sta **sotto il testo**, alla sua stessa misura:
                          // il tetto è `--reading-column` in `ch`, quindi vale il **corpo del
                          // testo** (`text-body`).
                          <div
                            className={cn(
                              "tap-actions mt-1 flex items-center justify-end text-body",
                              bollaWidget
                                ? "w-full"
                                : "max-w-[var(--reading-column)]",
                            )}
                          >
                            <CopyButton
                              text={msg.content}
                              label={t("common.copyMessage")}
                              className="text-muted hover:bg-elevated hover:text-primary"
                            />
                          </div>
                        ) : undefined
                      }
                    />
                    <TurnActions
                      actions={turnActions}
                      hitlRenderers={hitlRenderers}
                      onActionResolved={handleActionResolved}
                      onActionsCommitted={onActionsCommitted}
                      onUnauthorized={handleUnauthorized}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Azioni HITL orfane (G-41) */}
        {orphanTurns.map(([turnId, actions]) => (
          <HitlCarousel
            key={`orphan-${turnId}`}
            actions={actions}
            renderers={hitlRenderers}
            onActionResolved={handleActionResolved}
            onActionsCommitted={onActionsCommitted}
            onUnauthorized={handleUnauthorized}
          />
        ))}

        {/* Turno attivo in streaming */}
        {isStreaming &&
          (parts.length > 0 ||
            isWaiting ||
            steerNotice ||
            Boolean(currentTurnId && actionsByTurn[currentTurnId]?.length)) && (
            <div className="chat-enter space-y-1.5">
            <AgentMessageHeader
              name={agenteBolla?.name ?? "?"}
              icon={agenteBolla?.icon}
            />
            <div className="group min-w-0">
            <AssistantTurnContent
              idPrefix={currentTurnId ?? "streaming"}
              parts={parts}
              content=""
              isStreaming={true}
              onWidgetAction={handleWidgetAction}
              onWidgetRepair={handleWidgetRepair}
              onWidgetAutoRepair={handleWidgetAutoRepair}
              isWaiting={isWaiting}
              steerNotice={steerNotice}
              {...(toolProvider ? { toolProvider } : {})}
              deliveredSlot={
                (currentTurnId ? deliveredByTurn[currentTurnId] : undefined)?.length ? (
                  <div className="flex flex-wrap gap-2 border-t border-subtle pt-3">
                    {(deliveredByTurn[currentTurnId as string] ?? []).map((file) => (
                      <AttachmentPill key={file.id} attachment={file} />
                    ))}
                  </div>
                ) : undefined
              }
            />
            <TurnActions
              actions={currentTurnId ? actionsByTurn[currentTurnId] : undefined}
              hitlRenderers={hitlRenderers}
              onActionResolved={handleActionResolved}
              onActionsCommitted={onActionsCommitted}
              onUnauthorized={handleUnauthorized}
              // Finché il turno è in streaming la card resta visibile ma non cliccabile:
              // evita conferme o clic transitori prima della chiusura del turno.
              disabled
            />
            </div>
            </div>
          )}

        {activeTurnId && !isStreaming && (
          <div className="chat-enter-fast flex items-center gap-2 rounded-control border border-subtle bg-elevated/45 px-3 py-2 text-meta text-secondary">
            {steerNotice ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
            ) : (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
            )}
            <span>{steerNotice ?? t("chat.turnRunning")}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="chat-enter-fast flex items-center justify-between gap-2 rounded-control border border-danger bg-danger-soft px-3 py-2 text-meta text-danger"
          >
            <span>{error}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={clearError}
              className="shrink-0 text-danger hover:bg-danger/10 hover:text-danger"
            >
              {t("chat.closeError")}
            </Button>
          </div>
        )}
        <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer (dettatura-friendly, safe-area-inset-bottom, supporta steer durante il run) */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setIsDraggingFiles(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDraggingFiles(false);
          }
        }}
        onDrop={(e) => {
          setIsDraggingFiles(false);
          if (!e.dataTransfer.files?.length) return;
          e.preventDefault();
          void handleFilesPicked(e.dataTransfer.files);
        }}
        className="shrink-0 bg-canvas pb-2 pt-2 md:pb-[max(0.75rem,var(--kb-inset,env(safe-area-inset-bottom)))]"
      >
        {/* Lo stesso flusso dei messaggi: il campo di scrittura e le bolle condividono i bordi. */}
        <div className={FLUSSO_CHAT}>
        {/* Coda della chat (ticket 152): quante richieste aspettano, e "ferma la coda".
            Ticket 167: la striscia apre l'elenco di cosa aspetta e si annulla un elemento.
            Niente riordino né modifica: quello che manca è una feature, non una svista. */}
        {queue && (
          <QueueInspector
            queue={queue}
            onRefresh={() => void refreshQueue(activeChatIdRef.current)}
            onTogglePaused={() => void toggleQueuePaused()}
            onCancel={(itemId) => void cancelQueueItem(itemId)}
            cancellingId={cancellingQueueId}
          />
        )}
        {(pendingFiles.length > 0 || uploadingFiles > 0) && (
          <div className="chat-enter-fast mb-2 flex flex-wrap items-center gap-2">
            {pendingFiles.map((file) => (
              <AttachmentPill
                key={file.id}
                attachment={file}
                onRemove={() =>
                  setPendingFiles((prev) => prev.filter((f) => f.id !== file.id))
                }
              />
            ))}
            {uploadingFiles > 0 && (
              <span className="text-micro text-muted">
                {t("chat.attachmentUploading", { n: String(uploadingFiles) })}
              </span>
            )}
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          {...(acceptAnyFile ? {} : { accept: ATTACHMENT_ACCEPT })}
          hidden
          onChange={(e) => {
            void handleFilesPicked(e.target.files);
            e.target.value = "";
          }}
        />
        <div
          className={cn(
            "flex w-full items-end gap-2 rounded-card bg-surface py-2 pl-3 pr-2 shadow-soft ring-1 ring-subtle transition-[box-shadow,background-color] duration-[var(--motion-fast)] ease-[var(--ease-out)] focus-within:shadow-[0_0_0_4px_var(--composer-focus-glow),var(--shadow-lift)] focus-within:ring-2 focus-within:ring-[var(--composer-focus-ring)] md:pl-4",
            isDraggingFiles && "bg-accent-soft/25 ring-2 ring-accent",
          )}
        >
          <IconButton
            variant="ghost"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t("chat.attachmentAttach")}
            title={t("chat.attachmentAttach")}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <Paperclip className="h-4 w-4" />
          </IconButton>

          <textarea
            ref={textareaRef}
            rows={1}
            aria-label={t("chat.placeholder")}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
              // `Esc` non si legge qui: lo segue il listener in cattura su `window` (vedi sopra),
              // perché l'overlay di sviluppo ferma l'evento prima del campo.
            }}
            placeholder={
              turnActive
                ? t("chat.steerPlaceholder")
                : t("chat.placeholder")
            }
            className={cn(
              "max-h-32 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-field text-primary outline-none placeholder:text-muted focus:outline-none focus-visible:outline-none",
              !input && "overflow-hidden whitespace-nowrap placeholder:truncate",
            )}
          />

          {/* Interrompi entra con `chat-pop` (opacity + scala, 140 ms) invece di comparire
              a scatto accanto a Invia. */}
          {turnActive && (
            <IconButton
              size="sm"
              variant="danger"
              onClick={() => void handleAbort()}
              aria-label={t("chat.abortAria")}
              title={t("chat.abortAria")}
              className="chat-pop h-9 w-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </IconButton>
          )}

          {/* Invia c'è **sempre**, anche a turno attivo e campo vuoto: prima compariva alla
              prima lettera digitata e il campo si restringeva di 36 px sotto le dita (e
              spariva svuotandolo). Da spento è `surface`, da acceso `accent`: il passaggio
              è una transizione di colore (`chat-morph`), non uno scambio di bottone. */}
          <IconButton
            type="submit"
            variant={
              (!input.trim() && pendingFiles.length === 0) || uploadingFiles > 0
                ? "surface"
                : "accent"
            }
            disabled={(!input.trim() && pendingFiles.length === 0) || uploadingFiles > 0}
            aria-label={t("chat.sendAria")}
            title={turnActive ? t("chat.sendSteerTitle") : t("chat.sendAria")}
            className="chat-morph pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <Send className="h-4 w-4" />
          </IconButton>
        </div>
        </div>
      </form>

    </div>
  );
}
