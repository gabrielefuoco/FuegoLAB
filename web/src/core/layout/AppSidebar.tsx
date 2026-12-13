import { useMemo, useState } from "react";
import {
  Archive,
  ArrowLeft,
  ChevronLeft,
  Loader2,
  MessageSquare,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { formatContextTokens } from "@/core/chat/chatState";
import { t } from "@/core/i18n/strings.it";
import type { StringKey } from "@/core/i18n/strings.it";
import { Button, IconButton, SegmentedControl, cn } from "@/core/ui";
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
  onNewChat: () => void;
  onOpenSettings: () => void;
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
   * Il rail ha già Launcher e impostazioni: la colonna da 240 px **non li ripete**. In
   * testata resta solo ciò che le appartiene — il titolo breve («Conversazioni») e il
   * chevron che la chiude. Su telefono il rail non esiste, quindi la variante `mobile`
   * tiene indietro e impostazioni (sono l'unico posto).
   */
  railMode?: boolean;
}

/**
 * La cronologia, a sinistra — l'unico posto in cui vive.
 *
 * Il collasso **non anima la larghezza**: il rail resta nella colonna da 56 px e il pannello da
 * 240 px ci scorre dentro con `translate`. Animare `width` rifarebbe il layout di tutta la
 * colonna a ogni frame, chat e widget compresi (DESIGN.md, «Fluido e aggiornato»).
 */
export function AppSidebar({
  chats,
  activeChatId,
  streamingChatId,
  onSelectChat,
  onNewChat,
  onOpenSettings,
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
    <div className="shrink-0 px-2 pb-2">
      <SegmentedControl
        ariaLabel={t("chat.historyAria")}
        semantics="tabs"
        size="sm"
        fullWidth
        className="bg-canvas"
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
      <div className="shrink-0 px-2 pb-2">
        <div className="flex items-center gap-2 rounded-control bg-canvas px-2.5 py-1.5">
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

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {gruppi.map((gruppo) => (
          <div key={gruppo.key} className="pb-1">
            <p className="px-2 pb-1 pt-1.5 text-micro font-medium uppercase tracking-wider text-muted">
              {t(ETICHETTE_GRUPPO[gruppo.key])}
            </p>
            {gruppo.chats.map((chat) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                active={chat.id === activeChatId}
                streaming={chat.id === streamingChatId}
                onSelect={() => onSelectChat(chat.id)}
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

  const testata =
    mobile || !collapsed ? (
      <div className="flex h-14 shrink-0 items-center gap-2 px-2">
        {/* Con il rail accanto, l'unico controllo della colonna è il suo collasso:
            l'indietro e l'ingranaggio stanno nel rail, una volta sola. */}
        {railMode && !mobile ? null : (
          <IconButton
            size="sm"
            variant="ghost"
            onClick={() => navigate("/")}
            aria-label={t("launcher.backToLauncher")}
            title={t("launcher.backToLauncher")}
          >
            <ArrowLeft className="h-4 w-4" />
          </IconButton>
        )}
        <span className="min-w-0 flex-1 truncate text-title font-medium">
          {mobile ? t("shell.sidebarTitle") : railMode ? t("shell.sidebarTitle") : t("common.appName")}
        </span>
        <IconButton
          size="sm"
          variant="ghost"
          onClick={mobile ? onClose : onCollapse}
          aria-label={mobile ? t("shell.closeSidebarAria") : t("shell.collapseAria")}
          title={mobile ? t("shell.closeSidebarAria") : t("shell.collapseAria")}
        >
          <ChevronLeft className="h-4 w-4" />
        </IconButton>
      </div>
    ) : null;

  const nuovaChat = (
    <div className="shrink-0 px-2 pb-2">
      <Button fullWidth onClick={onNewChat} leadingIcon={<Plus className="h-4 w-4" />}>
        {t("shell.newChat")}
      </Button>
    </div>
  );

  const impostazioni = (
    <div className="p-2">
      <button
        type="button"
        onClick={onOpenSettings}
        title={t("shell.settings")}
        className="flex w-full items-center gap-2 rounded-control px-2 py-2 text-meta text-secondary transition-colors hover:bg-elevated hover:text-primary"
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
          <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 pb-2">
            {agents.map((agent) => (
              <IconButton
                key={agent.id}
                size="md"
                variant={agent.id === activeAgentId ? "accent" : "ghost"}
                onClick={() => onSelectAgent(agent.id)}
                aria-pressed={agent.id === activeAgentId}
                aria-label={t("shell.selectAgent", { name: agent.name ?? agent.id })}
                title={agent.badgeLabel ?? agent.name ?? agent.id}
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
   * colonna da 56px. Traslare un pannello dentro una finestra più stretta faceva vedere il
   * contenuto scivolare via tagliato — e trascinava fuori schermo anche le icone del rail.
   *
   * L'ombra sul bordo destro stacca la colonna dalla tela: a 56px senza ombra il rail sembra
   * parte del contenuto.
   */
  return (
    <aside
      className={cn(
        "absolute inset-y-0 left-0 flex flex-col bg-surface shadow-[1px_0_12px_-6px_rgba(0,0,0,0.28)]",
        collapsed ? "w-14" : "w-60",
      )}
    >
      {collapsed ? (
        /*
         * Una barra chiusa è **un bottone**, non un mini-menu. Prima ci convivevano quattro
         * icone e chi voleva aprire la cronologia finiva su «nuova chat» o sull'ingranaggio —
         * due azioni che non stava chiedendo. Qui non c'è altro da premere: la striscia intera
         * apre, e l'etichetta in verticale dice cosa apre.
         */
        <button
          type="button"
          onClick={onExpand}
          aria-label={t("shell.expandAria")}
          title={t("shell.expandAria")}
          className="group flex h-full w-full cursor-pointer flex-col items-center gap-3 pt-3 text-muted transition-colors hover:bg-elevated hover:text-primary"
        >
          <PanelLeftOpen className="h-4 w-4 shrink-0" />
          <span className="text-micro uppercase tracking-wider [writing-mode:vertical-rl]">
            {t("shell.sidebarTitle")}
          </span>
        </button>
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
}: {
  chat: ChatSummary;
  active: boolean;
  streaming: boolean;
  onSelect: () => void;
}) {
  const ctx = formatContextTokens(chat.lastContextTokens);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? "true" : undefined}
      aria-label={t("shell.openChat", { title: chat.title })}
      title={chat.title}
      className={cn(
        "flex w-full items-center gap-2 rounded-control px-2 py-2 text-left text-meta transition-colors",
        active ? "bg-elevated text-primary" : "text-secondary hover:bg-elevated/60",
      )}
    >
      <MessageSquare className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{chat.title}</span>
        <span className="block truncate text-micro text-muted">
          {chatTimeLabel(chat.updatedAt)}
          {ctx ? ` · ${ctx}` : ""}
        </span>
      </span>
      {/* Stato per chat: una proposta da confermare o un turno in corso. I due dati sono già
          nel `ChatSummary` e nello stream: qui non si inventa niente. */}
      {chat.pendingCount > 0 ? (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-pill bg-accent"
          title={t("shell.pendingProposal")}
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
  );
}
