import { useEffect, useId, useState } from "react";
import type { ComponentType } from "react";
import { Plus, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, IconButton } from "@/core/ui";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/core/ui/shadcn/dialog";
import { Input } from "@/core/ui/shadcn/input";
import { Label } from "@/core/ui/shadcn/label";

/** Un agente **proposto** alla creazione: tutte le definizioni dell'app, deselezionabili. */
export interface InstanceAgentOption {
  id: string;
  name?: string;
  icon?: ComponentType<{ className?: string }>;
}

export interface CreateInstanceDialogProps {
  open: boolean;
  onClose: () => void;
  /** Gli agenti dell'app: tutti proposti, tutti selezionati all'apertura. */
  agents: readonly InstanceAgentOption[];
  /** Il nome suggerito dall'app (segnaposto, non valore): `defaultInstanceName`. */
  defaultName?: string;
  /** Crea l'istanza. Se lancia, il messaggio finisce nel dialogo. */
  onCreate: (name: string, agentIds: string[]) => Promise<void>;
}

/**
 * Il «+» del rail (ticket 175): **nome** + gli **agenti** dell'app, deselezionabili, almeno
 * uno. È un dialogo e non una pagina perché la creazione è un gesto solo, e chi la annulla
 * deve restare dov'era.
 */
export function CreateInstanceDialog({
  open,
  onClose,
  agents,
  defaultName,
  onCreate,
}: CreateInstanceDialogProps) {
  const nameId = useId();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>(() => agents.map((a) => a.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ogni apertura riparte da capo: nome vuoto (il segnaposto dice quello che l'app
  // suggerisce) e tutti gli agenti selezionati.
  useEffect(() => {
    if (!open) return;
    setName("");
    setSelected(agents.map((agent) => agent.id));
    setBusy(false);
    setError(null);
  }, [open, agents]);

  const toggle = (id: string) =>
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id],
    );

  const trimmed = name.trim();
  const noAgents = agents.length > 0 && selected.length === 0;
  const canSubmit = trimmed.length > 0 && selected.length > 0 && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(trimmed, selected);
    } catch (err) {
      setError(err instanceof Error && err.message.trim() ? err.message : t("shell.createInstanceError"));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent size="md" aria-label={t("shell.createInstanceTitle")}>
        <DialogHeader>
          <div>
            <DialogTitle>{t("shell.createInstanceTitle")}</DialogTitle>
            <DialogDescription>{t("shell.createInstanceSubtitle")}</DialogDescription>
          </div>
          <DialogClose asChild>
            <IconButton size="sm" variant="ghost" aria-label={t("common.close")}>
              <X className="h-4 w-4" />
            </IconButton>
          </DialogClose>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={nameId}>{t("shell.instanceNameLabel")}</Label>
            <Input
              id={nameId}
              surface="elevated"
              autoFocus
              maxLength={120}
              disabled={busy}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={defaultName ?? t("shell.instanceNamePlaceholder")}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-meta font-medium text-secondary">
              {t("shell.instanceAgentsLabel")}
            </span>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("shell.instanceAgentsLabel")}>
              {agents.map((agent) => {
                const active = selected.includes(agent.id);
                const label = agent.name ?? agent.id;
                return (
                  <Chip
                    key={agent.id}
                    size="sm"
                    tone="accent"
                    active={active}
                    aria-pressed={active}
                    aria-label={label}
                    onClick={() => toggle(agent.id)}
                  >
                    {agent.icon ? <agent.icon className="h-3.5 w-3.5" /> : null}
                    {label}
                  </Chip>
                );
              })}
            </div>
            <p className="text-micro text-muted">{t("shell.instanceAgentsHint")}</p>
            {noAgents ? (
              <p role="alert" className="text-micro text-danger">
                {t("shell.instanceAgentsRequired")}
              </p>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="text-meta text-danger">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={!canSubmit}
              leadingIcon={!busy ? <Plus className="h-4 w-4" /> : undefined}
            >
              {busy ? t("shell.creatingInstance") : t("shell.createInstanceSubmit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
