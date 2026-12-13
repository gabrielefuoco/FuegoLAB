/**
 * PROTOTIPO — gettare via dopo la decisione. Nessun test, nessuna persistenza, dati finti.
 *
 * DOMANDA (risolta il 13/12): «dentro un'app con più agenti (fitness → coach + dietista, che
 * condividono dati e spazio ma hanno viste ad hoc), dove vive il passaggio da un agente all'altro?»
 * DECISIONE: **D** — doppia sidebar laterale, rail degli agenti a sinistra e cronologia dopo.
 * Il popup degli agenti resta solo al Launcher; dentro l'app non serve. A/B/C restano come reperto
 * delle strade scartate.
 * Route: `/__dev/proto?variant=D|A|B|C` (solo sviluppo).
 *
 * D — «Doppia sidebar» (DECISA): rail di agenti a sinistra, cronologia dell'agente dopo, chat a
 *     destra. Il rail **sopravvive** al collasso della cronologia: si cambia agente anche a storico
 *     chiuso, cosa che la sidebar unica di oggi non permette. Ciò che non cambia con l'agente
 *     (Launcher, impostazioni) sta nel rail; ciò che cambia (nuova chat, ricerca, cronologia) sta
 *     nella seconda colonna.
 * A — «Agente come filtro» (scartata): una seconda pillola nella top bar (`Coach | Dietista`). La sidebar
 *     mostra le chat dell'agente scelto; `Nuova chat` crea per l'agente scelto. Nessun popup.
 * B — «Agente come gruppo della sidebar»: nessuna pillola. La sidebar ha una sezione per agente.
 *     La chat aperta dichiara il suo agente con una chip. `Nuova chat` globale apre il selettore.
 * C — «Agente come identità» (telefono, primo): rail di avatar stretta a sinistra, e la chat nuova
 *     nasce da un foglio con le card degli agenti (ruolo + cosa sa + ultime chat).
 *
 * In tutte e tre c'è un riquadro «Dati condivisi»: coach e dietista leggono la stessa sorgente, e la
 * superficie deve dirlo — altrimenti l'utente crede che cambiando agente cambi anche il dato.
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, MessageSquare, Settings } from "lucide-react";
import type { ChatSummary } from "@fuegolab/shared/apps";
import { AppSidebar } from "@/core/layout/AppSidebar";
import { AppTopBar } from "@/core/layout/AppTopBar";
import type { ShellSurface } from "@/core/layout/shell";
import { t } from "@/core/i18n/strings.it";
import { Chip, IconButton } from "@/core/ui";

/* ------------------------------------------------------------------ dati finti */

type Agente = {
  id: string;
  nome: string;
  ruolo: string;
  cosa: string;
  avatar: string;
  chat: { titolo: string; ora: string; ctx: string; pending: number }[];
};

const AGENTI: Agente[] = [
  {
    id: "coach",
    nome: "Coach",
    ruolo: "Palestra",
    cosa: "Schede, carichi, progressione, recupero",
    avatar: "bg-accent",
    chat: [
      { titolo: "Scheda di questa settimana", ora: "14:02", ctx: "22.2k", pending: 1 },
      { titolo: "Il ginocchio mi dà fastidio in accosciata", ora: "ieri", ctx: "31.4k", pending: 0 },
      { titolo: "Sostituisci la panca con i manubri", ora: "10 dic", ctx: "18.0k", pending: 0 },
    ],
  },
  {
    id: "dieta",
    nome: "Dietista",
    ruolo: "Alimentazione",
    cosa: "Piano, macro, spesa, feedback settimanali",
    avatar: "bg-accent/60",
    chat: [
      { titolo: "Ricalcola i macro dopo il taglio", ora: "13:20", ctx: "12.6k", pending: 1 },
      { titolo: "Cosa mangio prima dell'allenamento?", ora: "11 dic", ctx: "9.4k", pending: 0 },
    ],
  },
  {
    id: "fisio",
    nome: "Fisio",
    ruolo: "Recupero",
    cosa: "Mobilità, fastidi, esercizi correttivi",
    avatar: "bg-accent/35",
    chat: [],
  },
];

const CONDIVISI = [
  { da: "Coach", testo: "Ultimo allenamento: Spinta · 3×8 panca 62,5 kg", quando: "oggi" },
  { da: "Dietista", testo: "Oggi: 1.840 kcal · 128 g proteine · 62 g grassi", quando: "oggi" },
];

/* ------------------------------------------------------------------ pezzi comuni */

function Avatar({ a, size = "sm" }: { a: Agente; size?: "sm" | "md" }) {
  return (
    <span
      className={`${a.avatar} ${size === "sm" ? "size-5 text-micro" : "size-8 text-meta"} grid shrink-0 place-items-center rounded-control font-semibold text-accent-fg`}
    >
      {a.nome[0]}
    </span>
  );
}

function TopBar({ surface }: { surface: string }) {
  return (
    <header className="flex items-center gap-3 px-4 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-display text-primary">Fitness</div>
        <div className="text-micro text-muted">Allenamento e alimentazione</div>
      </div>
      <div className="flex items-center gap-1 rounded-pill bg-elevated p-0.5 text-micro">
        {["Chat", "Dati", "File"].map((s) => (
          <span
            key={s}
            className={`rounded-pill px-2.5 py-1 ${
              s === surface ? "bg-surface text-primary shadow-soft" : "text-secondary"
            }`}
          >
            {s}
          </span>
        ))}
      </div>
    </header>
  );
}

function DatiCondivisi({ stretto }: { stretto?: boolean }) {
  return (
    <div className="rounded-card bg-surface px-3 py-2 shadow-soft">
      <div className="flex items-center gap-2">
        <span className="text-micro uppercase tracking-wider text-muted">Dati condivisi</span>
        <span className="rounded-pill bg-elevated px-1.5 text-micro text-muted">2 agenti</span>
      </div>
      <div className={stretto ? "mt-1 space-y-1" : "mt-1 grid gap-1 sm:grid-cols-2"}>
        {CONDIVISI.map((c) => (
          <div key={c.da} className="rounded-control bg-elevated px-2 py-1">
            <div className="flex items-baseline justify-between gap-2 text-micro text-muted">
              <span>da {c.da}</span>
              <span>{c.quando}</span>
            </div>
            <div className="text-meta text-primary">{c.testo}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Bolla({ children }: { children: React.ReactNode }) {
  return <div className="rounded-card bg-surface px-4 py-3 text-body text-primary shadow-soft">{children}</div>;
}

function BollaUtente({ children }: { children: React.ReactNode }) {
  return (
    <div className="ml-auto max-w-[85%] rounded-card rounded-br-control bg-accent-soft px-4 py-2 text-body text-primary">
      {children}
    </div>
  );
}

function Composer({ a }: { a?: Agente }) {
  return (
    <div className="mt-auto flex items-center gap-2 rounded-composer bg-surface px-4 py-2 text-meta text-muted shadow-soft">
      {a ? <Avatar a={a} /> : null}
      <span>{a ? `Scrivi a ${a.nome}…` : "Scrivi un messaggio…"}</span>
    </div>
  );
}

function Annotazione({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-card bg-surface px-3 py-2 text-micro text-muted shadow-soft">{children}</div>
  );
}

/* ------------------------------------------------------------------ A — agente come filtro */

function VariantA() {
  const agente = AGENTI[0]!;
  return (
    <div className="flex h-dvh w-full bg-canvas">
      <aside className="hidden w-60 shrink-0 flex-col gap-2 bg-surface p-2 md:flex">
        <div className="px-2 py-1 text-meta font-semibold text-primary">Fitness</div>
        <div className="flex items-center gap-1.5 rounded-control bg-accent px-2 py-1.5 text-meta text-accent-fg">
          <span className="flex-1 text-center">Nuova chat</span>
          <span className="rounded-pill bg-black/15 px-1 text-micro">▾</span>
        </div>
        {AGENTI[0]!.chat.map((c, i) => (
          <div key={c.titolo} className={`rounded-control px-2 py-1.5 ${i === 0 ? "bg-elevated" : ""}`}>
            <div className="flex items-baseline gap-1.5">
              <span className="truncate text-meta text-primary">{c.titolo}</span>
              {c.pending ? <span className="size-1.5 shrink-0 rounded-pill bg-accent" /> : null}
            </div>
            <div className="text-micro text-muted">
              {c.ora} · {c.ctx} ctx
            </div>
          </div>
        ))}
        <div className="mt-auto px-2 py-1 text-micro text-muted">
          Dietista · 2 chat <span className="text-secondary">(nascoste dal filtro)</span>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar surface="Chat" />
        {/* la seconda pillola: è il punto della variante */}
        <div className="flex items-center gap-2 px-4 pb-1">
          <div className="flex items-center gap-0.5 rounded-pill bg-elevated p-0.5 text-micro">
            {AGENTI.slice(0, 2).map((a, i) => (
              <span
                key={a.id}
                className={`flex items-center gap-1.5 rounded-pill px-2 py-1 ${
                  i === 0 ? "bg-surface text-primary shadow-soft" : "text-secondary"
                }`}
              >
                <Avatar a={a} />
                {a.nome}
              </span>
            ))}
          </div>
          <span className="text-micro text-muted">Fisio non ha ancora chat</span>
        </div>

        <div className="flex min-h-0 flex-1 gap-3 overflow-hidden px-4 py-2">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <BollaUtente>Che scheda faccio questa settimana?</BollaUtente>
            <Bolla>
              Tre giorni: spinta, trazione, gambe. Ho alzato la panca a 62,5 perché l&apos;ultima serie
              è uscita pulita.
            </Bolla>
            <Composer a={agente} />
          </div>
          <div className="hidden w-72 shrink-0 flex-col gap-2 lg:flex">
            <DatiCondivisi stretto />
            <Annotazione>
              Il filtro è leggibile a colpo d&apos;occhio, ma nell&apos;header convivono <b>due</b> pillole
              (superfici e agenti): sono due assi diversi nello stesso posto. Costo: capire quale
              pillola cambia cosa.
            </Annotazione>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ B — agente come gruppo */

function VariantB() {
  const agente = AGENTI[1]!;
  return (
    <div className="flex h-dvh w-full bg-canvas">
      <aside className="hidden w-64 shrink-0 flex-col gap-1 bg-surface p-2 md:flex">
        <div className="px-2 py-1 text-meta font-semibold text-primary">Fitness</div>
        <div className="rounded-control bg-accent px-2 py-1.5 text-center text-meta text-accent-fg">
          Nuova chat · scegli l&apos;agente
        </div>
        {AGENTI.map((a) => (
          <div key={a.id} className="pt-1.5">
            <div className="flex items-center gap-1.5 px-1 text-micro uppercase tracking-wider text-muted">
              <Avatar a={a} />
              <span className="flex-1 uppercase tracking-wider">{a.nome}</span>
              <span className="text-secondary">+</span>
            </div>
            {a.chat.length === 0 ? (
              <div className="px-2 py-1 text-micro text-muted">Nessuna chat</div>
            ) : (
              a.chat.map((c, i) => (
                <div
                  key={c.titolo}
                  className={`rounded-control px-2 py-1 ${i === 0 && a.id === "dieta" ? "bg-elevated" : ""}`}
                >
                  <div className="flex items-baseline gap-1.5">
                    <span className="truncate text-meta text-primary">{c.titolo}</span>
                    {c.pending ? <span className="size-1.5 shrink-0 rounded-pill bg-accent" /> : null}
                  </div>
                  <div className="text-micro text-muted">
                    {c.ora} · {c.ctx} ctx
                  </div>
                </div>
              ))
            )}
          </div>
        ))}
        <div className="mt-auto px-2 py-1 text-micro text-muted">Archiviate · 0</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar surface="Chat" />
        <div className="flex items-center gap-2 px-4 pb-1">
          <span className="rounded-pill bg-accent-soft px-2 py-0.5 text-micro text-accent">Dietista</span>
          <span className="text-micro text-muted">Alimentazione · legge i dati del Coach</span>
        </div>
        <div className="flex min-h-0 flex-1 gap-3 overflow-hidden px-4 py-2">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <BollaUtente>Ricalcola i macro dopo il taglio.</BollaUtente>
            <Bolla>
              Proteine a 2,1 g/kg, grassi a 0,9. Il piano resta a 1.840 kcal finché il peso non si
              muove per due settimane.
            </Bolla>
            <Composer a={agente} />
          </div>
          <div className="hidden w-72 shrink-0 flex-col gap-2 lg:flex">
            <DatiCondivisi stretto />
            <Annotazione>
              Nessuna pillola: la sidebar <b>è</b> il selettore, e il &quot;+&quot; accanto all&apos;agente crea la
              chat giusta senza chiedere niente. Costo: con tre o più agenti la sidebar diventa lunga,
              e chi non guarda la sidebar non sa con chi sta parlando finché non legge la chip.
            </Annotazione>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ C — telefono */

function Phone({ children, didascalia }: { children: React.ReactNode; didascalia: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative h-[640px] w-[352px] overflow-hidden rounded-[32px] bg-canvas shadow-lift ring-1 ring-subtle">
        {children}
      </div>
      <div className="text-micro text-muted">{didascalia}</div>
    </div>
  );
}

function VariantC() {
  return (
    <div className="flex h-dvh w-full flex-col items-center gap-3 overflow-auto bg-canvas px-4 py-3">
      <div className="flex items-center gap-2 self-start">
        <div className="text-display text-primary">Fitness</div>
        <span className="rounded-pill bg-elevated px-2 text-micro text-muted">telefono</span>
        <span className="text-micro text-muted">
          rail di agenti a sinistra · l&apos;agente è un&apos;identità, non un filtro
        </span>
      </div>

      <div className="flex flex-wrap items-start justify-center gap-6">
        <Phone didascalia="chat di Coach, rail a sinistra">
          <div className="flex h-full">
            <div className="flex w-12 shrink-0 flex-col items-center gap-2 border-r border-subtle py-3">
              <span className="rounded-control bg-accent px-1 text-micro text-accent-fg">◧</span>
              {AGENTI.map((a, i) => (
                <div key={a.id} className={`rounded-control p-0.5 ${i === 0 ? "ring-2 ring-accent" : ""}`}>
                  <Avatar a={a} size="md" />
                </div>
              ))}
              <span className="mt-auto rounded-pill bg-elevated px-1 text-micro text-muted">⚙</span>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2 p-2">
              <div className="flex items-baseline gap-1.5">
                <span className="text-title text-primary">Coach</span>
                <span className="text-micro text-muted">Palestra</span>
              </div>
              <BollaUtente>Scheda di questa settimana?</BollaUtente>
              <Bolla>Spinta, trazione, gambe. Panca a 62,5.</Bolla>
              <DatiCondivisi stretto />
              <Composer a={AGENTI[0]} />
            </div>
          </div>
        </Phone>

        <Phone didascalia="“Nuova chat”: foglio con gli agenti">
          <div className="flex h-full flex-col">
            <div className="flex-1 bg-backdrop/40 p-3">
              <div className="rounded-card bg-surface px-3 py-2 text-meta text-muted shadow-soft">
                La chat di prima, dietro al foglio…
              </div>
            </div>
            <div className="rounded-sheet bg-surface p-3 shadow-lift">
              <div className="mx-auto mb-2 h-1 w-10 rounded-pill bg-subtle" />
              <div className="text-title text-primary">Con chi vuoi parlare?</div>
              <div className="mt-2 space-y-1.5">
                {AGENTI.map((a) => (
                  <div
                    key={a.id}
                    className={`flex items-start gap-2 rounded-control px-2 py-1.5 ${
                      a.id === "coach" ? "bg-elevated" : ""
                    }`}
                  >
                    <Avatar a={a} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-meta text-primary">{a.nome}</span>
                        <span className="text-micro text-muted">{a.ruolo}</span>
                      </div>
                      <div className="text-micro text-secondary">{a.cosa}</div>
                      <div className="text-micro text-muted">
                        {a.chat.length === 0 ? "Nessuna chat" : `${a.chat.length} chat · ultima ${a.chat[0]!.ora}`}
                      </div>
                    </div>
                    <span className="text-micro text-muted">›</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 rounded-control bg-elevated px-2 py-1.5 text-micro text-secondary">
                Coach e Dietista leggono gli stessi dati: cambiare agente non cambia i numeri.
              </div>
            </div>
          </div>
        </Phone>
      </div>

      <Annotazione>
        L&apos;agente è un&apos;identità visiva (avatar nel rail) e il foglio spiega <b>cosa sa fare</b> ciascuno
        prima di scegliere: è l&apos;unico posto in cui &quot;Coach&quot; e &quot;Dietista&quot; possono essere
        descritti senza rubare spazio alla chat. Costo: un rail in più sul telefono (48px) e un foglio
        da mantenere.
      </Annotazione>
    </div>
  );
}

/* ------------------------------------------------------------------ D — doppia sidebar (DECISA) */

/**
 * Mock nel formato vero (`ChatSummary`, `shared/src/apps.ts`), così la colonna disegnata è
 * **la nostra `AppSidebar`**, non una sua imitazione: stessi gruppi per tempo, stessa riga,
 * stessi stati, stessa ricerca.
 */
function ora(prima: number): string {
  return new Date(Date.now() - prima * 60_000).toISOString();
}

const CHATS_D: Record<string, ChatSummary[]> = {
  coach: [
    {
      id: "c1",
      appId: "fitness",
      agentId: "coach",
      title: "Scheda di questa settimana",
      archived: false,
      lastContextTokens: 22_200,
      pendingCount: 1,
      updatedAt: ora(8),
    },
    {
      id: "c2",
      appId: "fitness",
      agentId: "coach",
      title: "Il ginocchio mi dà fastidio in accosciata",
      archived: false,
      lastContextTokens: 31_400,
      pendingCount: 0,
      updatedAt: ora(60 * 26),
    },
    {
      id: "c3",
      appId: "fitness",
      agentId: "coach",
      title: "Sostituisci la panca con i manubri",
      archived: false,
      lastContextTokens: 18_000,
      pendingCount: 0,
      updatedAt: ora(60 * 24 * 4),
    },
  ],
  dieta: [
    {
      id: "d1",
      appId: "fitness",
      agentId: "dieta",
      title: "Ricalcola i macro dopo il taglio",
      archived: false,
      lastContextTokens: 12_600,
      pendingCount: 1,
      updatedAt: ora(45),
    },
    {
      id: "d2",
      appId: "fitness",
      agentId: "dieta",
      title: "Cosa mangio prima dell'allenamento?",
      archived: false,
      lastContextTokens: 9_400,
      pendingCount: 0,
      updatedAt: ora(60 * 24 * 2),
    },
  ],
  fisio: [],
};

/**
 * Il rail è **quello che abbiamo già**: la sidebar collassata di oggi è una colonna da 56 px
 * con `←` Launcher, `+`, «riapri» e ingranaggio. Qui invece di svuotarsi tiene gli agenti.
 * Ciò che non cambia con l'agente (Launcher, impostazioni) vive qui; ciò che cambia (nome,
 * nuova chat, ricerca, cronologia) resta nella colonna da 240 px, cioè in `AppSidebar`.
 */
function AgentRail({
  attivo,
  cambia,
}: {
  attivo: Agente;
  cambia: (a: Agente) => void;
}) {
  return (
    <div className="flex w-14 shrink-0 flex-col items-center gap-1 bg-surface py-2 shadow-[1px_0_0_0_var(--border-subtle)]">
      <IconButton
        size="sm"
        variant="ghost"
        aria-label={t("launcher.backToLauncher")}
        title={t("launcher.backToLauncher")}
      >
        <ArrowLeft className="h-4 w-4" />
      </IconButton>
      <div className="flex flex-col items-center gap-1 pt-1">
        {AGENTI.map((a) => {
          const attivoOra = a.id === attivo.id;
          return (
            <IconButton
              key={a.id}
              size="md"
              variant={attivoOra ? "accent" : "ghost"}
              onClick={() => cambia(a)}
              aria-label={`${a.nome} — ${a.ruolo}`}
              title={`${a.nome} · ${a.ruolo}`}
            >
              <span className="text-micro font-semibold">{a.nome[0]}</span>
            </IconButton>
          );
        })}
      </div>
      <span className="flex-1" />
      <IconButton size="md" variant="ghost" aria-label={t("shell.settings")} title={t("shell.settings")}>
        <Settings className="h-4 w-4" />
      </IconButton>
    </div>
  );
}

function VariantD() {
  const [attivo, setAttivo] = useState<Agente>(AGENTI[0]!);
  const [surface, setSurface] = useState<ShellSurface>("chat");
  const [storicoAperto, setStoricoAperto] = useState(true);
  const chats = CHATS_D[attivo.id] ?? [];

  return (
    <div className="flex h-dvh w-full bg-canvas">
      <AgentRail attivo={attivo} cambia={setAttivo} />

      {/* La colonna da 240 px resta la nostra: dentro c'è `AppSidebar`, non un disegno. */}
      <div className="relative hidden w-60 shrink-0 self-stretch md:block">
        {storicoAperto ? (
          <AppSidebar
            chats={chats}
            activeChatId={chats[0]?.id ?? null}
            streamingChatId={null}
            onSelectChat={() => undefined}
            onNewChat={() => undefined}
            onOpenArchived={() => undefined}
            onOpenSettings={() => undefined}
            onCollapse={() => setStoricoAperto(false)}
          />
        ) : (
          <div className="flex h-full items-start justify-center pt-16">
            <IconButton
              size="md"
              variant="ghost"
              onClick={() => setStoricoAperto(true)}
              aria-label={t("shell.expandAria")}
              title={t("shell.sidebarTitle")}
            >
              <MessageSquare className="h-4 w-4" />
            </IconButton>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <AppTopBar
          appName="Fitness"
          tagline="Allenamento e alimentazione"
          agentName={attivo.nome}
          panelLabel="Dati"
          panelCount={2}
          artifactsCount={0}
          surface={surface}
          onSurface={setSurface}
          onOpenSidebar={() => setStoricoAperto(true)}
          showSurfaceSwitch
        />

        {surface === "panel" ? (
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <div className="max-w-2xl">
              <DatiCondivisi stretto />
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <BollaUtente>
                {attivo.id === "coach"
                  ? "Che scheda faccio questa settimana?"
                  : "Ricalcola i macro dopo il taglio."}
              </BollaUtente>
              <Bolla>
                {attivo.id === "coach"
                  ? "Tre giorni: spinta, trazione, gambe. Panca a 62,5 perché l'ultima serie è uscita pulita."
                  : "Proteine a 2,1 g/kg, grassi a 0,9. Restiamo a 1.840 kcal finché il peso non si muove per due settimane."}
              </Bolla>
              <div className="mt-1 flex items-center gap-2 rounded-composer bg-surface px-4 py-2 text-meta text-muted shadow-soft">
                {`Scrivi a ${attivo.nome}…`}
              </div>
            </div>
            <div className="hidden w-72 shrink-0 flex-col gap-2 lg:flex">
              <DatiCondivisi />
              <div className="rounded-card bg-surface px-3 py-2 text-micro text-muted shadow-soft">
                Il rail sono i 56 px che abbiamo già quando la sidebar si chiude: invece di
                svuotarsi, tiene gli agenti. La colonna da 240 px è <b>la nostra `AppSidebar`</b>,
                filtrata sull&apos;agente attivo, e la chip dell&apos;agente è già nella top bar.
                Chiudi lo storico con <code>‹</code>: il rail resta, quindi si cambia agente anche a
                cronologia chiusa — la sidebar unica di oggi non lo permette.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ switch */

const VARIANTS = {
  D: { nome: "Doppia sidebar — DECISA", Component: VariantD },
  A: { nome: "Agente come filtro (scartata)", Component: VariantA },
  B: { nome: "Agente come gruppo (scartata)", Component: VariantB },
  C: { nome: "Agente come identità, telefono (scartata)", Component: VariantC },
} as const;

type Chiave = keyof typeof VARIANTS;
const CHIAVI = Object.keys(VARIANTS) as Chiave[];

function Switcher({ corrente, cambia }: { corrente: Chiave; cambia: (k: Chiave) => void }) {
  const passo = (d: number) =>
    cambia(CHIAVI[(CHIAVI.indexOf(corrente) + d + CHIAVI.length) % CHIAVI.length]!);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "ArrowLeft") passo(-1);
      if (e.key === "ArrowRight") passo(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2">
      <div className="flex items-center gap-2 rounded-pill bg-primary px-2 py-1 text-canvas shadow-lift">
        <button type="button" onClick={() => passo(-1)} className="px-2 text-meta">
          ←
        </button>
        <span className="text-micro">
          {corrente} — {VARIANTS[corrente].nome}
        </span>
        <button type="button" onClick={() => passo(1)} className="px-2 text-meta">
          →
        </button>
      </div>
    </div>
  );
}

export function OpenBotProto() {
  const [params, setParams] = useSearchParams();
  const corrente = useMemo<Chiave>(() => {
    const v = params.get("variant");
    return v && v in VARIANTS ? (v as Chiave) : "D";
  }, [params]);

  const { Component } = VARIANTS[corrente];

  return (
    <>
      <Component />
      <Switcher
        corrente={corrente}
        cambia={(k) => {
          const next = new URLSearchParams(params);
          next.set("variant", k);
          setParams(next, { replace: true });
        }}
      />
    </>
  );
}
