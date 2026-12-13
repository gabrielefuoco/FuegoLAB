import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  FileText,
  Loader2,
  Search,
  FolderOpen,
  Maximize2,
  MessageSquare,
  Minimize2,
  Palette,
  Pin,
  Plus,
  Settings,
  Sparkles,
  User,
  X,
} from "lucide-react";
import {
  Button,
  Chip,
  IconButton,
  ListRow,
  SegmentedControl,
  cn,
} from "@/core/ui";

/**
 * PROTOTIPO — non è il prodotto. `/__dev/shell`, solo in sviluppo.
 *
 * Decisioni prese guardandolo con l'utente:
 * 1. titolo della top bar = **l'app** (Libri), l'agente è la pillola accanto;
 * 2. sidebar collassata: **niente chat**, solo navigazione;
 * 3. «File» è **una pagina con due schede** a vista grande, e le **skill** stanno lì;
 * 4. pillola con **icone e nomi brevi**;
 * 5. la pillola «Libreria» fa quello che faceva prima: apre il pannello **a fianco** della chat,
 *    **ridimensionabile**, con **full screen**;
 * 6. le impostazioni sono un **popup centrato**;
 * 7. tutto lo **stile morbido** della chat: superfici `bg-surface` + `shadow-soft` + `ring-subtle`,
 *    mai bordi netti.
 */
type Giorno = "oggi" | "ieri" | "settimana";

const CHAT_ATTIVE: {
  id: string;
  titolo: string;
  quando: string;
  ctx: string;
  giorno: Giorno;
  /** Card HITL in attesa: è già nel dato (`ChatSummary.pendingCount`). */
  pending?: number;
  /** Il turno sta girando adesso. */
  streaming?: boolean;
}[] = [
  { id: "1", titolo: "Mostrami la mia libreria", quando: "14:02", ctx: "22.2k", giorno: "oggi", streaming: true },
  { id: "2", titolo: "Proponimi una pagina della libreria", quando: "ieri", ctx: "32.3k", giorno: "ieri", pending: 1 },
  { id: "3", titolo: "Quanti libri ho letto per anno?", quando: "ieri", ctx: "19.6k", giorno: "ieri" },
  { id: "4", titolo: "Il sentiero dei nidi di ragno", quando: "10 dic", ctx: "14.0k", giorno: "settimana" },
  { id: "5", titolo: "Confronta letti e da leggere", quando: "9 dic", ctx: "18.1k", giorno: "settimana" },
];

const GRUPPI: { chiave: Giorno; etichetta: string }[] = [
  { chiave: "oggi", etichetta: "Oggi" },
  { chiave: "ieri", etichetta: "Ieri" },
  { chiave: "settimana", etichetta: "Ultimi 7 giorni" },
];

const LIBRI = [
  ["La casa degli spiriti", "Isabel Allende", "1982", "da leggere"],
  ["Il maestro e Margherita", "Michail Bulgakov", "1967", "da leggere"],
  ["Le città invisibili", "Italo Calvino", "1972", "letto"],
  ["Klara e il sole", "Kazuo Ishiguro", "2021", "letto"],
  ["Fondazione", "Isaac Asimov", "1951", "letto"],
];

const SKILL = [
  ["widget", "Show data inside the chat as a live widget (OpenUI Lang)"],
  ["stile-casa", "Preferenze di tono e formato per le risposte"],
  ["citazioni", "Come citare i libri e le fonti"],
];

type Vista = "chat" | "libreria" | "file";
type Scheda = "file" | "artefatti";

const PANNELLO_MIN = 300;
const PANNELLO_MAX = 720;
const PANNELLO_INIZIALE = 420;

export function ShellProto() {
  const [collassata, setCollassata] = useState(false);
  const [vista, setVista] = useState<Vista>("chat");
  const [fullscreen, setFullscreen] = useState(false);
  const [larghezza, setLarghezza] = useState(PANNELLO_INIZIALE);
  const [scheda, setScheda] = useState<Scheda>("file");
  const [impostazioni, setImpostazioni] = useState(false);
  const [ricerca, setRicerca] = useState("");
  const filtrate = CHAT_ATTIVE.filter((c) =>
    c.titolo.toLowerCase().includes(ricerca.trim().toLowerCase()),
  );
  const [sidebarMobile, setSidebarMobile] = useState(false);

  const pannelloAperto = vista === "libreria";
  // «File» è una **pagina**: sostituisce la chat, non le si affianca.
  const chatVisibile = vista !== "file" && (!pannelloAperto || !fullscreen);

  /* ── ridimensionamento del pannello (mouse + tastiera) ────────────── */
  const trascina = useRef<{ x: number; w: number } | null>(null);
  const iniziaTrascina = (e: React.PointerEvent) => {
    trascina.current = { x: e.clientX, w: larghezza };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const muovi = (e: React.PointerEvent) => {
    if (!trascina.current) return;
    const delta = trascina.current.x - e.clientX; // trascinare a sinistra allarga
    setLarghezza(
      Math.min(PANNELLO_MAX, Math.max(PANNELLO_MIN, trascina.current.w + delta)),
    );
  };
  const fine = () => {
    trascina.current = null;
  };
  const daTastiera = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const passo = e.key === "ArrowLeft" ? 32 : -32;
    setLarghezza((w) => Math.min(PANNELLO_MAX, Math.max(PANNELLO_MIN, w + passo)));
  };

  useEffect(() => {
    if (!impostazioni) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setImpostazioni(false);
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [impostazioni]);

  return (
    <div className="flex h-[100dvh] flex-col bg-canvas text-primary">
      <div className="flex min-h-0 flex-1">
        {/* ── SIDEBAR ─────────────────────────────────────────────────── */}
        <aside
          className={cn(
            "hidden shrink-0 flex-col bg-surface transition-[width] duration-200 md:flex",
            "shadow-[1px_0_0_0_var(--border-subtle)]",
            collassata ? "w-14" : "w-60",
          )}
        >
          <div className={cn("flex h-14 items-center gap-2", collassata ? "justify-center" : "px-2")}>
            <IconButton size="sm" variant="ghost" aria-label="Torna alle app" title="Torna alle app">
              <ArrowLeft className="h-4 w-4" />
            </IconButton>
            {!collassata && (
              <>
                <span className="min-w-0 flex-1 truncate text-title font-medium">FuegoLAB</span>
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setCollassata(true)}
                  aria-label="Richhiudi la barra"
                  title="Richhiudi"
                >
                  <ChevronLeft className="h-4 w-4" />
                </IconButton>
              </>
            )}
          </div>

          <div className={collassata ? "flex flex-col items-center gap-1 px-2 pb-2" : "px-2 pb-2"}>
            {collassata ? (
              <>
                <IconButton size="md" variant="accent" aria-label="Nuova chat" title="Nuova chat">
                  <Plus className="h-4 w-4" />
                </IconButton>
                <IconButton
                  size="md"
                  variant="ghost"
                  onClick={() => setCollassata(false)}
                  aria-label="Apri le conversazioni"
                  title="Conversazioni"
                >
                  <MessageSquare className="h-4 w-4" />
                </IconButton>
              </>
            ) : (
              <Button fullWidth leadingIcon={<Plus className="h-4 w-4" />}>
                Nuova chat
              </Button>
            )}
          </div>

          {!collassata && (
            <>
              {/* RICERCA: con diciassette conversazioni la lista senza filtro è un muro */}
              <div className="px-2 pb-2">
                <div className="flex items-center gap-2 rounded-control bg-canvas px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <input
                    type="search"
                    value={ricerca}
                    onChange={(e) => setRicerca(e.target.value)}
                    placeholder="Cerca nelle conversazioni"
                    aria-label="Cerca nelle conversazioni"
                    className="min-w-0 flex-1 bg-transparent text-meta text-primary placeholder:text-muted focus:outline-none"
                  />
                </div>
              </div>

              <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                {GRUPPI.map((gruppo) => {
                  const lista = filtrate.filter((c) => c.giorno === gruppo.chiave);
                  if (lista.length === 0) return null;
                  return (
                    <div key={gruppo.chiave} className="pb-1">
                      <p className="px-2 pb-1 pt-1.5 text-micro font-medium uppercase tracking-wider text-muted">
                        {gruppo.etichetta}
                      </p>
                      {lista.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={cn(
                            "flex w-full items-center gap-2 rounded-control px-2 py-2 text-left text-meta transition-colors",
                            c.id === "1"
                              ? "bg-elevated text-primary"
                              : "text-secondary hover:bg-elevated/60",
                          )}
                          title={c.titolo}
                        >
                          <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{c.titolo}</span>
                            <span className="block truncate text-micro text-muted">
                              {c.quando} · {c.ctx} ctx
                            </span>
                          </span>
                          {/* stato: una proposta in attesa o un turno in corso */}
                          {c.pending ? (
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-pill bg-accent"
                              title="Una proposta da confermare"
                              aria-label="Una proposta da confermare"
                            />
                          ) : null}
                          {c.streaming ? (
                            <Loader2
                              className="h-3 w-3 shrink-0 animate-spin text-accent"
                              aria-label="Sta rispondendo"
                            />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  );
                })}

                {filtrate.length === 0 ? (
                  <p className="px-2 py-6 text-center text-meta text-muted">
                    Nessuna conversazione per «{ricerca}»
                  </p>
                ) : null}

                <button
                  type="button"
                  className="mt-1 flex w-full items-center gap-2 rounded-control px-2 py-2 text-left text-meta text-secondary transition-colors hover:bg-elevated/60"
                >
                  <Archive className="h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1">Archiviate</span>
                  <span className="text-micro text-muted">0</span>
                </button>
              </div>
            </>
          )}
          {collassata && <div className="flex-1" />}

          <div className={cn("p-2", collassata && "flex justify-center")}>
            <button
              type="button"
              onClick={() => setImpostazioni(true)}
              className={cn(
                "flex w-full items-center gap-2 rounded-control px-2 py-2 text-meta text-secondary transition-colors hover:bg-elevated hover:text-primary",
                collassata && "w-auto justify-center",
              )}
              title="Impostazioni"
            >
              <Settings className="h-4 w-4 shrink-0" />
              {!collassata && <span>Impostazioni</span>}
            </button>
          </div>
        </aside>

        {/* ── COLONNA PRINCIPALE ──────────────────────────────────────── */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-3 bg-surface px-3 shadow-[0_1px_0_0_var(--border-subtle)] md:px-5">
            <IconButton
              size="md"
              variant="ghost"
              className="md:hidden"
              onClick={() => setSidebarMobile(true)}
              aria-label="Apri le conversazioni"
            >
              <MessageSquare className="h-4 w-4" />
            </IconButton>

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <h1 className="truncate text-display font-medium">Libri</h1>
                <Chip size="sm" tone="accent" className="hidden sm:inline-flex">
                  Libraio
                </Chip>
              </div>
              <p className="hidden truncate text-meta text-muted sm:block">
                Cronologia letture e consigli
              </p>
            </div>

            <div className="hidden md:block">
              <SegmentedControl
                ariaLabel="Superficie"
                semantics="tabs"
                value={vista}
                onChange={(v) => setVista(v as Vista)}
                options={[
                  { value: "chat", label: "Chat", icon: MessageSquare },
                  { value: "libreria", label: "Libreria", icon: BookOpen, count: 12 },
                  { value: "file", label: "File", icon: FolderOpen, count: 3 },
                ]}
              />
            </div>
          </header>

          {/* CHAT + PANNELLO affiancati */}
          <div className="flex min-h-0 flex-1">
            {chatVisibile && (
              <div
                className={cn(
                  "flex min-w-0 flex-1 flex-col",
                  // Su telefono il pannello è una vista piena: la chat non resta dietro a 0px.
                  pannelloAperto && "hidden md:flex",
                )}
              >
                <main className="scroll-slim min-h-0 flex-1 overflow-y-auto">
                  <VistaChat />
                </main>
                <div className="shrink-0 px-3 pb-3 md:px-5 md:pb-4">
                  <div className="flex items-end gap-2 rounded-composer bg-surface py-2 pl-4 pr-2 shadow-soft ring-1 ring-subtle">
                    <span className="flex-1 py-1 text-field text-muted">Scrivi un messaggio…</span>
                    <IconButton size="md" variant="accent" aria-label="Invia">
                      <ChevronLeft className="h-4 w-4 rotate-180" />
                    </IconButton>
                  </div>
                </div>
              </div>
            )}

            {pannelloAperto && !fullscreen && (
              <>
                {/* maniglia: 3px visibili, 12px di presa, accento in hover/focus */}
                <div
                  role="separator"
                  aria-label="Ridimensiona la libreria"
                  aria-orientation="vertical"
                  aria-valuenow={larghezza}
                  aria-valuemin={PANNELLO_MIN}
                  aria-valuemax={PANNELLO_MAX}
                  tabIndex={0}
                  onPointerDown={iniziaTrascina}
                  onPointerMove={muovi}
                  onPointerUp={fine}
                  onPointerCancel={fine}
                  onKeyDown={daTastiera}
                  className="group relative z-10 -mx-1.5 hidden w-3 shrink-0 cursor-col-resize touch-none md:block"
                >
                  <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-subtle transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
                </div>
              </>
            )}

            {pannelloAperto && (
              <section
                className={cn(
                  "flex min-h-0 flex-col bg-surface",
                  fullscreen ? "flex-1" : "w-full shrink-0 md:w-[var(--pw)]",
                )}
                style={{ "--pw": `${larghezza}px` } as React.CSSProperties}
              >
                <div className="flex h-12 shrink-0 items-center gap-2 px-3">
                  <BookOpen className="h-4 w-4 shrink-0 text-muted" />
                  <h2 className="min-w-0 flex-1 truncate text-title font-medium">Libreria</h2>
                  <Chip size="sm">12</Chip>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    className="hidden md:inline-flex"
                    onClick={() => setFullscreen((f) => !f)}
                    aria-label={fullscreen ? "Riduci" : "Espandi"}
                    title={fullscreen ? "Riduci" : "Espandi a tutto schermo"}
                  >
                    {fullscreen ? (
                      <Minimize2 className="h-4 w-4" />
                    ) : (
                      <Maximize2 className="h-4 w-4" />
                    )}
                  </IconButton>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setFullscreen(false);
                      setVista("chat");
                    }}
                    aria-label="Chiudi la libreria"
                    title="Chiudi"
                  >
                    <X className="h-4 w-4" />
                  </IconButton>
                </div>
                <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                  <VistaPagina />
                </div>
              </section>
            )}

            {vista === "file" && (
              <section className="flex min-h-0 flex-1 flex-col bg-surface">
                <VistaFile scheda={scheda} onScheda={setScheda} />
              </section>
            )}
          </div>
        </div>
      </div>

      {/* ── BOTTOM BAR (mobile) ─────────────────────────────────────── */}
      <nav className="flex shrink-0 items-stretch bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_0_var(--border-subtle)] md:hidden">
        {[
          { v: "chat" as Vista, label: "Chat", icon: MessageSquare },
          { v: "libreria" as Vista, label: "Libreria", icon: BookOpen },
          { v: "file" as Vista, label: "File", icon: FolderOpen },
        ].map(({ v, label, icon: Icon }) => (
          <button
            key={v}
            type="button"
            onClick={() => setVista(v)}
            aria-current={vista === v ? "page" : undefined}
            className={cn(
              "tap-target flex flex-1 flex-col items-center gap-0.5 py-2 text-micro",
              vista === v ? "text-accent" : "text-secondary",
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </nav>

      {/* ── SIDEBAR MOBILE ──────────────────────────────────────────── */}
      <div
        className={cn(
          "fixed inset-0 z-50 flex transition-transform duration-300 md:hidden",
          sidebarMobile ? "translate-x-0" : "-translate-x-full",
        )}
        aria-hidden={!sidebarMobile}
      >
        <div className="flex w-[85%] max-w-sm flex-col bg-surface shadow-[var(--panel-shadow)]">
          <div className="flex h-14 items-center gap-2 px-3">
            <IconButton
              size="sm"
              variant="ghost"
              onClick={() => setSidebarMobile(false)}
              aria-label="Chiudi le conversazioni"
            >
              <ChevronLeft className="h-4 w-4" />
            </IconButton>
            <span className="flex-1 text-title font-medium">Conversazioni</span>
          </div>
          <div className="px-3 pb-2">
            <Button fullWidth leadingIcon={<Plus className="h-4 w-4" />}>
              Nuova chat
            </Button>
          </div>
          <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-2">
            {CHAT_ATTIVE.map((c, i) => (
              <button
                key={c.id}
                type="button"
                className={cn(
                  "tap-target flex w-full flex-col items-start rounded-control px-2 py-2 text-left",
                  i === 0 ? "bg-elevated" : "",
                )}
              >
                <span className="truncate text-meta">{c.titolo}</span>
                <span className="text-micro text-muted">
                  {c.quando} · {c.ctx}
                </span>
              </button>
            ))}
          </div>
          <div className="p-3">
            <Button
              fullWidth
              variant="secondary"
              leadingIcon={<Settings className="h-4 w-4" />}
              onClick={() => {
                setSidebarMobile(false);
                setImpostazioni(true);
              }}
            >
              Impostazioni
            </Button>
          </div>
        </div>
        <button
          type="button"
          aria-label="Chiudi"
          onClick={() => setSidebarMobile(false)}
          className="flex-1 bg-backdrop"
        />
      </div>

      {/* ── IMPOSTAZIONI: POPUP CENTRATO ────────────────────────────── */}
      {impostazioni && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop p-4"
          onClick={() => setImpostazioni(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Impostazioni"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="scroll-slim flex max-h-[85dvh] w-full max-w-lg flex-col overflow-y-auto rounded-panel bg-surface p-5 shadow-[var(--panel-shadow)]"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-display font-medium">Impostazioni</h2>
                <p className="text-meta text-muted">Profilo e agente, in due gruppi</p>
              </div>
              <IconButton
                size="sm"
                variant="ghost"
                onClick={() => setImpostazioni(false)}
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </IconButton>
            </div>

            <div className="space-y-6">
              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <User className="h-3.5 w-3.5" /> Profilo
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas">
                  <ListRow
                    leading={<Sparkles className="h-4 w-4 text-muted" />}
                    title="Modello e agenti attivi"
                    subtitle="In arrivo"
                    className="opacity-60"
                  />
                  {/* Tema, accento e uscita restano nel Launcher: un solo posto, non due. */}
                  <ListRow
                    leading={<Palette className="h-4 w-4 text-muted" />}
                    title="Tema, accento e uscita"
                    subtitle="Si cambiano dal Launcher"
                  />
                </div>
              </section>

              <section className="space-y-1">
                <h3 className="flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted">
                  <Sparkles className="h-3.5 w-3.5" /> Agente · Libraio
                </h3>
                <div className="overflow-hidden rounded-card bg-canvas">
                  <ListRow
                    leading={<FileText className="h-4 w-4 text-muted" />}
                    title="File, skill e artefatti"
                    subtitle="Nella superficie «File»"
                    onClick={() => {
                      setImpostazioni(false);
                      setVista("file");
                    }}
                  />
                  <ListRow
                    leading={<Pin className="h-4 w-4 text-muted" />}
                    title="Cronologia"
                    subtitle="Archiviate · 0"
                  />
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── CONTENUTI ───────────────────────────────────────────────────────── */

function VistaChat() {
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <div className="ml-auto w-fit max-w-[80%] rounded-card bg-accent-soft px-3 py-2 text-meta text-primary">
        Mostrami la mia libreria
      </div>
      <div className="space-y-3">
        <p className="text-meta text-secondary">
          Dodici volumi, nove letti. Ecco la pagina con i numeri veri.
        </p>
        <div className="rounded-card bg-surface p-4 shadow-soft">
          <h2 className="text-title font-medium">La mia libreria</h2>
          <p className="text-meta text-muted">12 volumi in totale</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              ["Libri letti", "9 volumi conclusi"],
              ["Da leggere", "3 in coda"],
              ["Voto medio", "7.3"],
            ].map(([l, m]) => (
              <div key={l} className="min-w-[9rem] flex-1 rounded-control bg-elevated/60 px-3 py-2.5">
                <div className="text-meta">{l}</div>
                <div className="text-micro tabular-nums text-secondary">{m}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function VistaPagina() {
  return (
    <div className="space-y-3">
      <SegmentedControl
        ariaLabel="Filtro"
        value="letti"
        onChange={() => {}}
        options={[
          { value: "letti", label: "Letti (9)" },
          { value: "coda", label: "Da leggere (3)" },
        ]}
      />
      <div className="overflow-hidden rounded-card bg-canvas">
        <table className="w-full text-meta">
          <tbody>
            {LIBRI.map(([t, a, y, s], i) => (
              <tr key={t} className={cn(i > 0 && "border-t border-subtle/60")}>
                <td className="px-3 py-2.5">
                  <div className="truncate">{t}</div>
                  <div className="truncate text-micro text-muted">
                    {a} · {y}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Chip size="sm">{s}</Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Una pagina, due schede: ognuna prende tutta la larghezza e l'altezza. */
function VistaFile({ scheda, onScheda }: { scheda: Scheda; onScheda: (s: Scheda) => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 py-3 shadow-[0_1px_0_0_var(--border-subtle)] md:px-6">
        <SegmentedControl
          ariaLabel="Contenuto dell'agente"
          semantics="tabs"
          value={scheda}
          onChange={(v) => onScheda(v as Scheda)}
          options={[
            { value: "file", label: "File e skill", icon: FolderOpen },
            { value: "artefatti", label: "Artefatti", icon: Pin, count: 3 },
          ]}
        />
      </div>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {scheda === "file" ? (
          <div className="grid gap-6 p-4 md:grid-cols-2 md:p-6">
            <section className="space-y-2">
              <h2 className="flex items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-muted">
                <FolderOpen className="h-3.5 w-3.5" /> Workspace · 4
              </h2>
              <div className="overflow-hidden rounded-card bg-surface shadow-soft">
                {["inbox/", "notes/", "out/", "skills/"].map((f) => (
                  <ListRow key={f} title={f} subtitle="cartella" />
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="flex items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-muted">
                <Sparkles className="h-3.5 w-3.5" /> Skill dell'agente · {SKILL.length}
              </h2>
              <div className="overflow-hidden rounded-card bg-surface shadow-soft">
                {SKILL.map(([nome, descr]) => (
                  <ListRow key={nome} title={nome} subtitle={descr} />
                ))}
              </div>
              <p className="px-1 text-micro text-muted">
                Le skill vivono in <span className="font-mono">skills/</span> del workspace: stanno
                qui, non in una sheet, perché sono file come gli altri.
              </p>
            </section>
          </div>
        ) : (
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 md:p-6">
            {[
              ["La mia libreria", "pagina fissata · oggi", "user"],
              ["Cosa puoi chiedermi", "vista generale", "global"],
              ["Voti per anno", "pagina fissata · ieri", "user"],
            ].map(([titolo, sotto, tipo]) => (
              <div key={titolo} className="rounded-card bg-surface p-4 shadow-soft">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-title font-medium">{titolo}</h3>
                  <Chip size="sm" tone={tipo === "global" ? "accent" : "neutral"}>
                    {tipo === "global" ? "generale" : "tua"}
                  </Chip>
                </div>
                <p className="mt-1 text-meta text-muted">{sotto}</p>
                <div className="mt-3 flex h-24 items-center justify-center rounded-control bg-elevated/50 text-micro text-muted">
                  anteprima del widget
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
