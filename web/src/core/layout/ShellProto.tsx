import { useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  MessageSquare,
  Moon,
  Palette,
  Pin,
  Plus,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  User,
} from "lucide-react";
import {
  Button,
  Chip,
  IconButton,
  ListRow,
  ResponsiveSheet,
  SegmentedControl,
  cn,
} from "@/core/ui";

/**
 * PROTOTIPO — non è il prodotto.
 *
 * Serve a rispondere a una domanda di layout prima di toccare la cornice vera: la top bar è
 * troppo piena, e le cose dentro stanno lì per ragioni storiche, non di gerarchia.
 *
 * Questa pagina non usa dati reali e non chiama niente: è un foglio di carta con i nostri
 * primitivi veri (`Button`, `Chip`, `ListRow`, `SegmentedControl`), così quello che si vede è il
 * prodotto e non un disegno.
 *
 * Come si guarda: `/__dev/shell` in sviluppo. Non entra nel build (`import.meta.env.DEV`).
 */

const CHAT_ATTIVE = [
  { id: "1", titolo: "Mostrami la mia libreria", quando: "oggi", ctx: "22.2k" },
  { id: "2", titolo: "Proponimi una pagina della libreria", quando: "ieri", ctx: "32.3k" },
  { id: "3", titolo: "Quanti libri ho letto per anno?", quando: "ieri", ctx: "19.6k" },
  { id: "4", titolo: "Il sentiero dei nidi di ragno", quando: "10 dic", ctx: "14.0k" },
];

const LIBRI = [
  ["La casa degli spiriti", "Isabel Allende", "1982", "da leggere"],
  ["Il maestro e Margherita", "Michail Bulgakov", "1967", "da leggere"],
  ["Le città invisibili", "Italo Calvino", "1972", "letto"],
  ["Klara e il sole", "Kazuo Ishiguro", "2021", "letto"],
  ["Fondazione", "Isaac Asimov", "1951", "letto"],
];

type Vista = "chat" | "pagina" | "file";

export function ShellProto() {
  const [collassata, setCollassata] = useState(false);
  const [vista, setVista] = useState<Vista>("chat");
  const [impostazioni, setImpostazioni] = useState(false);
  const [sidebarMobile, setSidebarMobile] = useState(false);
  const [tema, setTema] = useState<"chiaro" | "scuro">("chiaro");
  const [accento, setAccento] = useState("rosso");

  return (
    <div className="flex h-[100dvh] flex-col bg-canvas text-primary">
      <div className="flex min-h-0 flex-1">
        {/* ── SIDEBAR (desktop) ─────────────────────────────────────────── */}
        <aside
          className={cn(
            "hidden shrink-0 flex-col border-r border-subtle bg-surface transition-[width] duration-200 md:flex",
            collassata ? "w-14" : "w-60",
          )}
        >
          <div className="flex h-14 items-center gap-2 px-2">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Torna alle app"
              title="Torna alle app"
            >
              <ArrowLeft className="h-4 w-4" />
            </IconButton>
            {!collassata && (
              <span className="min-w-0 flex-1 truncate text-title font-medium">FuegoLAB</span>
            )}
            <IconButton
              size="sm"
              variant="ghost"
              onClick={() => setCollassata((v) => !v)}
              aria-label={collassata ? "Espandi la barra" : "Richhiudi la barra"}
              title={collassata ? "Espandi" : "Richhiudi"}
              className={collassata ? "mx-auto" : undefined}
            >
              {collassata ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </IconButton>
          </div>

          <div className="px-2 pb-2">
            {collassata ? (
              <IconButton size="md" variant="accent" aria-label="Nuova chat" className="w-full">
                <Plus className="h-4 w-4" />
              </IconButton>
            ) : (
              <Button fullWidth leadingIcon={<Plus className="h-4 w-4" />}>
                Nuova chat
              </Button>
            )}
          </div>

          {!collassata && (
            <p className="px-3 pb-1 pt-2 text-micro font-medium uppercase tracking-wider text-muted">
              Conversazioni
            </p>
          )}

          <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-2">
            {CHAT_ATTIVE.map((c, i) => (
              <button
                key={c.id}
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 rounded-control px-2 py-2 text-left text-meta transition-colors",
                  i === 0 ? "bg-elevated text-primary" : "text-secondary hover:bg-elevated/60",
                  collassata && "justify-center",
                )}
                title={c.titolo}
              >
                <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                {!collassata && (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.titolo}</span>
                    <span className="block truncate text-micro text-muted">
                      {c.quando} · {c.ctx} ctx
                    </span>
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="border-t border-subtle p-2">
            <button
              type="button"
              onClick={() => setImpostazioni(true)}
              className={cn(
                "flex w-full items-center gap-2 rounded-control px-2 py-2 text-meta text-secondary transition-colors hover:bg-elevated hover:text-primary",
                collassata && "justify-center",
              )}
              title="Impostazioni"
            >
              <Settings className="h-4 w-4 shrink-0" />
              {!collassata && <span>Impostazioni</span>}
            </button>
          </div>
        </aside>

        {/* ── COLONNA PRINCIPALE ───────────────────────────────────────── */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* TOP BAR: solo identità + superficie */}
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-subtle bg-surface px-3 md:px-5">
            <IconButton
              size="md"
              variant="ghost"
              className="md:hidden"
              onClick={() => setSidebarMobile(true)}
              aria-label="Apri le conversazioni"
            >
              <History className="h-4 w-4" />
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

            {/* LA PILLOLA: tre superfici, una sola scelta */}
            <div className="hidden md:block">
              <SegmentedControl
                ariaLabel="Superficie"
                semantics="tabs"
                value={vista}
                onChange={(v) => setVista(v as Vista)}
                options={[
                  { value: "chat", label: "Chat", icon: MessageSquare },
                  { value: "pagina", label: "Libreria", icon: BookOpen, count: 12 },
                  { value: "file", label: "File e artefatti", icon: Pin, count: 3 },
                ]}
              />
            </div>
          </header>

          {/* CONTENUTO */}
          <main className="scroll-slim min-h-0 flex-1 overflow-y-auto">
            {vista === "chat" && <VistaChat />}
            {vista === "pagina" && <VistaPagina />}
            {vista === "file" && <VistaFile />}
          </main>

          {/* COMPOSER (solo chat) */}
          {vista === "chat" && (
            <div className="shrink-0 px-3 pb-3 md:px-5 md:pb-4">
              <div className="flex items-end gap-2 rounded-composer bg-surface py-2 pl-4 pr-2 ring-1 ring-subtle shadow-soft">
                <span className="flex-1 py-1 text-field text-muted">Scrivi un messaggio…</span>
                <IconButton size="md" variant="accent" aria-label="Invia">
                  <ChevronRight className="h-4 w-4" />
                </IconButton>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── BOTTOM BAR (mobile): tre elementi ─────────────────────────── */}
      <nav className="flex shrink-0 items-stretch border-t border-subtle bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        {[
          { v: "chat" as Vista, label: "Chat", icon: MessageSquare },
          { v: "pagina" as Vista, label: "Libreria", icon: BookOpen },
          { v: "file" as Vista, label: "File", icon: Pin },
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

      {/* ── SIDEBAR MOBILE: vista piena che entra di lato ─────────────── */}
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
          <div className="border-t border-subtle p-3">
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

      {/* ── IMPOSTAZIONI: due gruppi, non due pagine ──────────────────── */}
      <ResponsiveSheet
        open={impostazioni}
        onClose={() => setImpostazioni(false)}
        title="Impostazioni"
        subtitle="Profilo e agente, in due gruppi"
      >
        <div className="space-y-6 py-1">
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-micro font-medium uppercase tracking-wider text-muted">
              <User className="h-3.5 w-3.5" /> Profilo
            </h3>
            <ListRow
              leading={<Palette className="h-4 w-4 text-muted" />}
              title="Tema"
              subtitle={tema === "chiaro" ? "Chiaro" : "Scuro"}
              trailing={
                <IconButton
                  size="sm"
                  variant="surface"
                  aria-label="Cambia tema"
                  onClick={() => setTema((t) => (t === "chiaro" ? "scuro" : "chiaro"))}
                >
                  {tema === "chiaro" ? (
                    <Moon className="h-4 w-4" />
                  ) : (
                    <Sun className="h-4 w-4" />
                  )}
                </IconButton>
              }
            />
            <ListRow
              leading={<Sparkles className="h-4 w-4 text-muted" />}
              title="Accento"
              subtitle="Il colore delle azioni e dei focus"
              trailing={
                <div className="flex gap-1.5">
                  {["rosso", "blu", "verde", "ambra"].map((a) => (
                    <button
                      key={a}
                      type="button"
                      aria-label={`Accento ${a}`}
                      onClick={() => setAccento(a)}
                      className={cn(
                        "tap-target tap-target-square h-6 w-6 rounded-pill ring-offset-2",
                        a === accento && "ring-2 ring-strong",
                      )}
                      style={{
                        background:
                          a === "rosso"
                            ? "#b3261e"
                            : a === "blu"
                              ? "#1e5bb3"
                              : a === "verde"
                                ? "#2e6b3a"
                                : "#a86a12",
                      }}
                    />
                  ))}
                </div>
              }
            />
            <ListRow
              leading={<Sparkles className="h-4 w-4 text-muted" />}
              title="Modello e agenti attivi"
              subtitle="In arrivo"
              className="opacity-60"
            />
          </section>

          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-micro font-medium uppercase tracking-wider text-muted">
              <Sparkles className="h-3.5 w-3.5" /> Agente · Libraio
            </h3>
            <ListRow
              leading={<FileText className="h-4 w-4 text-muted" />}
              title="Istruzioni dell'agente"
              subtitle="Skill e prompt di questo agente"
            />
            <ListRow
              leading={<FileText className="h-4 w-4 text-muted" />}
              title="File dell'agente"
              subtitle="Workspace, cartelle e file"
            />
            <ListRow
              leading={<Trash2 className="h-4 w-4 text-muted" />}
              title="Cronologia"
              subtitle="Archiviate · 0"
            />
          </section>
        </div>
      </ResponsiveSheet>
    </div>
  );
}

/* ── LE TRE SUPERFICI (contenuti finti, ma con la densità vera) ───────── */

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
    <div className="space-y-3 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <SegmentedControl
          ariaLabel="Filtro"
          value="letti"
          onChange={() => {}}
          options={[
            { value: "letti", label: "Letti (9)" },
            { value: "coda", label: "Da leggere (3)" },
          ]}
        />
      </div>
      <div className="overflow-hidden rounded-card border border-subtle">
        <table className="w-full text-meta">
          <thead className="bg-elevated/50 text-left text-micro uppercase tracking-wider text-muted">
            <tr>
              {["Titolo", "Autore", "Anno", "Stato"].map((h) => (
                <th key={h} className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {LIBRI.map(([t, a, y, s]) => (
              <tr key={t}>
                <td className="px-3 py-2">{t}</td>
                <td className="px-3 py-2 text-secondary">{a}</td>
                <td className="px-3 py-2 tabular-nums text-secondary">{y}</td>
                <td className="px-3 py-2">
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

function VistaFile() {
  return (
    <div className="grid gap-4 p-4 md:grid-cols-2 md:p-6">
      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-micro font-medium uppercase tracking-wider text-muted">
          <FileText className="h-3.5 w-3.5" /> File dell'agente · 4
        </h2>
        <div className="rounded-card border border-subtle bg-surface">
          {["inbox/", "notes/", "out/", "scripts/"].map((f) => (
            <ListRow key={f} title={f} subtitle="cartella del workspace" />
          ))}
        </div>
      </section>
      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-micro font-medium uppercase tracking-wider text-muted">
          <Pin className="h-3.5 w-3.5" /> Artefatti · 3
        </h2>
        <div className="rounded-card border border-subtle bg-surface">
          <ListRow title="La mia libreria" subtitle="pagina fissata · oggi" />
          <ListRow title="Cosa puoi chiedermi" subtitle="vista generale" />
          <ListRow title="Voti per anno" subtitle="pagina fissata · ieri" />
        </div>
      </section>
    </div>
  );
}
