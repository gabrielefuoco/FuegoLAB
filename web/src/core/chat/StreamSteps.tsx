import { useState } from "react";
import { AlertCircle, Check, ChevronDown, ChevronRight, Loader2, Scissors, Wrench } from "lucide-react";
import type { StreamPart } from "@fuegolab/shared/sse";
import { t } from "@/core/i18n/strings.it";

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

  return (
    <div className="rounded-[var(--radius-control)] border border-subtle bg-[var(--bg-elevated)]/50">
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--text-secondary)]"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
        <span className="min-w-0 flex-1 truncate">{stepsSummary(entries)}</span>
        {active ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
        ) : null}
      </button>

      {expanded ? (
        <div className="space-y-1.5 px-2 pb-2">
          {hidden > 0 ? (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="w-full rounded-[var(--radius-control)] px-2 py-1 text-left text-[11px] text-[var(--text-muted)]"
            >
              {t("chat.earlierSteps", { n: String(hidden) })}
            </button>
          ) : null}
          {visible.map((entry) =>
            entry.kind === "thinking" ? (
              <details
                key={entry.key}
                open={!entry.done && isStreaming}
                className="rounded-[var(--radius-control)] bg-[var(--bg-surface)] px-3 py-1.5"
              >
                <summary className="cursor-pointer list-none text-[11px] font-medium text-[var(--text-muted)]">
                  {entry.done ? t("chat.thoughtOnce") : t("chat.thinkingNow")}
                </summary>
                <p className="mt-1 whitespace-pre-wrap text-[11px] italic leading-relaxed text-[var(--text-muted)]">
                  {entry.text}
                </p>
              </details>
            ) : (
              <div key={entry.key} className="flex items-center gap-2 rounded-[var(--radius-control)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
                <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                {entry.count > 1 ? (
                  <span className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-1.5 text-[10px] tabular-nums text-[var(--text-muted)]">
                    ×{entry.count}
                  </span>
                ) : null}
                {entry.status === "running" ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                ) : entry.status === "done" ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                ) : (
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--text-danger,var(--danger))]" />
                )}
              </div>
            ),
          )}
        </div>
      ) : null}
    </div>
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
      : part.tokensBefore !== null && part.tokensAfter !== null
        ? t("chat.compactionDone", {
            before: part.tokensBefore,
            after: part.tokensAfter,
          })
        : t("chat.compactionDoneUnknown");

  return (
    <div
      role="separator"
      aria-live="polite"
      className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]"
    >
      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
      <span
        className={
          failed
            ? "flex items-center gap-1.5 text-[var(--danger)]"
            : "flex items-center gap-1.5"
        }
      >
        {running ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent)]" />
        ) : failed ? (
          <AlertCircle className="h-3 w-3 shrink-0" />
        ) : (
          <Scissors className="h-3 w-3 shrink-0" />
        )}
        {label}
      </span>
      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
    </div>
  );
}
