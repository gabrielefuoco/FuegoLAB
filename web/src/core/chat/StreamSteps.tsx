import { useState } from "react";
import { AlertCircle, Check, ChevronRight, Loader2, Scissors, Wrench } from "lucide-react";
import type { StreamPart } from "@fuegolab/shared/sse";
import { t } from "@/core/i18n/strings.it";
import { Tooltip } from "@/core/ui";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/core/ui/shadcn/trace";

export type StepEntry =
  | { kind: "thinking"; key: string; text: string; done: boolean }
  | {
      kind: "tool";
      key: string;
      label: string;
      status: "running" | "done" | "error";
      count: number;
    };

export type CompactionPart = Extract<StreamPart, { kind: "compaction" }>;

export type RenderGroup =
  | { type: "text"; key: string; text: string }
  | { type: "steps"; key: string; entries: StepEntry[] }
  | { type: "compaction"; key: string; part: CompactionPart };

/**
 * Raggruppa le parti del turno in due tipi di blocco: il testo (markdown) e i «passi»
 * (pensieri + chiamate strumento). I passi consecutivi diventano **un solo blocco**,
 * con i tool identici contati (`Cerco metadati… ×7`) e i pensieri adiacenti fusi:
 * senza questo, un turno con molte azioni diventa un muro di pillole.
 */
export function buildGroups(parts: StreamPart[], idPrefix: string): RenderGroup[] {
  const groups: RenderGroup[] = [];
  let steps: StepEntry[] = [];

  const flush = () => {
    if (steps.length > 0) {
      groups.push({ type: "steps", key: `${idPrefix}-steps-${groups.length}`, entries: steps });
      steps = [];
    }
  };

  parts.forEach((part, idx) => {
    if (part.kind === "compaction") {
      // Il divisore sta dove la compaction è avvenuta: chiudere i passi aperti prima
      // evita che un tool "in corso" sembri appartenere al contesto nuovo.
      flush();
      groups.push({
        type: "compaction",
        key: `${idPrefix}-compaction-${idx}`,
        part,
      });
      return;
    }

    if (part.kind === "text") {
      flush();
      if (part.text.trim()) {
        groups.push({ type: "text", key: `${idPrefix}-text-${idx}`, text: part.text });
      }
      return;
    }

    if (part.kind === "thinking") {
      const prev = steps[steps.length - 1];
      if (prev?.kind === "thinking" && (prev.done === false || part.done === false)) {
        steps[steps.length - 1] = {
          ...prev,
          text: `${prev.text}${prev.text && part.text ? "\n\n" : ""}${part.text}`,
          done: prev.done !== false && part.done !== false,
        };
        return;
      }
      if (!part.text.trim()) return;
      steps.push({
        kind: "thinking",
        key: `${idPrefix}-think-${idx}`,
        text: part.text,
        done: part.done !== false,
      });
      return;
    }

    const prev = steps[steps.length - 1];
    if (prev?.kind === "tool" && prev.label === (part.label || part.name)) {
      steps[steps.length - 1] = { ...prev, count: prev.count + 1, status: part.status };
      return;
    }
    steps.push({
      kind: "tool",
      key: `${idPrefix}-tool-${part.id}-${idx}`,
      label: part.label || part.name,
      status: part.status,
      count: 1,
    });
  });

  flush();
  return groups;
}

function stepsSummary(entries: StepEntry[]): string {
  if (entries.length === 1) {
    const only = entries[0]!;
    return only.kind === "thinking"
      ? only.done
        ? t("chat.thoughtOnce")
        : t("chat.thinkingNow")
      : `${only.label}${only.count > 1 ? ` ×${only.count}` : ""}`;
  }
  const tools = entries.filter((e) => e.kind === "tool").length;
  const thoughts = entries.length - tools;
  const parts: string[] = [];
  if (thoughts > 0) parts.push(`${t("chat.thoughtOnce")} ×${thoughts}`);
  if (tools > 0) parts.push(`${tools} ${tools === 1 ? t("chat.step") : t("chat.steps")}`);
  return parts.join(" · ");
}

export function ToolStepTraceLine({
  label,
  status,
  count = 1,
  className,
}: {
  label: string;
  status: "running" | "done" | "error";
  count?: number;
  className?: string;
}) {
  return (
    <TraceLine
      className={className}
      {...(status === "error"
        ? { status: "error" as const }
        : status === "running"
          ? { status: "running" as const }
          : {})}
    >
      <TraceIcon>
        <Wrench className="h-3.5 w-3.5" />
      </TraceIcon>
      <TraceTitle>{label}</TraceTitle>
      {count > 1 ? (
        <span className="shrink-0 rounded-control bg-elevated px-2 text-micro tabular-nums text-muted">
          ×{count}
        </span>
      ) : null}
      {status === "running" ? (
        <Loader2
          className="h-3.5 w-3.5 shrink-0 animate-spin text-accent"
          aria-label={t("chat.thinkingNow")}
        />
      ) : status === "done" ? (
        <Check
          className="h-3.5 w-3.5 shrink-0 text-accent"
          aria-label={t("chat.stepDone")}
        />
      ) : (
        <AlertCircle
          className="h-3.5 w-3.5 shrink-0 text-danger"
          aria-label={t("chat.stepFailed")}
        />
      )}
    </TraceLine>
  );
}

export function StepsBlock({
  entries,
  isStreaming,
}: {
  entries: StepEntry[];
  isStreaming: boolean;
}) {
  const active = entries.some(
    (e) => (e.kind === "tool" && e.status === "running") || (e.kind === "thinking" && !e.done),
  );
  const [open, setOpen] = useState<boolean | null>(null);
  // Durante il turno resta aperto (si vede cosa sta facendo); a turno finito si chiude
  // in una riga sola, così lo storico non è un elenco di passi.
  const expanded = open ?? (isStreaming && active);
  const visible = isStreaming && !open ? entries.slice(-3) : entries;
  const hidden = entries.length - visible.length;
  /*
   * Le righe animano solo quando il blocco è **visibile**: chiuso, il contenitore
   * (`chat-disclosure`) è alto 0 e `inert`, quindi la dissolvenza non si vedrebbe —
   * partiva invece a ogni reload della cronologia, una per riga. All'apertura (o durante
   * lo stream) la classe c'è, e le righe entrano in dissolvenza con il blocco.
   */
  const animateRows = expanded;

  /*
   * `Trace` di shadcn (ricetta, non dipendenza): una riga di apertura **senza riquadro** — la
   * review aveva ragione, il bordo dentro la bolla era una scatola nella scatola — e sotto i
   * passi come righe di una traccia, con il loro stato detto a parole oltre che dall'icona.
   */
  return (
    <Trace>
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        className="tap-target -mx-1 flex w-full items-center gap-1.5 rounded-control px-1 py-1 text-left text-meta text-muted transition-colors hover:text-secondary"
      >
        {/* Un solo chevron, ruotato dal CSS: sostituire l'icona a ogni click faceva
            "saltare" la riga invece di accompagnarla. */}
        <ChevronRight className="chat-chevron h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate tabular-nums">{stepsSummary(entries)}</span>
        {active ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" /> : null}
      </button>

      {/* `0fr → 1fr` (chat-motion.css): il corpo resta montato, quindi l'altezza è quella
          vera e il contenuto sotto non salta. Chiuso, `inert` lo toglie dal giro del
          tabulatore e dalle tecnologie assistive. */}
      <div
        className="chat-disclosure"
        data-open={expanded ? "true" : "false"}
        inert={!expanded}
      >
        <div>
          <div className="ml-2 flex flex-col gap-0.5 border-l border-subtle pl-3">
            {hidden > 0 ? (
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="tap-target w-full rounded-control py-1 text-left text-micro text-muted"
              >
                {t("chat.earlierSteps", { n: String(hidden) })}
              </button>
            ) : null}
            {visible.map((entry) =>
              entry.kind === "thinking" ? (
                <details
                  key={entry.key}
                  open={!entry.done && isStreaming}
                  className={animateRows ? "chat-enter-fade py-0.5" : "py-0.5"}
                >
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-control text-micro font-medium text-muted transition-colors hover:text-secondary [&::-webkit-details-marker]:hidden">
                    <ChevronRight className="chat-chevron h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{entry.done ? t("chat.thoughtOnce") : t("chat.thinkingNow")}</span>
                  </summary>
                  <p className="mt-1 border-l border-subtle pl-2 whitespace-pre-wrap text-micro italic text-muted">
                    {entry.text}
                  </p>
                </details>
              ) : (
                <ToolStepTraceLine
                  key={entry.key}
                  label={entry.label}
                  status={entry.status}
                  count={entry.count}
                  className={animateRows ? "chat-enter-fade" : undefined}
                />
              ),
            )}
          </div>
        </div>
      </div>
    </Trace>
  );
}

/**
 * Divisore di compaction (ticket 147). Durante la chiamata mostra lo stato
 * «compattazione…»; alla fine mostra il conto dei token, non il riassunto: il contesto
 * **viene riassunto**, non troncato, e questo è il solo punto in cui l'utente lo vede.
 */
export function CompactionDivider({ part }: { part: CompactionPart }) {
  const failed = part.status === "error";
  const running = part.status === "running";

  const label = running
    ? t("chat.compactionRunning")
    : failed
      ? t("chat.compactionFailed")
      : t("chat.compactionDone");

  const tokensLabel =
    part.tokensBefore !== null && part.tokensAfter !== null
      ? t("chat.compactionTokens", {
          before: part.tokensBefore,
          after: part.tokensAfter,
        })
      : undefined;

  return (
    <Tooltip label={tokensLabel} side="top">
      <div
        role="separator"
        aria-live="polite"
        className="flex items-center gap-2 text-micro text-muted"
      >
        <span className="h-px flex-1 bg-subtle" />
        <span
          className={
            failed
              ? "flex items-center gap-2 text-danger"
              : "flex items-center gap-2"
          }
        >
          {running ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
          ) : failed ? (
            <AlertCircle className="h-3 w-3 shrink-0" />
          ) : (
            <Scissors className="h-3 w-3 shrink-0" />
          )}
          {label}
        </span>
        <span className="h-px flex-1 bg-subtle" />
      </div>
    </Tooltip>
  );
}
