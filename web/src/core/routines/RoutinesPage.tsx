import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, Pencil, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { RoutineDto, RoutineRunDto, RoutineRunStatus } from "@fuegolab/shared/routine";
import { frontendApps } from "@/apps/registry";
import { t, type StringKey } from "@/core/i18n/strings.it";
import { appAgentLabel, routineReason } from "@/core/launcher/inboxLabels";
import { Button, SegmentedControl, useToast } from "@/core/ui";
import { cn } from "@/core/ui/cn";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/core/ui/shadcn/dialog";
import { Input, Textarea } from "@/core/ui/shadcn/input";
import { Label } from "@/core/ui/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/core/ui/shadcn/select";
import { Switch } from "@/core/ui/shadcn/switch";

/**
 * La pagina delle routine (ticket 153). **Minima di proposito**:
 *
 * - elenco con stato, trigger e ultimo run;
 * - «esegui adesso», pausa/riprendi, elimina;
 * - per l'orario un campo di testo con l'espressione **e la prossima occorrenza calcolata**,
 *   che arriva dal server (`GET /routines/preview`) perché il parser del cron vive là.
 *
 * Niente editor visuale di cron, niente calendario, niente riordino: sono feature, non
 * dettagli mancanti per distrazione.
 */
const RUN_STATUS_LABEL: Record<RoutineRunStatus, StringKey> = {
  queued: "routines.runStatusQueued",
  running: "routines.runStatusRunning",
  completed: "routines.runStatusCompleted",
  failed: "routines.runStatusFailed",
  cancelled: "routines.runStatusCancelled",
  skipped: "routines.runStatusSkipped",
};

function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("it-IT", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface AgentOption {
  key: string;
  appId: string;
  agentId: string;
  label: string;
}

function agentOptions(): AgentOption[] {
  const options: AgentOption[] = [];
  for (const app of frontendApps) {
    for (const agent of app.agents) {
      options.push({
        key: `${app.id}/${agent.id}`,
        appId: app.id,
        agentId: agent.id,
        label: `${app.name} · ${agent.name}`,
      });
    }
  }
  return options;
}

export interface RoutinesPageProps {
  /**
   * Dentro il popup delle impostazioni (ticket 211): niente intestazione a tutta pagina né
   * freccia indietro — le impostazioni hanno la loro testata e la loro chiusura.
   */
  embedded?: boolean;
  /**
   * L'app/istanza da cui si aprono le routine: una routine creata qui deve nascere su
   * **questa** istanza, non su quella di default (QA giro 3, D2).
   */
  activeAppId?: string;
  activeInstanceId?: string | null;
}

export function RoutinesPage({
  embedded = false,
  activeAppId,
  activeInstanceId,
}: RoutinesPageProps = {}) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const options = useMemo(agentOptions, []);

  const formId = useId();
  const [routines, setRoutines] = useState<RoutineDto[] | null>(null);
  /** La lettura è fallita: senza, l-errore restava un giro di spinner con scritto «Impossibile». */
  const [loadFailed, setLoadFailed] = useState(false);
  /** id istanza → nome: per dire su quale istanza gira una routine (D13). */
  const [instanceNames, setInstanceNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<RoutineDto | null>(null);
  const [secret, setSecret] = useState<{ routineId: string; value: string } | null>(
    null,
  );
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({});
  const [history, setHistory] = useState<
    Record<string, RoutineRunDto[] | "loading" | "error">
  >({});

  // Form
  const [name, setName] = useState("");
  const [agentKey, setAgentKey] = useState(options[0]?.key ?? "");
  const [instruction, setInstruction] = useState("");
  const [triggerKind, setTriggerKind] = useState<"schedule" | "webhook">("schedule");
  const [cron, setCron] = useState("0 9 * * 0");
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Rome",
  );
  const [preview, setPreview] = useState<
    { ok: true; at: string | null } | { ok: false; message: string } | null
  >(null);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const res = await fetch("/api/routines", { credentials: "include" });
      if (res.status === 401) {
        navigate("/login");
        return;
      }
      if (!res.ok) {
        setLoadFailed(true);
        showToast(t("routines.loadError"), "error");
        return;
      }
      const body = (await res.json()) as { routines: RoutineDto[] };
      setRoutines(body.routines);
    } catch {
      setLoadFailed(true);
      showToast(t("routines.loadError"), "error");
    }
  }, [navigate, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/v1/instances", { credentials: "include" })
      .then(async (res) => (res.ok ? ((await res.json()) as { instances?: Array<{ id: string; name: string }> }) : null))
      .then((body) => {
        if (cancelled || !body?.instances) return;
        const map: Record<string, string> = {};
        for (const instance of body.instances) map[instance.id] = instance.name;
        setInstanceNames(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Anteprima della prossima occorrenza: si ricalcola a ogni modifica dell'espressione.
  useEffect(() => {
    if (triggerKind !== "schedule" || !cron.trim()) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ cron, timezone }).toString();
      void fetch(`/api/routines/preview?${qs}`, { credentials: "include" })
        .then(async (res) => {
          if (cancelled) return;
          if (!res.ok) {
            const err = (await res.json().catch(() => null)) as { message?: string } | null;
            setPreview({
              ok: false,
              message: err?.message ?? t("routines.nextRunInvalid"),
            });
            return;
          }
          const body = (await res.json()) as { nextRunAt: string | null };
          setPreview({ ok: true, at: body.nextRunAt });
        })
        .catch(() => {
          if (!cancelled) {
            setPreview({ ok: false, message: t("routines.nextRunInvalid") });
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cron, timezone, triggerKind]);

  /** Riempie il form con una routine esistente per modificarla (PATCH) — QA giro 3, D4. */
  const startEdit = (routine: RoutineDto) => {
    setEditingId(routine.id);
    setName(routine.name);
    setAgentKey(`${routine.appId}/${routine.agentId}`);
    setInstruction(routine.instruction);
    setTriggerKind(routine.triggerKind === "webhook" ? "webhook" : "schedule");
    if (routine.cron) setCron(routine.cron);
    setTimezone(routine.timezone);
    setSecret(null);
  };

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setInstruction("");
    setSecret(null);
  };

  const create = async () => {
    const option = options.find((candidate) => candidate.key === agentKey);
    if (!option) {
      showToast(t("routines.noAgent"), "error");
      return;
    }
    setCreating(true);
    try {
      if (editingId) {
        const res = await fetch(`/api/routines/${editingId}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: name.trim() || t("routines.namePlaceholder"),
            instruction: instruction.trim(),
            triggerKind,
            timezone,
            ...(triggerKind === "schedule" ? { cron: cron.trim() } : {}),
          }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as { message?: string } | null;
          showToast(err?.message ?? t("routines.updateError"), "error");
          return;
        }
        showToast(t("routines.updated"));
        resetForm();
        await load();
        return;
      }
      const res = await fetch("/api/routines", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || t("routines.namePlaceholder"),
          instruction: instruction.trim(),
          appId: option.appId,
          agentId: option.agentId,
          // La routine nasce nell'istanza da cui si è aperta la pagina (se l'agente è
          // di quell'app): altrimenti finiva sempre su quella di default (D2).
          ...(option.appId === activeAppId && activeInstanceId
            ? { instanceId: activeInstanceId }
            : {}),
          triggerKind,
          timezone,
          ...(triggerKind === "schedule" ? { cron: cron.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        showToast(body?.message ?? t("routines.createError"), "error");
        return;
      }
      const body = (await res.json()) as {
        routine: RoutineDto;
        webhookSecret?: string;
      };
      showToast(t("routines.created"));
      if (body.webhookSecret) {
        setSecret({ routineId: body.routine.id, value: body.webhookSecret });
      }
      resetForm();
      await load();
    } catch {
      showToast(t("routines.createError"), "error");
    } finally {
      setCreating(false);
    }
  };

  const act = async (id: string, path: string, method = "POST") => {
    setBusy(id);
    try {
      const res = await fetch(`/api/routines/${id}${path}`, {
        method,
        credentials: "include",
      });
      return res;
    } finally {
      setBusy(null);
    }
  };

  const runNow = async (id: string) => {
    const res = await act(id, "/run");
    if (!res?.ok) {
      showToast(t("routines.runError"), "error");
      return;
    }
    showToast(t("routines.runStarted"));
    await load();
  };

  const togglePause = async (routine: RoutineDto) => {
    await act(routine.id, routine.paused ? "/resume" : "/pause");
    await load();
  };

  const confirmDelete = async () => {
    if (!confirmRemove) return;
    const target = confirmRemove;
    const res = await act(target.id, "", "DELETE");
    setConfirmRemove(null);
    if (res?.ok) {
      showToast(t("routines.removed"));
      await load();
    }
  };

  const rotateSecret = async (id: string) => {
    const res = await act(id, "/secret/rotate");
    if (!res?.ok) return;
    const body = (await res.json()) as { webhookSecret: string };
    setSecret({ routineId: id, value: body.webhookSecret });
    showToast(t("routines.rotated"));
    await load();
  };

  const revokeSecret = async (id: string) => {
    const res = await act(id, "/secret/revoke");
    if (!res?.ok) return;
    showToast(t("routines.revoked"));
    setSecret((prev) => (prev?.routineId === id ? null : prev));
    await load();
  };

  const loadHistory = useCallback(async (id: string) => {
    setHistory((prev) => ({ ...prev, [id]: "loading" }));
    try {
      const res = await fetch(`/api/routines/${id}/runs?limit=10`, {
        credentials: "include",
      });
      if (!res.ok) {
        setHistory((prev) => ({ ...prev, [id]: "error" }));
        return;
      }
      const body = (await res.json()) as { runs?: RoutineRunDto[] };
      setHistory((prev) => ({ ...prev, [id]: body.runs ?? [] }));
    } catch {
      setHistory((prev) => ({ ...prev, [id]: "error" }));
    }
  }, []);

  const toggleHistory = (id: string) => {
    const willOpen = !historyOpen[id];
    setHistoryOpen((prev) => ({ ...prev, [id]: willOpen }));
    if (willOpen && history[id] === undefined) void loadHistory(id);
  };

  const renderHistory = (routineId: string) => {
    const state = history[routineId];
    if (state === undefined || state === "loading") {
      return (
        <p className="text-micro text-muted">
          {t("notifications.routineHistoryLoading")}
        </p>
      );
    }
    if (state === "error") {
      return (
        <p className="text-micro text-danger">
          {t("notifications.routineHistoryError")}
        </p>
      );
    }
    if (state.length === 0) {
      return (
        <p className="text-micro text-muted">
          {t("notifications.routineHistoryEmpty")}
        </p>
      );
    }
    return (
      <ul className="flex flex-col gap-1">
        {state.map((run) => {
          const reason = routineReason(run);
          return (
            <li
              key={run.id}
              className="flex items-start justify-between gap-2 text-micro"
            >
              <span className="min-w-0">
                <span
                  className={cn(
                    "font-medium",
                    run.status === "failed" ? "text-danger" : "text-primary",
                  )}
                >
                  {t(RUN_STATUS_LABEL[run.status])}
                </span>
                {reason ? (
                  <span
                    className={cn(
                      "ml-1",
                      run.status === "failed" ? "text-danger" : "text-secondary",
                    )}
                  >
                    {reason}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 tabular-nums text-muted">
                {formatWhen(run.endedAt ?? run.createdAt)}
              </span>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div
      className={
        embedded
          ? "scroll-slim flex h-full min-h-0 w-full flex-col gap-4 overflow-y-auto px-1 py-2"
          : "scroll-slim mx-auto flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto px-4 py-5"
      }
    >
      {embedded ? (
        <div className="flex items-center justify-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void load()}
            aria-label={t("routines.refreshAria")}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <header className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate("/")}
            aria-label={t("routines.backAria")}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <h1 className="truncate text-title font-medium text-primary">
              {t("routines.title")}
            </h1>
            <p className="text-meta text-muted">{t("routines.subtitle")}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => void load()}
            aria-label={t("routines.refreshAria")}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </header>
      )}

      {secret && (
        <div className="rounded-card bg-surface p-3 ring-1 ring-subtle">
          <p className="text-meta font-medium text-primary">
            {t("routines.secretTitle")}
          </p>
          <p className="mt-1 text-micro text-secondary">{t("routines.secretHint")}</p>
          <code className="mt-2 block break-all rounded-control bg-elevated p-2 text-micro text-primary">
            {secret.value}
          </code>
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void rotateSecret(secret.routineId)}
            >
              {t("routines.rotate")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void revokeSecret(secret.routineId)}
            >
              {t("routines.revoke")}
            </Button>
          </div>
        </div>
      )}

      <section className="rounded-card bg-surface p-4 ring-1 ring-subtle">
        <h2 className="text-body font-medium text-primary">
          {editingId ? t("routines.editTitle") : t("routines.newTitle")}
        </h2>
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${formId}-name`}>{t("routines.nameLabel")}</Label>
            <Input
              id={`${formId}-name`}
              surface="elevated"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("routines.namePlaceholder")}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor={`${formId}-agent`}>{t("routines.agentLabel")}</Label>
            <Select
              value={agentKey}
              onValueChange={setAgentKey}
              disabled={options.length === 0 || editingId !== null}
            >
              <SelectTrigger
                id={`${formId}-agent`}
                surface="elevated"
                className="w-full"
              >
                <SelectValue placeholder={t("routines.noAgent")} />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor={`${formId}-instruction`}>
              {t("routines.instructionLabel")}
            </Label>
            <Textarea
              id={`${formId}-instruction`}
              surface="elevated"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              rows={3}
              placeholder={t("routines.instructionPlaceholder")}
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-meta text-secondary">{t("routines.triggerLabel")}</span>
            {/* Segmento neutro: evita un secondo bottone rosso accanto a «Crea routine». */}
            <SegmentedControl
              size="sm"
              semantics="toggle"
              ariaLabel={t("routines.triggerLabel")}
              value={triggerKind}
              onChange={setTriggerKind}
              options={[
                { value: "schedule", label: t("routines.triggerSchedule") },
                { value: "webhook", label: t("routines.triggerWebhook") },
              ]}
            />
          </div>

          {triggerKind === "schedule" && (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${formId}-cron`}>{t("routines.cronLabel")}</Label>
                <Input
                  id={`${formId}-cron`}
                  surface="elevated"
                  value={cron}
                  onChange={(e) => setCron(e.target.value)}
                  placeholder={t("routines.cronPlaceholder")}
                  className="font-mono"
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${formId}-tz`}>
                  {t("routines.timezoneLabel")}
                </Label>
                <Input
                  id={`${formId}-tz`}
                  surface="elevated"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                />
              </div>
              <p className="text-micro text-muted">
                {preview === null
                  ? ""
                  : preview.ok
                    ? preview.at
                      ? t("routines.nextRunLabel", { when: formatWhen(preview.at) })
                      : t("routines.nextRunUnknown")
                    : preview.message}
              </p>
            </>
          )}

          <Button
            onClick={() => void create()}
            loading={creating}
            disabled={!instruction.trim() || options.length === 0}
            leadingIcon={!creating ? <Plus className="h-4 w-4" /> : undefined}
            className="disabled:opacity-100 disabled:hover:opacity-100 disabled:bg-elevated disabled:text-secondary disabled:shadow-none"
          >
            {creating
              ? t("routines.creating")
              : editingId
                ? t("routines.saveEdit")
                : t("routines.create")}
          </Button>
          {editingId ? (
            <Button variant="ghost" onClick={resetForm}>
              {t("routines.cancelEdit")}
            </Button>
          ) : null}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        {routines === null && !loadFailed && (
          <div role="status" className="flex items-center gap-2 text-meta text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{t("routines.loading")}</span>
          </div>
        )}

        {routines === null && loadFailed && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-danger bg-danger-soft px-3 py-2 text-meta text-danger"
          >
            <span>{t("routines.loadError")}</span>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              {t("common.retry")}
            </Button>
          </div>
        )}

        {routines !== null && routines.length === 0 && (
          <p className="text-meta text-muted">{t("routines.empty")}</p>
        )}

        {routines?.map((routine) => (
          <article
            key={routine.id}
            className="rounded-card bg-surface p-3 ring-1 ring-subtle"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="min-w-0 flex-1 truncate text-body font-medium text-primary">
                {routine.name}
              </h3>
              <span
                className={cn(
                  "rounded-badge px-2 py-0.5 text-micro",
                  routine.paused
                    ? "bg-elevated text-muted"
                    : "bg-accent-soft text-accent",
                )}
              >
                {routine.paused ? t("routines.paused") : t("routines.active")}
              </span>
            </div>

            <p className="mt-1 text-micro text-secondary">
              {routine.triggerKind === "schedule"
                ? t("routines.scheduleAria", {
                    cron: routine.cron ?? "",
                    timezone: routine.timezone,
                  })
                : t("routines.webhookAria")}
              {routine.triggerKind === "schedule" && routine.nextRunAt
                ? ` · ${t("routines.nextRunLabel", {
                    when: formatWhen(routine.nextRunAt),
                  })}`
                : ""}
            </p>

            <p className="mt-1 text-micro text-secondary">
              {appAgentLabel(routine.appId, routine.agentId)}
              {routine.instanceId && instanceNames[routine.instanceId]
                ? ` · ${instanceNames[routine.instanceId]}`
                : ""}
            </p>

            <p className="mt-1 text-micro text-muted">
              {routine.lastRun
                ? t("routines.lastRun", {
                    status: t(RUN_STATUS_LABEL[routine.lastRun.status]),
                    when: formatWhen(
                      routine.lastRun.endedAt ??
                        routine.lastRun.startedAt ??
                        routine.lastRun.createdAt,
                    ),
                  })
                : t("routines.lastRunNever")}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                leadingIcon={<Pencil className="h-3.5 w-3.5" />}
                onClick={() => startEdit(routine)}
              >
                {t("routines.edit")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={busy === routine.id}
                leadingIcon={<Play className="h-3.5 w-3.5" />}
                onClick={() => void runNow(routine.id)}
              >
                {t("routines.runNow")}
              </Button>
              <div className="flex items-center gap-2">
                <Switch
                  id={`${formId}-switch-${routine.id}`}
                  checked={!routine.paused}
                  disabled={busy === routine.id}
                  onCheckedChange={() => void togglePause(routine)}
                  aria-label={
                    routine.paused ? t("routines.resume") : t("routines.pause")
                  }
                />
                <Label
                  htmlFor={`${formId}-switch-${routine.id}`}
                  className="cursor-pointer text-micro"
                >
                  {routine.paused ? t("routines.paused") : t("routines.active")}
                </Label>
              </div>
              {routine.triggerKind === "webhook" && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void rotateSecret(routine.id)}
                  >
                    {t("routines.rotate")}
                  </Button>
                  {routine.hasWebhookSecret && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void revokeSecret(routine.id)}
                    >
                      {t("routines.revoke")}
                    </Button>
                  )}
                </>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={Boolean(historyOpen[routine.id])}
                onClick={() => toggleHistory(routine.id)}
              >
                {historyOpen[routine.id]
                  ? t("notifications.routineHistoryHide")
                  : t("notifications.routineHistory")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                className="ml-auto"
                leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => setConfirmRemove(routine)}
              >
                {t("routines.remove")}
              </Button>
            </div>

            {historyOpen[routine.id] ? (
              <div className="mt-3 border-t border-subtle pt-2">
                {renderHistory(routine.id)}
              </div>
            ) : null}
          </article>
        ))}
      </section>

      <AlertDialog
        open={confirmRemove !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("common.confirmDelete")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("routines.removeConfirm")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              loading={confirmRemove !== null && busy === confirmRemove.id}
              onClick={() => void confirmDelete()}
            >
              {t("routines.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
