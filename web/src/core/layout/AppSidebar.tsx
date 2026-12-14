import { useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronLeft,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  PanelLeftOpen,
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
import { Button, IconButton, SegmentedControl, Tooltip, cn } from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { BrandMark } from "./BrandMark";
import { agentBadgeLabel, agentInitial, agentRailVisible, chatTimeLabel, groupChats } from "./shell";
import type { AgentLike, ChatGroupKey } from "./shell";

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
   * Il rail ha già il marchio: la colonna da 240 px **non lo ripete**. In testata resta
   * l'identità dell'app — nome e descrizione — perché la top bar non esiste più.
   */
  railMode?: boolean;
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
  subtitle,
  collapsed = false,
  onCollapse,
  onExpand,
  variant = "desktop",
  onClose,
  agents = [],
  activeAgentId = null,
  onSelectAgent,
  railMode = false,
}: AppSidebarProps) {
  const navigate = useNavigate();
  const [vista, setVista] = useState<Vista>("recenti");
  const [ricerca, setRicerca] = useState("");

  const mobile = variant === "mobile";
  const attive = useMemo(() => chats.filter((c) => !c.archived), [chats]);
  const archiviate = useMemo(() => chats.filter((c) => c.archived), [chats]);

  /* Cercare è una **vista**, non un campo sempre aperto: prima il campo stava sopra la lista e
     «Archiviate» in fondo, fuori dallo sguardo e in una posizione che dipendeva da quante chat
     avevi — più chat, più in basso il comando. Ora sono un comando solo, fermo in cima, e la
     lista mostra la scelta. */
  const elenco = vista === "archiviate" ? archiviate : attive;

  const filtrate = useMemo(() => {
    const query = ricerca.trim().toLowerCase();
    if (!query) return elenco;
    return elenco.filter((chat) => chat.title.toLowerCase().includes(query));
  }, [elenco, ricerca]);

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
      <div className="shrink-0 px-3 pb-2">
        <div className="flex items-center gap-2 rounded-control bg-elevated px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            type="search"
            autoFocus
            value={ricerca}
            onChange={(event) => setRicerca(event.target.value)}
            placeholder={t("shell.searchPlaceholder")}
            aria-label={t("shell.searchAria")}
            className="min-w-0 flex-1 bg-transparent text-meta text-primary placeholder:text-muted focus:outline-none"
          />
        </div>
      </div>
    ) : null;

  const lista = (
    <>
      {pillola}
      {campoRicerca}

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {gruppi.map((gruppo) => (
          <div key={gruppo.key} className="pb-1">
            <p className="px-2 pb-1.5 pt-3 text-micro font-medium uppercase tracking-wider text-muted">
              {t(ETICHETTE_GRUPPO[gruppo.key])}
            </p>
            {gruppo.chats.map((chat) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                active={chat.id === activeChatId}
                streaming={chat.id === streamingChatId}
                onSelect={() => onSelectChat(chat.id)}
                {...(onRenameChat ? { onRename: onRenameChat } : {})}
                {...(onToggleArchiveChat ? { onToggleArchive: onToggleArchiveChat } : {})}
                {...(onDeleteChat ? { onDelete: onDeleteChat } : {})}
              />
            ))}
          </div>
        ))}

        {elenco.length === 0 ? (
          <p className="px-2 py-6 text-center text-meta text-muted">
            {vista === "archiviate" ? t("chat.noArchivedChats") : t("shell.noChats")}
          </p>
        ) : null}
        {elenco.length > 0 && filtrate.length === 0 ? (
          <p className="px-2 py-6 text-center text-meta text-muted">
            {t("shell.noResults", { query: ricerca })}
          </p>
        ) : null}
      </div>
    </>
  );

  /* La testata **è** l'identità: marchio (che è anche il tasto indietro), nome dell'app e la
     sua riga. Con il rail accanto il marchio sta là, quindi qui resta il nome — ma non il
     titolo «Conversazioni», che diceva una cosa che la lista dice già. */
  const testata = (
    <div className="flex shrink-0 items-center gap-2.5 px-3 pb-1.5 pt-3">
      {mobile || !railMode ? (
        <button
          type="button"
          onClick={() => navigate("/")}
          aria-label={t("launcher.backToLauncher")}
          className="shrink-0 rounded-card transition-opacity hover:opacity-85"
        >
          <BrandMark className="h-9 w-9" />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-title font-semibold leading-tight text-primary">{title}</p>
        {subtitle ? (
          // Due righe: a 240px la descrizione si troncava a metà parola («Cronologia letture e
          // cons…»), e una frase mutilata sembra un errore più di una frase che va a capo.
          <p className="line-clamp-2 text-micro leading-snug text-muted">{subtitle}</p>
        ) : null}
      </div>
      {mobile ? (
        <Tooltip label={t("shell.closeSidebarAria")} side="bottom">
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label={t("shell.closeSidebarAria")}
          >
            <ChevronLeft className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      ) : railMode ? null : (
        <Tooltip label={t("shell.collapseAria")} side="bottom">
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onCollapse}
            aria-label={t("shell.collapseAria")}
          >
            <ChevronLeft className="h-4 w-4" />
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

  const impostazioni = (
    <div className="shrink-0 p-3">
      <button
        type="button"
        onClick={onOpenSettings}
        className="flex w-full items-center gap-2.5 rounded-control px-2 py-2 text-meta text-secondary transition-colors hover:bg-elevated hover:text-primary"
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
                <span aria-hidden="true">{agentInitial(agent)}</span>
              </IconButton>
            ))}
            <span className="min-w-0 flex-1 truncate pl-1 text-micro text-muted">
              {agentBadgeLabel(agents, activeAgentId)}
            </span>
          </div>
        ) : null}
        {nuovaChat}
        {lista}
        {impostazioni}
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
        "absolute inset-y-0 left-0 z-20 flex flex-col bg-surface",
        collapsed ? "w-14" : "w-60",
      )}
    >
      {collapsed ? (
        /*
         * Chiusa: il marchio (torna al Launcher), il comando che riapre, e le due azioni che
         * hanno senso anche senza lista. Ognuna con il suo nome in un popup — un simbolo muto
         * costringe a indovinare.
         */
        <div className="flex h-full w-14 flex-col items-center gap-1 py-3">
          <Tooltip label={t("launcher.backToLauncher")}>
            <IconButton
              size="md"
              variant="ghost"
              onClick={() => navigate("/")}
              aria-label={t("launcher.backToLauncher")}
              className="hover:bg-elevated"
            >
              <BrandMark className="h-9 w-9" />
            </IconButton>
          </Tooltip>
          <Tooltip label={t("shell.expandAria")}>
            <IconButton
              size="md"
              variant="ghost"
              onClick={onExpand}
              aria-label={t("shell.expandAria")}
              className="hover:bg-elevated"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </IconButton>
          </Tooltip>
          <Tooltip label={t("shell.newChat")}>
            <IconButton
              size="md"
              variant="soft"
              onClick={onNewChat}
              aria-label={t("chat.newChatAria")}
            >
              <Plus className="h-4 w-4" />
            </IconButton>
          </Tooltip>
          <span className="flex-1" />
          <Tooltip label={t("shell.settings")}>
            <IconButton
              size="md"
              variant="ghost"
              onClick={onOpenSettings}
              aria-label={t("shell.settings")}
              className="hover:bg-elevated"
            >
              <Settings className="h-4 w-4" />
            </IconButton>
          </Tooltip>
        </div>
      ) : (
        <>
          {testata}
          {nuovaChat}
          {lista}
          {railMode ? null : impostazioni}
        </>
      )}
    </aside>
  );
}

function ChatRow({
  chat,
  active,
  streaming,
  onSelect,
  onRename,
  onToggleArchive,
  onDelete,
}: {
  chat: ChatSummary;
  active: boolean;
  streaming: boolean;
  onSelect: () => void;
  onRename?: (chatId: string, title: string) => Promise<void>;
  onToggleArchive?: (chatId: string) => Promise<void>;
  onDelete?: (chatId: string) => Promise<void>;
}) {
  const ctx = formatContextTokens(chat.lastContextTokens);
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
          className="min-w-0 flex-1 rounded-control bg-surface px-2 py-1 text-meta text-primary focus:outline-none"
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
        "group/row relative flex items-center rounded-control transition-colors",
        active ? "bg-elevated text-primary" : "text-secondary hover:bg-elevated/60",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "true" : undefined}
        aria-label={t("shell.openChat", { title: chat.title })}
        /*
         * Il contesto (i token) è un'unità **interna**: sta nel tooltip, non sulla riga
         * (DESIGN.md). Prima ogni riga diceva «15:03 · 9.4k ctx»: rumore su tutte le chat, e
         * un numero che all'utente non dice niente.
         */
        title={ctx ? `${chat.title} · ${ctx}` : chat.title}
        className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-2 pr-1 text-left text-meta"
      >
        <MessageSquare className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{chat.title}</span>
          <span className="block truncate text-micro text-muted">
            {chatTimeLabel(chat.updatedAt)}
          </span>
        </span>
        {/* Stato per chat: una proposta da confermare o un turno in corso. I due dati sono già
            nel `ChatSummary` e nello stream: qui non si inventa niente. */}
        {chat.pendingCount > 0 ? (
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

      {azioni ? (
        <DropdownMenu onOpenChange={(open) => !open && setConfirmDelete(false)}>
          <DropdownMenuTrigger asChild>
            <IconButton
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={t("chat.rowActionsAria", { title: chat.title })}
              className="mr-1 shrink-0 text-muted opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start">
            {onRename ? (
              <DropdownMenuItem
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
              <DropdownMenuItem onSelect={() => void onToggleArchive(chat.id)}>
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
