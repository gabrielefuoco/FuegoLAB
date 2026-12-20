import { useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  House,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { formatContextTokens } from "@/core/chat/chatState";
import { t } from "@/core/i18n/strings.it";
import type { StringKey } from "@/core/i18n/strings.it";
import { UnreadBadge, useUnreadBadges } from "@/core/notifications";
import {
  Button,
  IconButton,
  SearchField,
  SegmentedControl,
  Tooltip,
  cn,
  useChangedAfterMount,
} from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { BrandMark } from "./BrandMark";
import { RailStrip } from "./RailStrip";
import {
  agentBadgeLabel,
  agentInitial,
  agentRailVisible,
  chatTimeLabel,
  groupChats,
  instanceInitial,
} from "./shell";
import type { AgentLike, ChatGroupKey, InstanceLike } from "./shell";

/** Le tre cose che la colonna può mostrare: è la pillola, non tre comandi sparsi. */
type Vista = "recenti" | "archiviate" | "cerca";

const ETICHETTE_GRUPPO: Record<ChatGroupKey, StringKey> = {
  today: "shell.groupToday",
  yesterday: "shell.groupYesterday",
  week: "shell.groupWeek",
  older: "shell.groupOlder",
};

export interface AppSidebarProps {
  /** Chat dell'app, comprese le archiviate (che qui non si mostrano). */
  chats: ChatSummary[];
  activeChatId: string | null;
  /** Chat con un turno in corso: la sua riga porta lo spinner. */
  streamingChatId: string | null;
  onSelectChat: (chatId: string) => void;
  /**
   * Le azioni sulla singola chat. Assenti nel prototipo: la riga mostra il menu solo se ci sono,
   * così non si disegna un comando che non fa niente.
   */
  onRenameChat?: (chatId: string, title: string) => Promise<void>;
  onToggleArchiveChat?: (chatId: string) => Promise<void>;
  onDeleteChat?: (chatId: string) => Promise<void>;
  onNewChat: () => void;
  onOpenSettings: () => void;
  /** Il nome dell'app: la colonna **è** l'intestazione (la top bar non c'è più). */
  title: string;
  subtitle?: string;
  /** Solo desktop: il rail che si chiude. La sidebar mobile è una vista piena. */
  collapsed?: boolean;
  onCollapse?: () => void;
  onExpand?: () => void;
  /** Mobile: la testata chiude la vista invece di richiuderla a rail. */
  variant?: "desktop" | "mobile";
  onClose?: () => void;
  /**
   * Mobile: gli agenti sono una riga di avatar in cima alla vista piena (il rail da
   * 56 px è solo desktop — su un telefono sarebbe una colonna rubata alla chat).
   * Assenti o uno solo = nessuna riga.
   */
  agents?: readonly AgentLike[];
  activeAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  /**
   * Le istanze dell'app (ticket 175): quando il livello istanza esiste, il rail le elenca
   * sopra gli agenti e sul telefono diventano una riga di avatar, come gli agenti.
   */
  instances?: readonly InstanceLike[];
  activeInstanceId?: string | null;
  onSelectInstance?: (instanceId: string) => void;
  /** Il «+» che apre la creazione di un'istanza. */
  onNewInstance?: () => void;
  /** Il nome dell'istanza attiva, accanto al nome dell'app nella testata. */
  instanceName?: string;
  /**
   * Il rail ha già il marchio: la colonna da 240 px **non lo ripete**. In testata resta
   * l'identità dell'app — nome e descrizione — perché la top bar non esiste più.
   */
  railMode?: boolean;
  /**
   * La **striscia** da 56 px, la stessa in tutte e due le forme: colonna chiusa di un'app a un
   * agente e rail di un'app a più agenti. È lo stesso componente con lo stesso inventario di
   * comandi; l'unica differenza sono gli `agents`, che qui sotto compaiono se ci sono.
   */
  strip?: boolean;
  /** Nella forma a striscia: la colonna accanto è aperta? (marchio = insegna o comando). */
  historyOpen?: boolean;
  /** Nella forma a striscia: apre/chiude la colonna. */
  onToggleHistory?: () => void;
  /** La casa in fondo: torna al Launcher. */
  onHome?: () => void;
}

/**
 * La cronologia, a sinistra — l'unico posto in cui vive.
 *
 * Il collasso **non anima la larghezza**: animare `width` rifarebbe il layout di tutta la
 * colonna a ogni frame, chat e widget compresi (DESIGN.md, «Fluido e aggiornato»). Sono due
 * forme, non un pannello che scorre.
 *
 * Il marchio è il tasto indietro (torna al Launcher) e il comando di collasso è un bottone
 * suo: erano lo stesso bottone, e chi voleva solo chiudere la colonna finiva per uscire
 * dall'app.
 */
export function AppSidebar({
  chats,
  activeChatId,
  streamingChatId,
  onSelectChat,
  onRenameChat,
  onToggleArchiveChat,
  onDeleteChat,
  onNewChat,
  onOpenSettings,
  title,
  collapsed = false,
  onCollapse,
  onExpand,
  variant = "desktop",
  onClose,
  agents = [],
  activeAgentId = null,
  onSelectAgent,
  instances = [],
  activeInstanceId = null,
  onSelectInstance,
  onNewInstance,
  instanceName,
  railMode = false,
  strip = false,
  historyOpen = false,
  onToggleHistory,
  onHome,
}: AppSidebarProps) {
  const navigate = useNavigate();
  const badges = useUnreadBadges();
  const [vista, setVista] = useState<Vista>("recenti");
  const [ricerca, setRicerca] = useState("");
  const vistaAnimated = useChangedAfterMount(vista);

  const mobile = variant === "mobile";
  const mostraStriscia = strip || collapsed;
  const attive = useMemo(() => chats.filter((c) => !c.archived), [chats]);
  const archiviate = useMemo(() => chats.filter((c) => c.archived), [chats]);

  /* Cercare è una **vista**, non un campo sempre aperto: prima il campo stava sopra la lista e
     «Archiviate» in fondo, fuori dallo sguardo e in una posizione che dipendeva da quante chat
     avevi — più chat, più in basso il comando. Ora sono un comando solo, fermo in cima, e la
     lista mostra la scelta. */
  const elenco =
    vista === "archiviate"
      ? archiviate
      : vista === "cerca"
        ? chats
        : attive;
  const queryRicerca = ricerca.trim();

  const filtrate = useMemo(() => {
    const query = queryRicerca.toLowerCase();
    if (!query) return elenco;
    return elenco.filter((chat) => chat.title.toLowerCase().includes(query));
  }, [elenco, queryRicerca]);

  const cambiaVista = (next: Vista) => {
    setVista(next);
    // Il testo di ricerca appartiene alla vista «cerca»: portarlo altrove filtra di nascosto.
    if (next !== "cerca") setRicerca("");
  };

  const gruppi = useMemo(() => groupChats(filtrate), [filtrate]);

  const pillola = (
    <div className="shrink-0 px-3 pb-2">
      <SegmentedControl
        ariaLabel={t("chat.historyAria")}
        semantics="tabs"
        size="sm"
        fullWidth
        className="bg-elevated"
        collapseInactive
        value={vista}
        onChange={cambiaVista}
        options={[
          { value: "recenti", label: t("shell.recentChats"), icon: MessageSquare },
          {
            value: "archiviate",
            label: t("shell.archived"),
            icon: Archive,
            // Zero non è un dato: è il segno che la vista esiste ed è vuota, e lo dice la
            // lista quando la apri.
            ...(archiviate.length > 0 ? { count: archiviate.length } : {}),
          },
          { value: "cerca", label: t("shell.search"), icon: Search },
        ]}
      />
    </div>
  );

  const campoRicerca =
    vista === "cerca" ? (
      <div className="motion-rise-fast shrink-0 px-3 pb-2">
        <SearchField
          variant="inset"
          autoFocus
          value={ricerca}
          onChange={setRicerca}
          placeholder={t("shell.searchPlaceholder")}
          ariaLabel={t("shell.searchAria")}
          clearAriaLabel={t("common.clearSearch")}
        />
      </div>
    ) : null;

  const lista = (
    <>
      {pillola}
      {campoRicerca}

      <div
        key={vista}
        className={cn(
          "scroll-slim min-h-0 flex-1 overflow-y-auto px-3 pb-3",
          vistaAnimated && "motion-rise-fast",
        )}
      >
        {gruppi.map((gruppo) => (
          <div key={gruppo.key} className="pb-1">
            <p className="px-2 pb-1 pt-3 text-micro font-medium uppercase tracking-wider text-muted">
              {t(ETICHETTE_GRUPPO[gruppo.key])}
            </p>
            {gruppo.chats.map((chat) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                active={chat.id === activeChatId}
                streaming={chat.id === streamingChatId}
                showArchivedHint={vista === "cerca"}
                onSelect={() => onSelectChat(chat.id)}
                {...(onRenameChat ? { onRename: onRenameChat } : {})}
                {...(onToggleArchiveChat ? { onToggleArchive: onToggleArchiveChat } : {})}
                {...(onDeleteChat ? { onDelete: onDeleteChat } : {})}
              />
            ))}
          </div>
        ))}

        {vista === "cerca" && queryRicerca.length > 0 && filtrate.length === 0 ? (
          <div className="px-2 py-6 text-center text-meta text-muted">
            <p>{t("shell.noResults", { query: queryRicerca })}</p>
            <p className="pt-1">{t("shell.noResultsHint")}</p>
          </div>
        ) : elenco.length === 0 ? (
          <p className="px-2 py-6 text-center text-meta text-muted">
            {vista === "archiviate" ? t("chat.noArchivedChats") : t("shell.noChats")}
          </p>
        ) : null}
      </div>
    </>
  );

  /*
   * La testata **è** l'identità: marchio (che è il tasto indietro), nome dell'app. **Altezza
   * fissa** (`h-14` = 56) in tutte e due le colonne da 240: prima era 68,3 in un'app e 53,1
   * nell'altra — perché la tagline andava a capo in una e no nell'altra — e la prima riga della
   * cronologia cadeva a due altezze diverse. La tagline resta nel Launcher: qui è rumore.
   *
   * Il comando di collasso è lo **stesso** del rail: `PanelLeftClose` in un `IconButton md`
   * (36×36). Prima qui era un `chevron-left` 32×32 a destra e nel rail un `panel-left-close`
   * 36×36 a sinistra: due disegni, due scatole, due posti per lo stesso gesto.
   */
  const testata = (
    <div className="flex h-14 shrink-0 items-center gap-3 px-3">
      {/* Da aperta il marchio **non ha nessuna funzione**: è l'insegna della colonna. Il
          ritorno al Launcher è la casa, in fondo (sopra le impostazioni). */}
      {mobile || !railMode ? (
        <span aria-hidden="true" className="shrink-0">
          <BrandMark className="h-9 w-9" />
        </span>
      ) : null}
      <p className="min-w-0 flex-1 truncate text-title font-semibold text-primary">
        {title}
        {instanceName ? (
          <span className="ml-1.5 text-meta font-normal text-muted">{instanceName}</span>
        ) : null}
      </p>
      {mobile ? (
        <IconButton
          size="md"
          variant="ghost"
          onClick={onClose}
          aria-label={t("shell.closeSidebarAria")}
        >
          <PanelLeftClose className="h-4 w-4" />
        </IconButton>
      ) : (
        <Tooltip label={t("shell.collapseAria")} side="bottom">
          <IconButton
            size="md"
            variant="ghost"
            onClick={onCollapse}
            aria-label={t("shell.collapseAria")}
          >
            <PanelLeftClose className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      )}
    </div>
  );

  const nuovaChat = (
    <div className="shrink-0 px-3 pb-2">
      <Button
        fullWidth
        variant="soft"
        leadingIcon={<Plus className="h-4 w-4" />}
        onClick={onNewChat}
      >
        {t("shell.newChat")}
      </Button>
    </div>
  );

  /* In fondo alla colonna: la **casa** (→ Launcher) e, sotto, le impostazioni. La casa non sta
     in testata: là c'è il marchio, che da chiusa apre la cronologia. */
  const pieDiColonna = (
    <div className="flex shrink-0 flex-col gap-1 border-t border-subtle p-3">
      <button
        type="button"
        onClick={() => (onHome ? onHome() : navigate("/"))}
        aria-label={
          badges.total > 0
            ? `${t("launcher.backToLauncher")}, ${t("notifications.badgeAria", { count: badges.total })}`
            : t("launcher.backToLauncher")
        }
        className="tap-target flex min-h-11 w-full items-center gap-3 rounded-control px-2 py-2 text-meta text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated hover:text-primary"
      >
        <House className="h-4 w-4 shrink-0" />
        <span>{t("launcher.home")}</span>
        <UnreadBadge count={badges.total} className="ml-auto" />
      </button>
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label={t("shell.settings")}
        className="tap-target flex min-h-11 w-full items-center gap-3 rounded-control px-2 py-2 text-meta text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated hover:text-primary"
      >
        <Settings className="h-4 w-4 shrink-0" />
        <span>{t("shell.settings")}</span>
      </button>
    </div>
  );

  if (mobile) {
    return (
      <div className="flex h-full flex-col bg-surface">
        {testata}
        {instances.length > 0 && onSelectInstance ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 pb-2">
            {instances.map((instance) => {
              const nonLette = badges.byInstanceId[instance.id] ?? 0;
              return (
                <IconButton
                  key={instance.id}
                  size="md"
                  variant={instance.id === activeInstanceId ? "accent" : "ghost"}
                  onClick={() => onSelectInstance(instance.id)}
                  aria-pressed={instance.id === activeInstanceId}
                  aria-label={
                    nonLette > 0
                      ? `${t("shell.openInstance", { name: instance.name })}, ${t("notifications.badgeAria", { count: nonLette })}`
                      : t("shell.openInstance", { name: instance.name })
                  }
                  className="relative text-meta font-semibold uppercase"
                >
                  <span aria-hidden="true">{instanceInitial(instance.name)}</span>
                  <UnreadBadge
                    count={nonLette}
                    className="absolute -right-0.5 -top-0.5"
                  />
                </IconButton>
              );
            })}
            {onNewInstance ? (
              <IconButton
                size="md"
                variant="ghost"
                onClick={onNewInstance}
                aria-label={t("shell.newInstance")}
              >
                <Plus className="h-4 w-4" />
              </IconButton>
            ) : null}
            <span className="min-w-0 flex-1 truncate pl-1 text-micro text-muted">
              {instanceName}
            </span>
          </div>
        ) : null}
        {agentRailVisible(agents) && onSelectAgent ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 pb-2">
            {agents.map((agent) => (
              <IconButton
                key={agent.id}
                size="md"
                variant={agent.id === activeAgentId ? "accent" : "ghost"}
                onClick={() => onSelectAgent(agent.id)}
                aria-pressed={agent.id === activeAgentId}
                aria-label={t("shell.selectAgent", { name: agent.name ?? agent.id })}
                className="text-meta font-semibold uppercase"
              >
                {agent.icon ? (
                  <agent.icon className="h-4 w-4" />
                ) : (
                  <span aria-hidden="true">{agentInitial(agent)}</span>
                )}
              </IconButton>
            ))}
            <span className="min-w-0 flex-1 truncate pl-1 text-micro text-muted">
              {agentBadgeLabel(agents, activeAgentId)}
            </span>
          </div>
        ) : null}
        {nuovaChat}
        {lista}
        {pieDiColonna}
      </div>
    );
  }

  /*
   * Due forme, non un pannello che scorre: espansa è la colonna da 240px, collassata È la
   * colonna da 56px. L'ombra non sta qui: la mette il gruppo che contiene rail e colonna, così
   * il bordo è **una** cucitura sola (due ombre accostate facevano una striscia sporca).
   */
  return (
    <aside
      className={cn(
        "flex flex-col bg-surface",
        /*
         * La striscia sta **in flusso** (`relative`, e sopra la colonna per i popup): è un
         * elemento del gruppo, non un pannello appoggiato sul bordo. La colonna invece è
         * `absolute` dentro il proprio contenitore da 264 px — è così che il collasso non anima
         * la larghezza.
         */
        mostraStriscia
          ? "relative z-[var(--z-floating)] w-14 shrink-0"
          : "absolute inset-y-0 left-0 z-[var(--z-chrome)] w-[264px]",
      )}
    >
      {mostraStriscia ? (
        /*
         * Chiusa è la **stessa striscia** del rail degli agenti (`RailStrip`), senza l'elenco
         * degli agenti: il marchio (che apre la colonna), nuova chat, e in fondo casa e
         * impostazioni, ognuno col suo nome in un popup.
         */
        <RailStrip
          ariaLabel={
            instances.length > 0
              ? t("shell.switcherAria")
              : railMode
                ? t("shell.agentsAria")
                : t("chat.historyAria")
          }
          agents={agents}
          activeAgentId={activeAgentId}
          {...(onSelectAgent ? { onSelectAgent } : {})}
          instances={instances}
          activeInstanceId={activeInstanceId}
          {...(onSelectInstance ? { onSelectInstance } : {})}
          {...(onNewInstance ? { onNewInstance } : {})}
          onLauncher={onHome ?? (() => navigate("/"))}
          onToggleHistory={onToggleHistory ?? onExpand ?? (() => undefined)}
          historyOpen={historyOpen}
          onNewChat={onNewChat}
          onSettings={onOpenSettings}
        />
      ) : (
        <>
          {testata}
          {nuovaChat}
          {lista}
          {railMode ? null : pieDiColonna}
        </>
      )}
    </aside>
  );
}

function ChatRow({
  chat,
  active,
  streaming,
  showArchivedHint = false,
  onSelect,
  onRename,
  onToggleArchive,
  onDelete,
}: {
  chat: ChatSummary;
  active: boolean;
  streaming: boolean;
  showArchivedHint?: boolean;
  onSelect: () => void;
  onRename?: (chatId: string, title: string) => Promise<void>;
  onToggleArchive?: (chatId: string) => Promise<void>;
  onDelete?: (chatId: string) => Promise<void>;
}) {
  const ctx = formatContextTokens(chat.lastContextTokens);
  const badges = useUnreadBadges();
  const nonLette = badges.byChatId[chat.id] ?? 0;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(chat.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const azioni = Boolean(onRename || onToggleArchive || onDelete);

  const salvaTitolo = async () => {
    const titolo = draft.trim();
    if (!titolo || titolo === chat.title) {
      setEditing(false);
      setDraft(chat.title);
      return;
    }
    setBusy(true);
    try {
      await onRename?.(chat.id, titolo);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void salvaTitolo();
        }}
        className="flex items-center gap-1 rounded-control bg-elevated px-2 py-1.5"
      >
        <input
          type="text"
          autoFocus
          maxLength={120}
          disabled={busy}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setEditing(false);
              setDraft(chat.title);
            }
          }}
          aria-label={t("chat.renameChatAria", { title: chat.title })}
          className="min-w-0 flex-1 rounded-control bg-surface px-2 py-1 text-meta text-primary ring-1 ring-subtle focus:outline-none focus:ring-2 focus:ring-[var(--composer-focus-ring)]"
        />
        <IconButton
          type="submit"
          size="sm"
          variant="accent"
          disabled={busy}
          aria-label={t("chat.saveTitleAria")}
        >
          <Check className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setEditing(false);
            setDraft(chat.title);
          }}
          aria-label={t("chat.cancelRenameAria")}
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      </form>
    );
  }

  return (
    /*
     * Due **fratelli**, non un bottone dentro un bottone: la riga seleziona, il `⋯` apre il menu.
     * Il menu vive in un portal (dentro una lista che scorre verrebbe tagliato) e su touch è
     * sempre visibile, perché `hover` non esiste col dito.
     */
    <div
      className={cn(
        "group/row relative flex items-center rounded-control transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        active
          ? "bg-elevated font-medium text-primary"
          : "text-secondary hover:bg-elevated/60 hover:text-primary",
      )}
    >
      <Tooltip label={ctx ? `${chat.title} · ${ctx}` : chat.title} side="right">
        <button
          type="button"
          onClick={onSelect}
          aria-current={active ? "true" : undefined}
          aria-label={
            nonLette > 0
              ? `${t("shell.openChat", { title: chat.title })}, ${t("notifications.badgeAria", { count: nonLette })}`
              : t("shell.openChat", { title: chat.title })
          }
          className="tap-target flex min-w-0 flex-1 items-center gap-3 py-2 pl-2 pr-1 text-left text-meta"
        >
          <MessageSquare className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{chat.title}</span>
            <span className="block truncate text-micro text-muted">
              {showArchivedHint && chat.archived
                ? `${chatTimeLabel(chat.updatedAt)} · ${t("shell.archivedItem")}`
                : chatTimeLabel(chat.updatedAt)}
            </span>
          </span>
          {/* Stato per chat: le notifiche non lette (numero, ticket 192), altrimenti una
              proposta da confermare, o un turno in corso. I dati sono già nel `ChatSummary`,
              nello stream e nelle notifiche: qui non si inventa niente. */}
          {nonLette > 0 ? (
            <UnreadBadge count={nonLette} />
          ) : chat.pendingCount > 0 ? (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-pill bg-accent"
              aria-label={t("shell.pendingProposal")}
            />
          ) : null}
          {streaming ? (
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-accent"
              aria-label={t("shell.responding")}
            />
          ) : null}
        </button>
      </Tooltip>

      {azioni ? (
        <DropdownMenu onOpenChange={(open) => !open && setConfirmDelete(false)}>
          <DropdownMenuTrigger asChild>
            <IconButton
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={t("chat.rowActionsAria", { title: chat.title })}
              className="mr-1 shrink-0 text-muted opacity-0 transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start">
            {onRename ? (
              <DropdownMenuItem
                aria-label={t("chat.renameChatAria", { title: chat.title })}
                onSelect={() => {
                  setDraft(chat.title);
                  setEditing(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5 text-muted" />
                {t("chat.renameAction")}
              </DropdownMenuItem>
            ) : null}
            {onToggleArchive ? (
              <DropdownMenuItem
                aria-label={
                  chat.archived
                    ? t("chat.restoreChatAria", { title: chat.title })
                    : t("chat.archiveChatAria", { title: chat.title })
                }
                onSelect={() => void onToggleArchive(chat.id)}
              >
                {chat.archived ? (
                  <ArchiveRestore className="h-3.5 w-3.5 text-muted" />
                ) : (
                  <Archive className="h-3.5 w-3.5 text-muted" />
                )}
                {chat.archived ? t("chat.restoreAction") : t("chat.archiveAction")}
              </DropdownMenuItem>
            ) : null}
            {onDelete ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="danger"
                  aria-label={t("chat.deleteChatAria", { title: chat.title })}
                  /* Due tempi nello stesso posto: il primo `onSelect` chiede, il secondo esegue.
                     Una conferma in un dialogo sopra il menu sarebbe un terzo livello. */
                  onSelect={(event) => {
                    if (!confirmDelete) {
                      event.preventDefault();
                      setConfirmDelete(true);
                      return;
                    }
                    void onDelete(chat.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {confirmDelete ? t("common.confirmDelete") : t("chat.deleteAction")}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
